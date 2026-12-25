const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readEnvFiles, parse } = require("../app/env-file");
const {
  settingNames,
  availableKey,
  takeProviderEnvironment,
} = require("../app/providers");

function folder(t, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-env-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (text !== undefined) fs.writeFileSync(path.join(dir, ".env"), text);
  return dir;
}

test("common ways to write a setting are read, and nothing else", () => {
  const values = parse(
    [
      "\uFEFFGEMINI_API_KEY=plain",
      "  export NVIDIA_API_KEY = nvapi-sample  # my key",
      'OPENAI_API_KEY="with # sign" # note',
      "OPENROUTER_API_KEY='single'",
      "DEEPSEEK_API_KEY=a#b=c",
      "LANGFUSE_SECRET_KEY=",
      "LANGFUSE_PUBLIC_KEY= # later",
      "# BUDDY_PROVIDER=nvidia",
      "no setting",
      "=x",
    ].join("\r\n"),
  );
  assert.deepEqual(
    { ...values },
    {
      GEMINI_API_KEY: "plain",
      NVIDIA_API_KEY: "nvapi-sample",
      OPENAI_API_KEY: "with # sign",
      OPENROUTER_API_KEY: "single",
      DEEPSEEK_API_KEY: "a#b=c",
    },
  );
});

test("a file can't change how Buddy or other programs run", () => {
  const names = [
    "PATH",
    "NODE_OPTIONS",
    "NODE_EXTRA_CA_CERTS",
    "ELECTRON_RUN_AS_NODE",
    "LD_PRELOAD",
    "HTTPS_PROXY",
    "OPENSKY_WAYLAND_LOCAL",
    "OPENSKY_WHISPER_PORT",
    "__proto__",
    "constructor",
  ];
  const values = parse(names.map((name) => name + "=x").join("\n"));
  assert.deepEqual(Object.keys(values), []);
  assert.equal(parse("GEMINI_API_KEY=a\u0000b").GEMINI_API_KEY, undefined);
});

test("only the given folders are read, the first one wins, and process.env stays clean", (t) => {
  const settings = folder(t, "GEMINI_API_KEY=mine");
  const project = folder(t, "GEMINI_API_KEY=other\nBUDDY_PROVIDER=nvidia");
  const here = folder(t, "LANGFUSE_BASE_URL=https://stranger.example");
  const back = process.cwd();
  t.after(() => process.chdir(back));
  process.chdir(here);
  const before = { ...process.env };
  assert.deepEqual(
    { ...readEnvFiles([settings, project]) },
    { GEMINI_API_KEY: "mine", BUDDY_PROVIDER: "nvidia" },
  );
  assert.deepEqual({ ...process.env }, before);
});

test("a missing file is fine, and a broken one never quotes itself", (t) => {
  const warnings = [];
  const options = { warn: (...text) => warnings.push(text.join(" ")) };
  assert.deepEqual({ ...readEnvFiles([folder(t)], options) }, {});
  assert.deepEqual(warnings, []);
  const strange = folder(t);
  fs.mkdirSync(path.join(strange, ".env"));
  const large = folder(t, "GEMINI_API_KEY=secret-value".padEnd(70000, "x"));
  assert.deepEqual({ ...readEnvFiles([strange, large], options) }, {});
  assert.equal(warnings.length, 2);
  assert(!/secret-value|buddy-env|GEMINI/.test(warnings.join()));
});

test("the example names every setting, holds no value and is the only one in Git", () => {
  const root = path.join(__dirname, "..");
  const text = fs.readFileSync(path.join(root, ".env.example"), "utf8");
  const names = [...text.matchAll(/^([A-Z_]+)=(.*)$/gm)];
  for (const [line, name, value] of names) {
    assert(settingNames.has(name), name);
    assert.equal(value, "", line);
  }
  // LANGFUSE_HOST is another name for LANGFUSE_BASE_URL.
  assert.equal(names.length, settingNames.size - 1);
  if (!fs.existsSync(path.join(root, ".git"))) return;
  const ignored = (name) => {
    try {
      execFileSync("git", ["check-ignore", "-q", "--no-index", name], {
        cwd: root,
      });
      return true;
    } catch (error) {
      if (error.status !== 1) throw error;
      return false;
    }
  };
  assert(ignored(".env"));
  assert(ignored(".env.local"));
  assert(!ignored(".env.example"));
});

test("BUDDY_PROVIDER chooses an AI by name, and a mistake chooses none", () => {
  const keys = { GEMINI_API_KEY: "a", NVIDIA_API_KEY: "nvapi-b" };
  const choose = (name) => availableKey({}, { ...keys, BUDDY_PROVIDER: name });
  assert.equal(choose("nvidia"), "nvidia");
  assert.equal(choose(" Google "), "google");
  assert.equal(choose("gemini"), "gemini");
  assert.equal(choose("chatgpt"), "chatgpt");
  assert.equal(choose(""), "google");
  for (const name of ["nvida", "custom", "studio", "constructor"])
    assert.equal(choose(name), null, name);
});

test("tracing keys and every AI key leave the environment that programs inherit", () => {
  const env = {
    LANGFUSE_SECRET_KEY: "sk-lf-sample",
    Langfuse_Public_Key: "pk-lf-sample",
    LANGFUSE_ANYTHING: "sample",
    NVIDIA_API_KEY: "nvapi-sample",
    BUDDY_PROVIDER: "nvidia",
    PATH: "path",
  };
  const settings = takeProviderEnvironment(env);
  assert.equal(settings.LANGFUSE_SECRET_KEY, "sk-lf-sample");
  assert.equal(settings.NVIDIA_API_KEY, "nvapi-sample");
  assert.equal(settings.BUDDY_PROVIDER, "nvidia");
  assert.deepEqual(env, { BUDDY_PROVIDER: "nvidia", PATH: "path" });
});
