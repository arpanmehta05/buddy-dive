const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

test("a killed compiler stops the build before any binary or stamp is kept", (t) => {
  const output = fs.mkdtempSync(join(tmpdir(), "opensky-compile-"));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  t.mock.method(childProcess, "spawnSync", (program, args, { cwd }) => {
    if (program === "git" && args[0] === "checkout")
      fs.writeFileSync(join(cwd, "LICENSE"), "test");
    if (args[0] === "--build") {
      // Even an apparently complete file cannot be trusted after a kill.
      const bin = join(args[1], "bin");
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(
        join(bin, process.platform === "win32" ? "test.exe" : "test"),
        "partial",
      );
      return { status: null, signal: "SIGKILL" };
    }
    return { status: 0 };
  });
  const { compile } = require("../scripts/native-build");
  assert.throws(
    () =>
      compile({
        name: "Test",
        source: { url: "unused", commit: "unused" },
        target: "test",
        flags: [],
        builds: { server: [] },
        output,
      }),
    /cmake.*SIGKILL/,
  );
  assert.deepEqual(fs.readdirSync(output), []);
});

test("Windows ARM builds use the portable Clang toolset and no x86 instructions", () => {
  const { windowsOptions, serverBuilds } = require("../scripts/native-build");
  const { programs } = require("../app/whisper");
  const flags = windowsOptions("arm64");
  assert.equal(flags[flags.indexOf("-A") + 1], "ARM64");
  assert.equal(flags[flags.indexOf("-T") + 1], "ClangCL");
  assert(flags.includes("-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded"));
  for (const target of ["llama-server", "whisper-server"]) {
    const arm = serverBuilds(target, "win32", "arm64");
    assert.deepEqual(arm, {
      [target + ".exe"]: ["-DGGML_CPU_ARM_ARCH=armv8.2-a+dotprod+fp16"],
    });
    // The x64 package keeps it beside its own programs.
    assert.deepEqual(
      Object.keys(serverBuilds(target, "win32", "arm64", true)),
      [target + "-arm64.exe"],
    );
    const x64 = serverBuilds(target, "win32", "x64");
    assert.deepEqual(x64[target + ".exe"], ["-DGGML_AVX2=ON"]);
    if (target === "whisper-server") {
      assert.deepEqual(Object.keys(arm), programs("win32", "arm64"));
      assert.deepEqual(Object.keys(x64), programs("win32", "x64"));
      assert(x64["whisper-server-compat.exe"].includes("-DGGML_AVX=OFF"));
    } else assert.equal(Object.keys(x64).length, 1);
    assert.deepEqual(serverBuilds(target, "darwin", "arm64"), { [target]: [] });
  }
});

test("Visual Studio's own CMake is found when none is on the PATH", () => {
  const { findCmake } = require("../scripts/native-build");
  const x86 = "C:\\Program Files (x86)";
  const bundled =
    x86 +
    "\\Microsoft Visual Studio\\2022\\BuildTools\\Common7\\IDE" +
    "\\CommonExtensions\\Microsoft\\CMake\\CMake\\bin\\cmake.exe";
  const files = [bundled];
  const exists = (path) =>
    files.some((file) => file === path || file.startsWith(path + "\\"));
  const list = (dir) => [
    ...new Set(
      files
        .filter((file) => file.startsWith(dir + "\\"))
        .map((file) => file.slice(dir.length + 1).split("\\")[0]),
    ),
    "Installer",
  ];
  const roots = ["C:\\Program Files", x86];
  assert.equal(findCmake(roots, exists, list), bundled);
  const own = "C:\\Program Files\\CMake\\bin\\cmake.exe";
  files.push(own);
  assert.equal(findCmake(roots, exists, list), own);
  assert.equal(findCmake(["D:\\Nowhere"], exists, list), null);
});
