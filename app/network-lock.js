// Buddy only talks to the AI you chose, to Langfuse if you turned tracing on,
// and to this computer. Everything else is refused, also when nothing was chosen
// yet. A few short exceptions are opened for one job and closed right after it.
//
// This covers what Buddy itself requests. It can't see inside another program,
// such as Codex or your browser, so Codex may only start for ChatGPT.
const fs = require("node:fs");
const { isLoopback, isPrivateHost } = require("./gateway-url");

const secure = { "https:": "https:", "wss:": "https:" };
const open = { "http:": "http:", "ws:": "http:" };

class NetworkLocked extends Error {
  constructor() {
    // Never quote the address. It can hold a key.
    super("This address is blocked. Buddy only contacts the AI you chose.");
    this.name = "NetworkLocked";
    this.code = "ERR_NETWORK_LOCKED";
  }
}

// Turns an address into the server it names, or null if it must not be used.
function server(address) {
  const url = URL.parse(String(address));
  if (!url?.hostname || url.username || url.password) return null;
  const { hostname } = url;
  const local = isLoopback(hostname);
  if (secure[url.protocol]) return { hostname, local, scheme: "https:" };
  // Without encryption only here, or on your own network if you chose it.
  if (open[url.protocol] && (local || isPrivateHost(hostname)))
    return { hostname, local, scheme: "http:" };
  return null;
}

// Which servers were contacted, and when. Nothing else is ever written: no path,
// no key, no content. A slow or full disk only costs lines, never a request.
class HostLog {
  constructor(file, limit = 256 * 1024) {
    Object.assign(this, { file, limit, lines: [] });
  }
  add(hostname, allowed) {
    if (this.lines.length >= 1000) return;
    const time = new Date().toISOString();
    this.lines.push(time + " " + hostname + (allowed ? "\n" : " blocked\n"));
    if (this.file && !this.writing) this.done = this.write();
  }
  async write() {
    this.writing = true;
    await null;
    while (this.lines.length) {
      const text = this.lines.splice(0).join("");
      try {
        const size = await fs.promises.stat(this.file).then(
          (info) => info.size,
          () => 0,
        );
        // Keep one older file.
        if (size && size + text.length > this.limit)
          await fs.promises.rename(this.file, this.file + ".1");
        await fs.promises.appendFile(this.file, text, { mode: 0o600 });
      } catch {}
    }
    this.writing = false;
  }
}

class NetworkLock {
  constructor() {
    this.installed = false;
    this.chosen = () => [];
    this.passes = new Set();
    this.log = new HostLog();
  }
  // Call this before anything else can keep a copy of fetch.
  install(target = globalThis) {
    if (this.installed) return;
    this.installed = true;
    target.fetch = this.fetch(target.fetch);
  }
  // `chosen` returns the addresses or host names that may be used now, and
  // “codex” if that program may run. It is asked each time, so a change in
  // Settings counts at once.
  follow(chosen) {
    this.chosen = chosen;
  }
  logTo(file, limit) {
    const { lines } = this.log;
    this.log = new HostLog(file, limit);
    this.log.lines = lines;
    if (lines.length) this.log.done = this.log.write();
  }
  // Opens an exception for one job. Two jobs at once each have their own, so
  // the first to end can't close the other's. Always close it in a `finally`.
  pass(...places) {
    const pass = {
      places,
      add: (place) => places.push(place),
      close: () => this.passes.delete(pass),
    };
    this.passes.add(pass);
    return pass;
  }
  async during(places, work) {
    const pass = this.pass(...places);
    try {
      return await work();
    } finally {
      pass.close();
    }
  }
  places() {
    let chosen = [];
    try {
      chosen = this.chosen() ?? [];
    } catch {
      // Without an answer nothing is chosen.
    }
    return [...chosen, ...[...this.passes].flatMap((pass) => pass.places)];
  }
  allows({ hostname, scheme, local }) {
    if (local) return true;
    return this.places().some((place) => {
      if (!place || place === "codex") return false;
      const one = server(
        String(place).includes("://") ? place : "https://" + place,
      );
      return one?.hostname === hostname && one.scheme === scheme;
    });
  }
  // Throws unless this address may be contacted now.
  check(address) {
    const to = server(address);
    const allowed = !!to && this.allows(to);
    // What stays on this computer isn't worth a line.
    if (!to?.local) this.log.add(to?.hostname ?? "invalid", allowed);
    if (!allowed) throw new NetworkLocked();
  }
  // The checks for connections that don't go through fetch. As with the system's
  // proxy, nothing changes for code that never installed the lock.
  checkSocket(address) {
    if (this.installed) this.check(address);
  }
  checkProgram(name) {
    if (this.installed && !this.places().includes(name))
      throw new NetworkLocked();
  }
  fetch(request) {
    return async (input, init) => {
      const target = input instanceof Request ? input : String(input);
      this.check(target.url ?? target);
      // A redirect could lead anywhere, and with it a key. Whoever follows one
      // has to ask again for each step, as the model download does.
      const redirect = init?.redirect === "manual" ? "manual" : "error";
      return request(target, { ...init, redirect });
    };
  }
}

// Buddy's own windows load from disk. Call this from “session-created”, before
// the app is ready. The built-in browser window replaces the rule below with its
// own, for the one site it was opened for.
const fromDisk = /^(?:file|data|blob|devtools|chrome|chrome-extension):/i;
function guardSession(session) {
  // Otherwise Chromium fetches a dictionary from Google at every start.
  session.setSpellCheckerLanguages([]);
  session.webRequest.onBeforeRequest(({ url }, done) => {
    const cancel = !fromDisk.test(url);
    const to = cancel && URL.parse(url)?.hostname;
    if (cancel && !isLoopback(to))
      module.exports.lock.log.add(to || "invalid", false);
    done({ cancel });
  });
}
const browserAllowed = (settings) => settings.BUDDY_ALLOW_BROWSER === "true";

module.exports = {
  NetworkLock,
  lock: new NetworkLock(),
  guardSession,
  browserAllowed,
};
