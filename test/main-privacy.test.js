const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { services } = require("../app/ai");
const { onlyBarCaptures } = require("../app/permissions");
const { NetworkLock, guardSession } = require("../app/network-lock");

const filename = require.resolve("../app/main");
const load = createRequire(filename);
const google = "https://generativelanguage.googleapis.com/v1beta/x";
const nvidia = "https://integrate.api.nvidia.com/v1/x";

function folders(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-main-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, text) => {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, ".env"), text);
  };
  return { root, write };
}

// Runs the real main process code up to the point where Electron is ready.
function start(
  t,
  { env = {}, packaged = false, config = {}, mocks = {}, shell } = {},
) {
  const { root, write } = folders(t);
  const app = new EventEmitter();
  Object.assign(app, {
    isPackaged: packaged,
    requestSingleInstanceLock: () => false,
    quits: 0,
    quit: () => app.quits++,
    getPath: () => path.join(root, "settings"),
    getAppPath: () => path.join(root, "source"),
  });
  // Clears its timers.
  t.after(() => app.emit("will-quit", { preventDefault() {} }));
  const ipcMain = new EventEmitter();
  const handlers = {};
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const lock = new NetworkLock();
  lock.install({ fetch: async () => "sent" });
  const order = [];
  const install = lock.install.bind(lock);
  lock.install = () => order.push("lock") && install();
  const all = {
    electron: {
      app,
      ipcMain,
      shell,
      globalShortcut: {
        unregister() {},
        unregisterAll() {},
        isRegistered: () => true,
      },
    },
    "./network-lock": { ...require("../app/network-lock"), lock },
    "./native": { clicks: () => 0, strokes: () => 0 },
    "./setup-window": {},
    "./presence": {},
    "./controls/platform": { platformAccess: () => ({ close() {} }) },
    ...mocks,
  };
  const processEnv = { ...env };
  return {
    app,
    lock,
    order,
    handlers,
    ipcMain,
    write,
    env: processEnv,
    boot() {
      return compileFunction(
        fs.readFileSync(filename, "utf8") +
          `\nconfig = initial;
          configPath = path.join(app.getPath("userData"), "preferences.json");
          setup = { owns: () => true, stopTrial() {}, ended() {}, close() {} };
          return {
            providerEnv, provider, configured, connect,
            use: (next) => (config = next),
            config: () => config,
            sent(event) { bar = event.sender; bar.webContents = bar;
              bar.isDestroyed = () => false; toBar = (...args) => bar.said.push(args); },
          };`,
        ["require", "process", "initial", "__dirname"],
        { filename },
      )(
        (name) => {
          order.push(name);
          return Object.hasOwn(all, name) ? all[name] : load(name);
        },
        { platform: "win32", env: processEnv, argv: [] },
        config,
        path.dirname(filename),
      );
    },
  };
}
test("only the bar may use the microphone or a picture of the screen", () => {
  const bar = {};
  const rules = {};
  onlyBarCaptures(
    {
      setPermissionRequestHandler: (fn) => (rules.request = fn),
      setPermissionCheckHandler: (fn) => (rules.check = fn),
    },
    () => bar,
  );
  const request = (page, permission, mediaTypes) => {
    let answer;
    rules.request(page, permission, (yes) => (answer = yes), { mediaTypes });
    return answer;
  };
  assert.equal(request(bar, "media", ["audio"]), true);
  assert.equal(request(bar, "display-capture", ["video"]), true);
  assert.equal(rules.check(bar, "media", "file:///", {}), true);
  assert.equal(request(bar, "media", ["video"]), false);
  assert.equal(request(bar, "media", ["audio", "video"]), false);
  for (const other of [{}, null, undefined]) {
    assert.equal(request(other, "media", ["audio"]), false);
    assert.equal(request(other, "display-capture", ["video"]), false);
    assert.equal(rules.check(other, "media", "file:///", {}), false);
  }
  for (const permission of ["geolocation", "notifications", "clipboard-read"])
    assert.equal(request(bar, permission), false);
});
const reachable = (lock, url) => {
  try {
    lock.check(url);
    return true;
  } catch {
    return false;
  }
};

test("the network lock is closed before any code that uses the network loads", (t) => {
  const main = start(t);
  main.boot();
  const at = main.order.indexOf("lock");
  assert.ok(at > 0);
  // These run first to pick the display. None of them uses the network.
  assert.deepEqual(main.order.slice(0, at), [
    "electron",
    "./native",
    "./gnome",
    "./network-lock",
  ]);
  for (const name of ["linux", "native", "gnome"])
    assert.doesNotMatch(
      fs.readFileSync(path.join(path.dirname(filename), name + ".js"), "utf8"),
      /\bfetch\b|WebSocket|node:https?"|node:net"/,
    );
  assert.deepEqual(main.app.listeners("session-created"), [guardSession]);
});

