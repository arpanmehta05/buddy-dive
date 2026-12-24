// Checks the promises from outside: real servers on this computer, the real
// clients, the real lock and the real main process code. Nothing here is live.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { spawnSync } = require("node:child_process");
const { NetworkLock } = require("../app/network-lock");
const { createTracing } = require("../app/tracing");
const { Google } = require("../app/openai");
const { Nvidia } = require("../app/nvidia");
const { endpoint } = require("../app/local-services");
const { OpenRouter } = require("../app/openrouter");
const { destination } = require("../app/providers");

const realFetch = globalThis.fetch;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function serve(t, answer, host = "127.0.0.1") {
  const got = [];
  const server = http.createServer(async (request, response) => {
    const body = [];
    for await (const part of request) body.push(part);
    got.push({
      url: request.url,
      headers: request.headers,
      body: Buffer.concat(body) + "",
    });
    answer(request, response);
  });
  await new Promise((done) => server.listen(0, host, done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address();
  return { got, port, url: `http://127.0.0.1:${port}`, server };
}

test("real fetch behind the lock follows no redirect and reaches no lookalike", async (t) => {
  const stranger = await serve(t, (_, res) => res.end("stranger"), "0.0.0.0");
  const first = await serve(t, (req, res) => {
    if (req.url === "/ok") return res.end("ok");
    res.writeHead(307, { Location: stranger.url + "/stolen" }).end();
  });
  const lock = new NetworkLock();
  const target = { fetch: realFetch };
  lock.install(target);
  lock.follow(() => [destination("google")]);
  assert.equal(await (await target.fetch(first.url + "/ok")).text(), "ok");
  for (const input of [
    first.url + "/away",
    new URL(first.url + "/away"),
    new Request(first.url + "/away", {
      method: "POST",
      headers: { Authorization: "Bearer sentinel" },
      body: "screen",
    }),
    new Request(first.url + "/away", { redirect: "follow" }),
  ])
    for (const init of [undefined, { redirect: "follow" }])
      await assert.rejects(
        target.fetch(input instanceof Request ? input.clone() : input, init),
      );
  // A server is really listening there, so only the lock can refuse it.
  const { port } = stranger;
  assert.equal((await realFetch(`http://127.0.0.2:${port}`)).status, 200);
  stranger.got.length = 0;
  for (const host of ["127.0.0.2", "0.0.0.0", "127.1.1.1", "0"])
    await assert.rejects(target.fetch(`http://${host}:${port}/`), {
      code: "ERR_NETWORK_LOCKED",
    });
  assert.equal(stranger.got.length, 0);
});

const google = "generativelanguage.googleapis.com";
test("no lookalike of the chosen server ever reaches the network", async () => {
  const sent = [];
  const lock = new NetworkLock();
  const target = {
    fetch: async (input) => (sent.push(input), new Response("")),
  };
  lock.install(target);
  let id = "google";
  lock.follow(() => [destination(id)]);
  const strangers = [
    `https://${google}.evil.example/`,
    `https://evil-${google}/`,
    `https://evil.${google}/`,
    `https://googleapis.com/`,
    `https://${google}./`,
    `https://${google}@evil.example/`,
    `https://user@${google}/`,
    `https://:pass@${google}/`,
    `https://evil.example/?${google}`,
    `https://evil.example#${google}`,
    `https://evil.example\\@${google}/`,
    `http://${google}/`,
    `ftp://${google}/`,
    `https://${google}%2eevil.example/`,
    `https://${google}\u3002evil.example/`,
    `https://generativelanguage.google\u0430pis.com/`,
    "https://localhost.evil.example/",
    "https://localhost./",
    "https://127.0.0.1.evil.example/",
    "http://[::ffff:8.8.8.8]/",
    "http://[::]/",
    "http://10.0.0.1/",
    "http://169.254.169.254/latest/meta-data",
    "https://2130706434/",
    "https://api.github.com/",
    "https://github.com/saadkamal/opensky",
    "https://redirector.gvt1.com/",
    "https://integrate.api.nvidia.com/v1/chat/completions",
    "//evil.example/",
    "",
    "not an address",
  ];
  const lie = new Request("https://evil.example/");
  const inputs = [
    ...strangers,
    ...strangers.filter((s) => URL.canParse(s)).map((s) => new URL(s)),
    // A Request itself refuses a name and password.
    ...strangers.flatMap((s) => {
      try {
        return [new Request(s)];
      } catch {
        return [];
      }
    }),
    { url: `https://${google}/`, toString: () => "https://evil.example/" },
    { toString: () => "https://evil.example/" },
    lie,
    undefined,
    null,
  ];
  for (const input of inputs)
    await assert.rejects(
      target.fetch(input),
      { code: "ERR_NETWORK_LOCKED" },
      String(input?.url ?? input),
    );
  assert.deepEqual(sent, []);
  // An object can't show one address to the lock and another to fetch.
  let asked = 0;
  await target.fetch({
    toString: () => (asked++ ? "https://evil.example/" : `https://${google}/`),
  });
  assert.deepEqual(sent.splice(0), [`https://${google}/`]);
  // Letter case and a written-out port are the same server.
  await target.fetch(`HTTPS://${google.toUpperCase()}:443/v1`);
  // These are all this computer.
  for (const here of ["2130706433", "0x7f.1", "[::1]", "localhost"])
    await target.fetch(`http://${here}:9/`);
  assert.equal(sent.splice(0).length, 5);
  id = "nvidia";
  await assert.rejects(target.fetch(`https://${google}/`));
  await target.fetch("https://integrate.api.nvidia.com/v1/chat/completions");
  for (const none of [undefined, null, false, "", "codex"]) {
    lock.follow(() => [none]);
    await assert.rejects(target.fetch(`https://${google}/`));
    await assert.rejects(target.fetch("https://codex/"));
  }
  lock.follow(() => {
    throw Error("broken");
  });
  await assert.rejects(target.fetch(`https://${google}/`));
  assert.equal(sent.length, 1);
});

// Everything in app/ that can open a connection, so that a new one is noticed.
test("only known files can open a connection by other means than fetch", () => {
  const root = path.join(__dirname, "../app");
  const files = fs
    .readdirSync(root, { recursive: true })
    .filter((name) => /\.(?:js|cjs|mjs|html)$/.test(name));
  const found = [];
  const network =
    /(?:require\(|from\s+|import\()\s*["'](?:node:)?(https?|http2|tls|net|dgram|dns|undici|ws|electron-updater|axios|node-fetch)(?:\/[\w/]+)?["']|\b(net)\.(?:request|fetch)\(|\b(XMLHttpRequest|EventSource|sendBeacon|WebTransport|RTCPeerConnection)\b(?!SecondsS)|(new WebSocket)\b|(downloadURL|autoUpdater|crashReporter)/g;
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    for (const hit of text.matchAll(network))
      found.push(file.replaceAll("\\", "/") + " " + hit.slice(1).find(Boolean));
  }
  assert.deepEqual([...new Set(found)].sort(), [
    "certificates.js tls", // Reads certificates.
    "main.js net", // One time limit.
    "minicpm.js ws", // This computer only, below.
    "proxy.js http",
    "proxy.js https",
    "proxy.js ws", // Asks the lock.
    "whisper.js net", // Finds a free port here.
    "x11-idle.js net", // The X server's own socket.
  ]);
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  assert.match(
    read("minicpm.js"),
    /new this\.Socket\(\s*endpoint\("minicpm"\)/,
  );
  assert.match(endpoint("minicpm", {}), /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(
    read("main.js"),
    /\{ setDefaultAutoSelectFamilyAttemptTimeout \}/,
  );
  for (const file of files) {
    const text = read(file);
    for (const [, target] of text.matchAll(/loadURL\(([^)]*)\)/g))
      assert.equal(path.basename(file) + target, "index.jsurl");
  }
});

// The provider and Langfuse are real servers here. The client, the lock and
// tracing are Buddy's own, connected as in main.js.
const secrets = {
  screenshot: "U0NSRUVOU0hPVA" + "x".repeat(300),
  sound: "SENTINELaudio",
  typed: "Hunter2 sentinel typed",
  key: "sentinel-key-0123456789",
  title: "SentinelTitle – Bank",
  raw: "SentinelRawError",
};
const stream = (...events) =>
  events.map((e) => "data: " + JSON.stringify(e) + "\n\n").join("");
const piece = (delta, finish_reason = null) => ({
  choices: [{ index: 0, delta, finish_reason }],
  usage: { prompt_tokens: 5, completion_tokens: 2 },
});
const plan = stream(
  piece(
    {
      tool_calls: [
        {
          index: 0,
          id: "c",
          function: {
            name: "desktop",
            arguments: JSON.stringify({
              steps: [
                { action: "click", x: 1, y: 2, effect: "none" },
                { action: "type", text: secrets.typed, effect: "none" },
              ],
            }),
          },
        },
      ],
    },
    "tool_calls",
  ),
);
const sse = { "Content-Type": "text/event-stream" };
async function traced(
  t,
  { Client = Google, capture, provider, act, stop, sound },
) {
  const langfuse = await serve(t, (_, res) => res.end("{}"));
  let round = 0;
  const ai = await serve(t, (req, res) => provider(res, round++, req));
  const lock = new NetworkLock();
  const id = Client.name.toLowerCase();
  const target = {
    // Stands in for DNS: the provider's name leads to the server above.
    fetch: (address, init) =>
      realFetch(
        String(address).replace(/^https:\/\/[^/]+\.(?:com|ai)\//, ai.url + "/"),
        init,
      ),
  };
  lock.install(target);
  lock.follow(() => [destination(id), "127.0.0.1"]);
  const tracing = createTracing(
    {
      publicKey: "pk-lf-sentinel",
      secretKey: "sk-lf-sentinelsecret",
      baseUrl: langfuse.url,
      captureText: capture,
    },
    { fetch: target.fetch },
  );
  const said = [];
  const callbacks = {
    provider: id,
    model: "test-model",
    preferences: "",
    prepare() {},
    arm() {},
    cancel() {},
    status() {},
    streamUsage: true,
    frame: async () => "data:image/jpeg;base64," + secrets.screenshot,
    act: act ?? (async () => "Clicked in " + secrets.title),
    done: (text) => said.push(["done", text]),
    error: (text) => said.push(["error", text]),
  };
  const bot = new Client(
    secrets.key,
    tracing.wrap(callbacks, { secrets: [secrets.key] }),
    target.fetch,
  );
  if (!sound) tracing.asked("REQUEST-WORDS");
  const asked = sound ? bot.ask(null, sound) : bot.ask("REQUEST-WORDS");
  if (stop) {
    while (!ai.got.length) await wait(5);
    bot.interrupt?.();
    bot.close?.();
    tracing.stopped("");
  }
  await asked;
  await tracing.flush(1000);
  return { langfuse, ai, said };
}
for (const Client of [Google, Nvidia])
  for (const capture of [false, true])
    test(`${Client.name} with text capture ${capture ? "on" : "off"}: Langfuse gets nothing private, also after failures`, async (t) => {
      const raw = JSON.stringify({ error: { message: secrets.raw } });
      const scenes = {
        works: {
          provider: (res, n) => {
            res.writeHead(200, sse);
            res.end(
              n ? stream(piece({ content: "REPLY-WORDS" }, "stop")) : plan,
            );
          },
        },
        "the action fails": {
          act: async () => {
            throw Error("Could not click in " + secrets.title);
          },
          provider: (res) => res.writeHead(200, sse).end(plan),
        },
        ...Object.fromEntries(
          [400, 401, 429, 500].map((code) => [
            code,
            { provider: (res) => res.writeHead(code).end(raw) },
          ]),
        ),
        nonsense: {
          provider: (res) =>
            res.writeHead(200, sse).end("data: " + raw + "\n\n"),
        },
        "hangs up": { provider: (res) => res.destroy() },
        redirects: {
          provider: (res) =>
            res.writeHead(302, { Location: "/" + secrets.raw }).end(),
        },
        "stopped halfway": {
          stop: true,
          provider: (res) => {
            res.writeHead(200, sse);
            res.write(stream(piece({ content: secrets.raw })));
          },
        },
      };
      for (const [name, scene] of Object.entries(scenes)) {
        const { langfuse, ai, said } = await traced(t, {
          Client,
          capture,
          ...scene,
        });
        assert(ai.got[0].body.includes(secrets.screenshot), name);
        assert.equal(langfuse.got.length, 1, name);
        const sent = JSON.stringify(langfuse.got);
        const decoded = sent + langfuse.got[0].body;
        for (const [kind, secret] of Object.entries(secrets))
          for (const part of [
            secret,
            Buffer.from(secret).toString("base64").slice(0, 16),
            ...(kind === "typed" ? ["Hunter2"] : []),
          ])
            assert(!decoded.includes(part), name + ": " + kind);
        assert.equal(decoded.includes("REQUEST-WORDS"), capture, name);
        if (name === "works") {
          assert.deepEqual(said, [["done", "REPLY-WORDS"]]);
          assert.equal(decoded.includes("REPLY-WORDS"), capture);
        } else assert(!said.some(([kind]) => kind === "done"), name);
      }
    });

test("sound that goes to the AI never goes to Langfuse", async (t) => {
  for (const status of [200, 500]) {
    const { langfuse, ai } = await traced(t, {
      Client: OpenRouter,
      capture: true,
      sound: "data:audio/wav;base64," + secrets.sound,
      provider: (res) =>
        res
          .writeHead(status, sse)
          .end(stream(piece({ content: "REPLY-WORDS" }, "stop"))),
    });
    assert(ai.got[0].body.includes(secrets.sound));
    assert.equal(langfuse.got.length, 1);
    assert(!langfuse.got[0].body.includes(secrets.sound));
    assert(!langfuse.got[0].body.includes(secrets.screenshot));
  }
});

test("what a typed step wrote is taken out of a captured reply too", async (t) => {
  const { langfuse } = await traced(t, {
    capture: true,
    provider: (res, n) => {
      res.writeHead(200, sse);
      const content = `I typed ${secrets.typed} with ${secrets.key}`;
      res.end(n ? stream(piece({ content }, "stop")) : plan);
    },
  });
  const [{ body }] = langfuse.got;
  assert(!body.includes("Hunter2"));
  assert(!body.includes(secrets.key));
  assert(body.includes("I typed [typed] with [key]"));
});

// The real main process code, up to where Electron would open windows.
const filename = require.resolve("../app/main");
const load = createRequire(filename);
function boot(t, env, dotenv = "") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-verify-"));
  fs.mkdirSync(path.join(root, "settings"));
  fs.writeFileSync(path.join(root, "settings", ".env"), dotenv);
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true,
    requestSingleInstanceLock: () => false,
    quits: 0,
    quit: () => app.quits++,
    getPath: () => path.join(root, "settings"),
    getAppPath: () => root,
    getVersion: () => "0",
  });
  const handlers = {};
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const lock = new NetworkLock();
  const net = { fetch: realFetch };
  lock.install(net);
  const mocks = {
    electron: {
      app,
      ipcMain,
      globalShortcut: {
        unregister() {},
        unregisterAll() {},
        isRegistered: () => true,
      },
    },
    "./network-lock": { ...require("../app/network-lock"), lock },
    "./tracing": {
      ...require("../app/tracing"),
      createTracing: (config) => createTracing(config, { fetch: net.fetch }),
    },
    "./native": { clicks: () => 0, strokes: () => 0 },
    "./setup-window": {},
    "./presence": {},
    "./controls/platform": { platformAccess: () => ({ close() {} }) },
  };
  const main = compileFunction(
    fs.readFileSync(filename, "utf8") +
      `\nsetup = { close() {} };
       return { tracing, provider, configured, reviewMode };`,
    ["require", "process"],
    { filename },
  )((name) => (Object.hasOwn(mocks, name) ? mocks[name] : load(name)), {
    platform: "win32",
    env,
    argv: [],
  });
  let ended = false;
  const end = () => {
    if (!ended) app.emit("will-quit", { preventDefault() {} });
    ended = true;
  };
  t.after(() => {
    end();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { ...main, app, lock, net, env };
}
const langfuseKeys = (url) =>
  `GEMINI_API_KEY=fake\nLANGFUSE_PUBLIC_KEY=pk-lf-x\nLANGFUSE_SECRET_KEY=sk-lf-x\nLANGFUSE_BASE_URL=${url}\n`;

test("no Langfuse, or one that is down, hangs or fails, never slows a request or keeps Buddy open", async (t) => {
  const closed = await serve(t, () => {});
  closed.server.close();
  const answers = {
    down: closed,
    hanging: await serve(t, () => {}),
    500: await serve(t, (_, res) => res.writeHead(500).end("no")),
    garbage: await serve(t, (_, res) => res.end("\u0000<html>")),
    "hanging up": await serve(t, (_, res) => res.destroy()),
  };
  for (const [name, { url }] of [["off", {}], ...Object.entries(answers)]) {
    const { app, tracing } = boot(
      t,
      {},
      url ? langfuseKeys(url) : "GEMINI_API_KEY=fake",
    );
    assert.equal(tracing.enabled, !!url);
    const ai = await serve(t, (_, res) =>
      res.writeHead(200, sse).end(stream(piece({ content: "Hi" }, "stop"))),
    );
    for (let i = 0; i < 5; i++) {
      const said = [];
      const bot = new Google(
        "k",
        tracing.wrap({
          provider: "google",
          model: "m",
          preferences: "",
          arm() {},
          cancel() {},
          status() {},
          frame: async () => "data:image/jpeg;base64,AA==",
          done: (text) => said.push(text),
          error: (text) => said.push("error " + text),
        }),
        (_, init) => realFetch(ai.url, init),
      );
      const start = performance.now();
      tracing.asked("x");
      await bot.ask("x");
      assert.deepEqual(said, ["Hi"], name);
      assert(performance.now() - start < 700, name);
    }
    let held = 0;
    app.quits = 0;
    const start = performance.now();
    app.emit("will-quit", { preventDefault: () => held++ });
    if (held) while (!app.quits) await wait(5);
    assert(performance.now() - start < 1500, name);
    assert(held <= 1);
    // The second time it always ends.
    app.emit("will-quit", { preventDefault: () => assert.fail(name) });
  }
});

test("a program that Buddy starts inherits no key, from the environment or the file", (t) => {
  const env = {
    PATH: process.env.PATH,
    ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
    KEEP: "kept",
  };
  const names = [
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
    "NVIDIA_API_KEY",
    "OPENROUTER_API_KEY",
    "AI_GATEWAY_API_KEY",
    "DEEPSEEK_API_KEY",
    "TRUSTEDROUTER_API_KEY",
    "OPENSKY_CUSTOM_API_KEY",
    "ANTHROPIC_API_KEY",
    "LANGFUSE_PUBLIC_KEY",
    "LANGFUSE_SECRET_KEY",
    "LANGFUSE_FUTURE_THING",
    "nvidia_api_key",
    "langfuse_secret_key",
  ];
  for (const name of names) env[name] = "sentinel-env";
  const file = names.map((name) => name + "=sentinel-file").join("\n");
  const before = JSON.stringify(process.env);
  const main = boot(t, env, file);
  assert.equal(main.provider(), "google");
  assert.equal(JSON.stringify(process.env), before);
  const { stdout } = spawnSync(
    process.execPath,
    ["-e", "console.log(JSON.stringify(process.env))"],
    { env, encoding: "utf8" },
  );
  assert.equal(JSON.parse(stdout).KEEP, "kept");
  assert(!/sentinel|LANGFUSE|_API_KEY/i.test(stdout));
});

test("Buddy starts with questions on", (t) => {
  assert.equal(boot(t, { GEMINI_API_KEY: "fake" }).reviewMode(), "matters");
});
