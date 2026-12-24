// The one-time warning that a free service may keep what it gets. Runs the real
// main process code with fake clients. Nothing here reaches a server.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { NetworkLock } = require("../app/network-lock");

const filename = require.resolve("../app/main");
const load = createRequire(filename);
const soon = () => new Promise((done) => setTimeout(done, 250));
function boot(t, env, config = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-told-"));
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true,
    requestSingleInstanceLock: () => false,
    quit() {},
    getPath: () => root,
    getAppPath: () => root,
    getVersion: () => "0",
  });
  const handlers = {};
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const lock = new NetworkLock();
  const net = [];
  lock.install({ fetch: async (url) => net.push(url) });
  const mocks = {
    electron: {
      app,
      ipcMain,
      globalShortcut: {
        unregister() {},
        unregisterAll() {},
        register: () => true,
        isRegistered: () => true,
      },
    },
    "./network-lock": { ...require("../app/network-lock"), lock },
    "./native": { clicks: () => 0, strokes: () => 0 },
    "./setup-window": {},
    "./presence": {},
    "./controls/platform": { platformAccess: () => ({ close() {} }) },
  };
  // Stands in for every AI: it notes what it was asked.
  const asked = [];
  const main = compileFunction(
    fs.readFileSync(filename, "utf8") +
      `\nconfig = initial; configPath = initialPath;
       setup = { owns: () => true, stopTrial() {}, ended() {}, open(p) { said.push(["setup", p]); }, close() {} };
       connect = () => ({ ask: async (text) => { asked.push(text); }, interrupt() {}, close() {}, fail() {} });
       runWorkflow = async (text) => { ran.push(text); return "Done"; };
       act = async (steps) => { ran.push(steps[0].action); return "Done"; };
       release = async () => ({}); followScreen = async () => {};
       guard.point = async () => false;
       return { bar(b) { bar = b; toBar = (...args) => said.push(args); }, stop, get: () => config };`,
    ["require", "process", "initial", "initialPath", "said", "asked", "ran"],
    { filename },
  );
  const said = [];
  const ran = [];
  const api = main(
    (name) => (Object.hasOwn(mocks, name) ? mocks[name] : load(name)),
    { platform: "win32", env: { ...env }, argv: [] },
    { onboarded: true, ...config },
    path.join(root, "preferences.json"),
    said,
    asked,
    ran,
  );
  const bar = {
    mainFrame: {},
    send() {},
    isFocused: () => true,
    isVisible: () => true,
    isDestroyed: () => false,
  };
  bar.webContents = bar;
  api.bar(bar);
  const event = { sender: bar, senderFrame: bar.mainFrame };
  t.after(() => {
    app.emit("will-quit", { preventDefault() {} });
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    ...api,
    asked,
    ran,
    net,
    command: async (text) => (ipcMain.emit("command", event, text), soon()),
    next: async (act) => (ipcMain.emit("next", event, act), soon()),
    voice: async () => (await handlers.voice(event), soon()),
    // What the bar was told since the last call.
    said: () => said.splice(0),
  };
}
const shown = (said) => JSON.stringify(said).includes("Before your first");
const listens = (said) => said.some(([, name]) => name === "listen");
const google = { GEMINI_API_KEY: "synthetic" };

test("declining sends nothing, and local commands, workflows and Stop go on", async (t) => {
  const main = boot(t, google);
  await main.command("what is this?");
  assert(shown(main.said()));
  await main.next("dismiss");
  await main.command("what is this?");
  assert(shown(main.said()));
  main.stop();
  assert.equal(JSON.stringify(main.said()).includes('"busy",true'), false);
  await main.command("scroll down");
  await main.command("run workflow Sample");
  assert(!shown(main.said()));
  assert(main.ran.includes("scroll"));
  assert.deepEqual([main.asked, main.net], [[], []]);
  await main.command("what is that?");
  await main.next("told");
  assert.deepEqual(main.asked, ["what is that?"]);
  main.said();
  await main.command("and this?");
  assert(!shown(main.said()));
  assert.deepEqual(main.asked, ["what is that?", "and this?"]);
});

test("the warning is only for Google and NVIDIA from a key nobody chose in Settings", async (t) => {
  for (const [env, config] of [
    [{ OPENROUTER_API_KEY: "sk-or-x" }],
    [{ DEEPSEEK_API_KEY: "x" }],
    [{ BUDDY_PROVIDER: "ollama", ...google }],
    [google, { provider: "google" }],
    [{ NVIDIA_API_KEY: "x" }, { provider: "nvidia" }],
    [google, { told: "google" }],
  ]) {
    const main = boot(t, env, config);
    await main.command("what is this?");
    assert(!shown(main.said()), JSON.stringify(env));
    assert.deepEqual(main.asked, ["what is this?"]);
  }
  // Tracing makes no difference.
  const main = boot(t, {
    ...google,
    LANGFUSE_PUBLIC_KEY: "pk-x",
    LANGFUSE_SECRET_KEY: "sk-x",
  });
  await main.command("what is this?");
  assert(shown(main.said()));
  assert.deepEqual(main.net, []);
});

test("Continue after the microphone button starts listening", async (t) => {
  const main = boot(t, google);
  await main.voice();
  assert(shown(main.said()));
  await main.next("told");
  assert(listens(main.said()));
});

test("Continue after the microphone button never repeats an older command", async (t) => {
  for (const before of ["scroll down", "a request I declined"]) {
    const main = boot(t, google);
    await main.command(before);
    await main.next("dismiss");
    main.ran.length = main.asked.length = 0;
    await main.voice();
    main.said();
    await main.next("told");
    assert.deepEqual([main.ran, main.asked], [[], []], before);
    assert(listens(main.said()), before);
  }
});