test("without an AI nothing can be reached", (t) => {
  const main = start(t);
  const api = main.boot();
  assert.equal(api.configured(), false);
  for (const url of [google, nvidia, "https://api.openai.com/v1/models"])
    assert.equal(reachable(main.lock, url), false);
  assert.throws(() => main.lock.checkProgram("codex"));
});

test("one key in the project’s .env file is enough, and opens only its service", (t) => {
  for (const [line, id, open, shut] of [
    ["GEMINI_API_KEY=AIza-synthetic", "google", google, nvidia],
    ["NVIDIA_API_KEY=nvapi-synthetic", "nvidia", nvidia, google],
  ]) {
    const main = start(t);
    main.write("source", line);
    const api = main.boot();
    assert.equal(api.configured(), true);
    assert.equal(api.provider(), id);
    assert.equal(reachable(main.lock, open), true);
    assert.equal(reachable(main.lock, shut), false);
    assert.throws(() => main.lock.checkProgram("codex"));
    // Programs that Buddy starts inherit this.
    assert.deepEqual(main.env, {});
    const client = api.connect();
    assert.equal(client.provider, id);
    assert.equal(client.streamUsage, false);
    client.close();
  }
});

test("the environment wins over .env files, and the settings folder over the project", (t) => {
  const main = start(t, { env: { OPENAI_API_KEY: "from-environment" } });
  main.write("settings", "OPENAI_API_KEY=settings\nGEMINI_API_KEY=settings");
  main.write(
    "source",
    "OPENAI_API_KEY=source\nGEMINI_API_KEY=source\nNVIDIA_API_KEY=source",
  );
  const { providerEnv } = main.boot();
  assert.equal(providerEnv.OPENAI_API_KEY, "from-environment");
  assert.equal(providerEnv.GEMINI_API_KEY, "settings");
  assert.equal(providerEnv.NVIDIA_API_KEY, "source");
});

test("an installed Buddy reads only its own settings folder", (t) => {
  const main = start(t, { packaged: true });
  main.write("source", "GEMINI_API_KEY=source");
  assert.equal(main.boot().configured(), false);
});

test("the lock follows the AI chosen in Settings at once", (t) => {
  const main = start(t, { env: { GEMINI_API_KEY: "AIza-synthetic" } });
  const api = main.boot();
  assert.equal(reachable(main.lock, google), true);
  api.use({ provider: "nvidia" });
  assert.equal(reachable(main.lock, google), false);
  assert.equal(reachable(main.lock, nvidia), true);
  api.use({ provider: "chatgpt" });
  assert.equal(reachable(main.lock, nvidia), false);
  main.lock.checkProgram("codex");
  api.use({ provider: "here" });
  assert.throws(() => main.lock.checkProgram("codex"));
});

test("signing in to ChatGPT may start Codex only while it runs", async (t) => {
  let main;
  const asked = [];
  class Server {
    constructor() {
      main.lock.checkProgram("codex");
      asked.push("started");
    }
    account() {
      return false;
    }
    close() {}
  }
  main = start(t, { mocks: { "./codex": { Server } } });
  main.boot();
  assert.deepEqual(await main.handlers.account({}, false), []);
  assert.deepEqual(asked, ["started"]);
  assert.throws(() => main.lock.checkProgram("codex"));
});

test("Langfuse can be reached only with both of its keys", (t) => {
  const url = "https://cloud.langfuse.com/api/public/otel/v1/traces";
  for (const [env, allowed] of [
    [{}, false],
    [{ LANGFUSE_PUBLIC_KEY: "pk-lf-test" }, false],
    [
      { LANGFUSE_PUBLIC_KEY: "pk-lf-test", LANGFUSE_SECRET_KEY: "sk-lf-test" },
      true,
    ],
  ]) {
    const main = start(t, { env: { ...env, GEMINI_API_KEY: "synthetic" } });
    const api = main.boot();
    assert.equal(reachable(main.lock, url), allowed);
    const client = api.connect();
    assert.equal(client.streamUsage, allowed);
    client.close();
  }
});

test("quitting waits once for Langfuse, and not at all without it", async (t) => {
  for (const pending of [true, false]) {
    const flushed = [];
    const main = start(t, {
      mocks: {
        "./tracing": {
          tracingConfig: () => ({}),
          createTracing: () => ({
            pending,
            hostname: null,
            flush: async (limit) => void flushed.push(limit),
          }),
        },
      },
    });
    main.boot();
    const before = main.app.quits;
    const quit = () => {
      let held = false;
      main.app.emit("will-quit", { preventDefault: () => (held = true) });
      return held;
    };
    assert.equal(quit(), pending);
    await new Promise(setImmediate);
    assert.equal(main.app.quits - before, pending ? 1 : 0);
    assert.deepEqual(flushed, pending ? [1000] : []);
    // Even if it still has something, the second time nothing holds it back.
    assert.equal(quit(), false);
  }
});

