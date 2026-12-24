const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const {
  NetworkLock,
  lock: shared,
  guardSession,
  browserAllowed,
} = require("../app/network-lock");
const { destination, slots, defaults } = require("../app/providers");
const { checkKey, inspectServer } = require("../app/connections");
const { download } = require("../app/download");
const { ProxiedSocket } = require("../app/proxy");
const { Server } = require("../app/codex");

const locked = { code: "ERR_NETWORK_LOCKED" };
function setup(...chosen) {
  const calls = [];
  const lock = new NetworkLock();
  lock.follow(() => chosen);
  const request = lock.fetch(async (input, init) => {
    calls.push([input.url ?? input, init]);
    return new Response("ok");
  });
  return { lock, calls, request };
}
const google = "https://generativelanguage.googleapis.com";

test("before an AI is chosen, only this computer can be reached", async () => {
  for (const chosen of [[], [null], [undefined], [""], ["codex"]]) {
    const { request, calls } = setup(...chosen);
    await assert.rejects(request(google + "/v1beta"), locked);
    for (const host of ["127.0.0.1:8178", "localhost:11434", "[::1]:9060"])
      await request("http://" + host + "/x");
    assert.equal(calls.length, 3);
  }
  const lock = new NetworkLock();
  assert.throws(() => lock.check(google), locked);
  lock.follow(() => {
    throw Error("Settings are broken");
  });
  assert.throws(() => lock.check(google), locked);
});

test("only the exact server of the chosen AI is allowed", async () => {
  const { request, calls } = setup(google);
  await request(google + "/v1beta/openai/chat/completions");
  await request(new URL(google + "/x"));
  await request(new Request(google + "/y", { redirect: "follow" }));
  assert.equal(calls.length, 3);
  assert(calls.every(([, init]) => init.redirect === "error"));
  for (const address of [
    "http://generativelanguage.googleapis.com/",
    "https://generativelanguage.googleapis.com.evil.example/",
    "https://evil.example/generativelanguage.googleapis.com",
    "https://evil.example/?generativelanguage.googleapis.com",
    "https://evil.example#generativelanguage.googleapis.com",
    "https://generativelanguage.googleapis.com@evil.example/",
    "https://user:pass@generativelanguage.googleapis.com/",
    "https://xgenerativelanguage.googleapis.com/",
    "https://generativelanguage.googleapis.com./",
    "https://googleapis.com/",
    "http://127.0.0.1.evil.example/",
    "http://localhost.evil.example/",
    "http://127.0.0.2/",
    "http://0.0.0.0/",
    "http://169.254.169.254/",
    "http://192.168.1.2/",
    "http://user@127.0.0.1/",
    "ftp://127.0.0.1/",
    "file:///etc/passwd",
    "data:text/plain,x",
    "not an address",
    "",
    undefined,
    null,
  ])
    await assert.rejects(request(address), locked, String(address));
  await assert.rejects(request(new Request("https://evil.example")), locked);
  // Not a Request, so what counts is the text that fetch would use.
  const trick = { url: google, toString: () => "https://evil.example/" };
  await assert.rejects(request(trick), locked);
  assert.equal(calls.length, 3);
});

test("other ways to write this computer mean the same as for fetch", () => {
  const { lock } = setup();
  // URL turns these into 127.0.0.1 before anything is compared.
  for (const host of ["127.1", "2130706433", "LOCALHOST", "0x7f.0.0.1"])
    lock.check("http://" + host + "/");
});

test("live conversations and a server on the same network are checked too", () => {
  const { lock } = setup(google, "http://192.168.1.20:1234/v1");
  lock.check("wss://generativelanguage.googleapis.com/ws?key=secret");
  lock.check("ws://127.0.0.1:9060/backend");
  lock.check("http://192.168.1.20:1234/v1/models");
  for (const address of [
    "ws://generativelanguage.googleapis.com/ws",
    "wss://api.openai.com/v1/realtime",
    "http://192.168.1.21:1234/v1/models",
    "https://192.168.1.20/",
  ])
    assert.throws(() => lock.check(address), locked, address);
  // Without encryption, a public server is refused even if it was chosen.
  assert.throws(
    () => setup("http://gateway.example").lock.check("http://gateway.example"),
    locked,
  );
});