test("Buddy’s own browser window stays closed until somebody turns it on", async (t) => {
  for (const [value, opens] of [
    [undefined, false],
    ["yes", false],
    ["true", true],
  ]) {
    const opened = [];
    const main = start(t, {
      env: value ? { BUDDY_ALLOW_BROWSER: value } : {},
      mocks: {
        "./browser": {
          createBrowser: () => ({
            async open(url) {
              opened.push(url);
            },
            close() {},
            cancel() {},
          }),
        },
      },
    });
    const api = main.boot();
    const bar = { mainFrame: {}, said: [], send() {} };
    const event = { sender: bar, senderFrame: bar.mainFrame };
    api.sent(event);
    main.ipcMain.emit("command", event, "open browser https://example.org/");
    await new Promise(setImmediate);
    assert.deepEqual(opened, opens ? ["https://example.org/"] : []);
    assert.equal(
      JSON.stringify(bar.said).includes("BUDDY_ALLOW_BROWSER"),
      !opens,
    );
  }
});

test("every service in setup opens its own page for keys", async (t) => {
  const pages = [];
  const main = start(t, { shell: { openExternal: (url) => pages.push(url) } });
  main.boot();
  for (const { name, keyPage } of services) {
    pages.length = 0;
    await main.handlers.getKey({}, keyPage);
    assert.equal(pages.length, 1, name);
    assert.equal(new URL(pages[0]).protocol, "https:", name);
  }
  await main.handlers.getKey({}, "constructor");
  assert.equal(pages.length, 1);
});

test("with only a key in .env, the first request waits until people know what is kept", async (t) => {
  for (const [name, id, company] of [
    ["GEMINI_API_KEY", "google", "Google"],
    ["NVIDIA_API_KEY", "nvidia", "NVIDIA"],
    ["OPENAI_API_KEY", "openai", null],
  ]) {
    const asked = [];
    const main = start(t, {
      env: { [name]: "synthetic" },
      mocks: {
        "./tracing": {
          ...require("../app/tracing"),
          createTracing: () => ({
            asked: (text) => asked.push(text),
            flush() {},
            stopped() {},
            follow: () => {},
          }),
        },
      },
    });
    fs.mkdirSync(main.app.getPath("userData"), { recursive: true });
    const api = main.boot();
    const bar = {
      mainFrame: {},
      said: [],
      send() {},
      isFocused: () => true,
      isVisible: () => true,
    };
    const event = { sender: bar, senderFrame: bar.mainFrame };
    api.sent(event);
    const notices = () =>
      bar.said.flatMap(([, , data]) => (data?.notice ? [data.notice] : []));
    main.ipcMain.emit("command", event, "how do I make text bigger?");
    await new Promise((done) => setTimeout(done, 50));
    if (!company) {
      assert(notices().every(({ right }) => right.act !== "told"));
      continue;
    }
    assert.match(notices()[0].text, RegExp(company + " may"));
    assert.deepEqual(asked, []);
    // Speaking waits too.
    bar.said.length = 0;
    await main.handlers.voice(event);
    assert.equal(notices()[0]?.right.act, "told");
    // Continue is remembered, and sends what they asked for last.
    main.ipcMain.emit("command", event, "how do I make text bigger?");
    bar.said.length = 0;
    main.ipcMain.emit("next", event, "told");
    assert.equal(api.config().told, id);
    assert(notices().every(({ right }) => right.act !== "told"));
    assert(bar.said.some(([, name]) => name === "busy"));
  }
  // In setup or Settings they have read it already.
  const main = start(t, {
    env: { GEMINI_API_KEY: "synthetic" },
    config: { provider: "google", voice: false },
  });
  const api = main.boot();
  const bar = { mainFrame: {}, said: [], send() {} };
  const event = { sender: bar, senderFrame: bar.mainFrame };
  api.sent(event);
  await main.handlers.voice(event);
  assert.doesNotMatch(JSON.stringify(bar.said), /Before your first/);
});

test("every window on Windows shows Buddy's icon, not Electron's", (t) => {
  const main = start(t);
  main.boot();
  const icons = [];
  main.app.emit(
    "browser-window-created",
    {},
    { setIcon: (file) => icons.push(file) },
  );
  assert.equal(icons.length, 1);
  assert.equal(path.basename(icons[0]), "icon.png");
  assert.ok(fs.existsSync(icons[0]));
});