test("a new choice counts at once, for clients that are already open too", async () => {
  let id = "google";
  const { lock, request } = setup();
  lock.follow(() => [destination(id)]);
  await request(google);
  id = "nvidia";
  await assert.rejects(request(google), locked);
  await request("https://integrate.api.nvidia.com/v1/chat/completions");
});

test("an exception ends with its job, and two at once don't close each other", async () => {
  const { lock } = setup();
  const address = "https://one.example/key";
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const a = lock.during([address], () => first.promise);
  const b = lock.during([address], () => second.promise);
  lock.check(address);
  first.reject(Error("The check failed"));
  await assert.rejects(a, /check failed/);
  lock.check(address);
  assert.throws(() => lock.check("https://two.example"), locked);
  second.resolve();
  await b;
  assert.throws(() => lock.check(address), locked);
  await assert.rejects(
    lock.during([address], () => {
      throw Error("At once");
    }),
    /At once/,
  );
  assert.throws(() => lock.check(address), locked);
});

test("the error never quotes the address", () => {
  const { lock } = setup();
  assert.throws(
    () => lock.check("wss://evil.example/ws?key=secret-value"),
    (error) => !/evil|secret/.test(error.stack.split("\n")[0]),
  );
});

test("the log holds times and hosts, is private, and stays small", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-hosts-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "hosts.log");
  const { lock, request } = setup(google);
  const refused = (address) => assert.rejects(request(address), locked);
  // From before the settings folder was known.
  await request(google + "/ws?key=secret-value");
  lock.logTo(file, 2000);
  await refused("https://name:secret-value@evil.example/secret-value");
  await refused("https://evil.example/secret-value?secret-value");
  await request("http://127.0.0.1:8178/secret-value");
  await lock.log.done;
  const time = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /;
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert(lines.every((line) => time.test(line)));
  assert.deepEqual(
    lines.map((line) => line.replace(time, "")),
    [
      "generativelanguage.googleapis.com",
      "invalid blocked",
      "evil.example blocked",
    ],
  );
  if (process.platform !== "win32")
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  for (let i = 0; i < 100; i++) {
    await request(google);
    await lock.log.done;
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ["hosts.log", "hosts.log.1"]);
  for (const name of fs.readdirSync(dir))
    assert(fs.statSync(path.join(dir, name)).size <= 2000);
});

test("a log that can't be written never stops a request", async () => {
  const { lock, request } = setup(google);
  lock.logTo(path.join(os.tmpdir(), "missing-folder", "a", "hosts.log"));
  await request(google);
  await lock.log.done;
  await request(google);
});

test("every AI has its own server, and its key is checked only there", async () => {
  for (const id of Object.keys(slots)) {
    if (id === "custom") continue;
    const seen = [];
    await checkKey(id, defaults[id], "sample", async (url) => {
      seen.push(new URL(url).origin);
      return new Response("");
    });
    assert.deepEqual(seen, [destination(id)], id);
  }
  for (const id of ["custom", "chatgpt", "nonsense", "constructor"])
    await assert.rejects(
      checkKey(id, "model", "sample", assert.fail),
      /Unknown connection/,
    );
  assert.equal(destination("chatgpt"), "codex");
  for (const id of ["here", "ollama", "studio", "minicpm", "constructor"])
    assert.notEqual(typeof destination(id), "string", id);
  const customBaseUrl = "https://gateway.example/v1";
  assert.equal(destination("custom", { customBaseUrl }), customBaseUrl);
});

test("a key check opens its own server, and closes it after a failure", async () => {
  const [nvidia, own] = [destination("nvidia"), "https://gateway.example/v1"];
  const seen = [];
  const request = shared.fetch(async (url) => {
    seen.push(url);
    // Nothing else is open meanwhile.
    assert.throws(() => shared.check("https://evil.example"), locked);
    return new Response("", { status: 401 });
  });
  await assert.rejects(
    checkKey("nvidia", defaults.nvidia, "nvapi-sample", request),
    /didn’t accept this key/,
  );
  await assert.rejects(inspectServer(own, "sample", request), /needs a key/);
  assert.equal(seen.length, 2);
  for (const address of [nvidia, own])
    assert.throws(() => shared.check(address), locked);
});

// One small “model” that its server keeps somewhere else.
function model(t, replies) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-download-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const text = "synthetic model";
  const seen = [];
  const request = shared.fetch(async (url, { redirect }) => {
    assert.equal(redirect, "manual");
    seen.push(url);
    const to = replies[seen.length - 1];
    return to
      ? new Response(null, { status: 302, headers: { Location: to } })
      : new Response(text);
  });
  const item = {
    url: "https://huggingface.co/model",
    mirrors: ["huggingface.co", "hf.co"],
    size: text.length,
    digest: createHash("sha256").update(text).digest("hex"),
  };
  const file = path.join(dir, "model");
  return { seen, file, run: () => download(item, file, { request }) };
}
test("the model download follows its server one step at a time", async (t) => {
  const cdn = "https://cas-bridge.xethub.hf.co/file?signature=x";
  const { run, seen, file } = model(t, ["/moved", cdn]);
  await run();
  assert.equal(fs.readFileSync(file, "utf8"), "synthetic model");
  assert.deepEqual(seen, [
    "https://huggingface.co/model",
    "https://huggingface.co/moved",
    cdn,
  ]);
  for (const address of seen)
    assert.throws(() => shared.check(address), locked);
});
test("the model download never follows to a stranger or without end", async (t) => {
  for (const to of [
    "https://evil.example/file",
    "https://hf.co.evil.example/file",
    "https://evilhf.co/file",
    "http://hf.co/file",
    "https://name@hf.co/file",
    "",
  ]) {
    const { run, seen } = model(t, [to || "http://["]);
    await assert.rejects(run(), { name: "Error", message: /Download/ });
    assert.equal(seen.length, 1, to);
  }
  const { run, seen } = model(t, Array(20).fill("/again"));
  await assert.rejects(run(), { kind: "failed" });
  assert.equal(seen.length, 5);
  assert.throws(() => shared.check("https://huggingface.co"), locked);
});

test("windows load nothing from the internet, not even a dictionary", () => {
  let languages, rule;
  guardSession({
    setSpellCheckerLanguages: (list) => (languages = list),
    webRequest: { onBeforeRequest: (listener) => (rule = listener) },
  });
  assert.deepEqual(languages, []);
  const { log } = require("../app/network-lock").lock;
  log.lines.length = 0;
  const cancelled = (url) => {
    let answer;
    rule({ url }, (result) => (answer = result.cancel));
    return answer;
  };
  for (const url of ["file:///bar.html", "data:image/png,x", "blob:file/x"])
    assert.equal(cancelled(url), false, url);
  for (const url of ["https://x.example", "http://127.0.0.1", "wss://x", ""])
    assert.equal(cancelled(url), true, url);
  // The host log names what was refused, and never the rest of the address.
  assert.deepEqual(
    log.lines.map((line) => line.replace(/^\S+ /, "")),
    ["x.example blocked\n", "x blocked\n", "invalid blocked\n"],
  );
  log.lines.length = 0;
  assert.equal(browserAllowed({}), false);
  assert.equal(browserAllowed({ BUDDY_ALLOW_BROWSER: "1" }), false);
  assert.equal(browserAllowed({ BUDDY_ALLOW_BROWSER: "true" }), true);
});

// Last, because it locks this whole process.
test("once installed, it covers fetch, live sockets and Codex", async (t) => {
  const original = globalThis.fetch;
  let reached = 0;
  globalThis.fetch = async () => (reached++, new Response(""));
  t.after(() => {
    globalThis.fetch = original;
    shared.installed = false;
    shared.follow(() => []);
  });
  shared.install();
  const once = globalThis.fetch;
  shared.install();
  assert.equal(globalThis.fetch, once);
  await assert.rejects(fetch(google), locked);
  assert.throws(
    () => new ProxiedSocket("wss://generativelanguage.googleapis.com/"),
    locked,
  );
  assert.throws(() => new Server(), locked);
  shared.follow(() => [google]);
  // A default like the one every client has.
  await ((request = fetch) => request(google))();
  assert.equal(reached, 1);
  assert.throws(() => new Server(), locked);
  shared.checkSocket("wss://generativelanguage.googleapis.com/");
  // Signing in happens before ChatGPT is the chosen AI.
  await shared.during(["codex"], () => shared.checkProgram("codex"));
  assert.throws(() => shared.checkProgram("codex"), locked);
  shared.follow(() => [destination("chatgpt")]);
  shared.checkProgram("codex");
});
