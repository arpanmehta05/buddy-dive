// Sends one trace per request to Langfuse, if the person set its keys. It
// reports which kinds of action ran, how long things took and whether they
// worked. Never pictures, sound, typed text, window titles, addresses,
// positions, keys or raw errors. What someone asked and the reply go along only
// with LANGFUSE_CAPTURE_TEXT=true. Every span is built field by field from
// known names, never by copying an object and taking things out.
//
// A trace starts when the request goes to an AI: with asked() for typed ones,
// and otherwise once the client looks at the screen or starts thinking. Built-in
// commands, saved workflows and voice transcription never get that far, so they
// are not traced. Neither are MiniCPM's running comments on the screen.
const { randomBytes } = require("node:crypto");

const defaultBase = "https://cloud.langfuse.com";
const variables = [
  "LANGFUSE_PUBLIC_KEY",
  "LANGFUSE_SECRET_KEY",
  "LANGFUSE_BASE_URL",
  "LANGFUSE_HOST",
  "LANGFUSE_PROJECT_ID",
  "LANGFUSE_CAPTURE_TEXT",
];
// The model's tool offers these. Anything else is reported as "other".
const actions = new Set([
  "open",
  "move",
  "click",
  "double_click",
  "right_click",
  "scroll",
  "press",
  "type",
  "label",
  "box",
  "line",
  "copy_region",
  "record",
  "wait",
  "zoom",
  "click_control",
]);
const loopback = new Set(["127.0.0.1", "[::1]", "localhost"]);
const maxQueue = 50, // traces
  maxBatch = 10,
  maxSpans = 64, // of each kind, in one trace
  maxTyped = 500,
  maxText = 2000;

// The only place that knows the names of the settings. It takes a plain object,
// so this file never reads the environment.
function tracingConfig(values = {}) {
  const read = (name) =>
    typeof values?.[name] === "string" ? values[name].trim() : "";
  return {
    publicKey: read("LANGFUSE_PUBLIC_KEY"),
    secretKey: read("LANGFUSE_SECRET_KEY"),
    baseUrl: read("LANGFUSE_BASE_URL") || read("LANGFUSE_HOST"),
    projectId: read("LANGFUSE_PROJECT_ID"),
    captureText: values?.LANGFUSE_CAPTURE_TEXT === "true",
  };
}

function parseBase(value) {
  let url;
  try {
    url = new URL(value || defaultBase);
  } catch {
    return null;
  }
  const safe =
    url.protocol === "https:" ||
    (url.protocol === "http:" && loopback.has(url.hostname));
  if (!safe || url.username || url.password || url.search || url.hash)
    return null;
  return url;
}

// Why tracing is off, without quoting any setting, or the parts to use.
function check({ publicKey, secretKey, baseUrl, projectId } = {}) {
  if (!publicKey || !secretKey) return { reason: "missing_keys" };
  const key = /^[\x21-\x7e]{1,512}$/;
  if (
    typeof publicKey !== "string" ||
    typeof secretKey !== "string" ||
    !key.test(publicKey) ||
    !key.test(secretKey) ||
    publicKey.includes(":")
  )
    return { reason: "invalid_keys" };
  if (projectId && !/^[\w.-]{1,128}$/.test(projectId))
    return { reason: "invalid_project_id" };
  const url = parseBase(baseUrl);
  return url ? { url } : { reason: "invalid_base_url" };
}
// The one host tracing talks to, for the network lock. Null when it's off.
const tracingHost = (config) => check(config).url?.hostname ?? null;

const off = (reason) => ({
  enabled: false,
  reason,
  hostname: null,
  pending: false,
  wrap: (callbacks) => callbacks,
  asked() {},
  stopped() {},
  flush: async () => {},
});

// Only these words can describe a failure. The message itself stays here.
const kinds = [
  [/^cancelled/i, "cancelled"],
  [/you took control/i, "took_control"],
  [/^paused/i, "paused"],
  [/timed out|took more than/i, "timeout"],
  [/rate limit|quota/i, "rate_limit"],
  [/credits/i, "credits"],
  [/ended early/i, "incomplete"],
  [/request failed|proxy|network|connection|disconnected|verify/i, "network"],
  [/API key/i, "auth"],
  [/returned 5\d\d/i, "server"],
  [/returned \d{3}/i, "refused"],
  [/invalid|unsupported|missing|no (?:answer|response)/i, "invalid_reply"],
];
const categorize = (message) =>
  (typeof message === "string" &&
    kinds.find(([pattern]) => pattern.test(message.slice(0, 300)))?.[1]) ||
  "other";
const stops = new Set(["cancelled", "took_control"]);
function callProblem({ error, http }) {
  if (error === "http")
    return (
      { 401: "auth", 402: "credits", 403: "auth", 429: "rate_limit" }[http] ??
      (http >= 500 ? "server" : "refused")
    );
  return (
    {
      timeout: "timeout",
      network: "network",
      incomplete: "incomplete",
      reply: "invalid_reply",
    }[error] ?? "other"
  );
}

// Things that look like a key, whoever it belongs to.
const keyLike =
  /(?:\b(?:sk|pk|rk|gsk|vck|xai|nvapi|hf|gh[a-z]|github_pat)[-_]|\bAIza|\bAQ\.|\beyJ|\b(?:Bearer|Basic)\s+)[\w./+=-]{10,}/gi;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function scrubber(secrets) {
  const known = secrets.filter((s) => typeof s === "string" && s.length > 3);
  return (value, typed = []) => {
    let text = value;
    for (const secret of known) text = text.replaceAll(secret, "[key]");
    text = text
      .replace(/\bdata:[^\s"')]+/gi, "[data]")
      .replace(/\b[a-z][a-z\d+.-]*:\/\/\S+/gi, "[link]")
      .replace(keyLike, "[key]")
      .replace(/[\w+/=-]{200,}/g, "[data]");
    for (const word of typed) {
      const edge = word.length < 3 ? ["(?<!\\w)", "(?!\\w)"] : ["", ""];
      text = text.replace(
        RegExp(edge[0] + escaped(word) + edge[1], "gi"),
        "[typed]",
      );
    }
    return text;
  };
}
// Some models write the steps as their answer. Those can hold typed text.
const holdsSteps = (text) =>
  /<tool_call>|["'](?:steps|action)\\*["']\s*:/i.test(text);

function createTracing(config = {}, options = {}) {
  const { url, reason } = check(config);
  if (reason) return off(reason);
  const {
    // Looked up for each request, so the network lock and proxy always apply.
    fetch: request = (...args) => globalThis.fetch(...args),
    now = Date.now,
    random = randomBytes,
    timeout = 5000,
    // A little longer than chat-stream.js waits for a late token count.
    usageWait = 1500,
    // Says in the terminal whether Langfuse takes the data. Never a key.
    log = () => {},
  } = options;
  const captureText = config.captureText === true;
  const endpoint = url.href.replace(/\/+$/, "") + "/api/public/otel/v1/traces";
  const headers = {
    Authorization:
      "Basic " +
      Buffer.from(config.publicKey + ":" + config.secretKey).toString("base64"),
    "Content-Type": "application/json",
    "x-langfuse-ingestion-version": "4",
    ...(config.projectId ? { "langfuse-project-id": config.projectId } : {}),
  };
  const id = (bytes) => Buffer.from(random(bytes)).toString("hex");
  const queue = [];
  const held = new Map();
  let active = null,
    owner = null,
    sending = null;

  // Only when the answer changes, so it never fills the terminal.
  let said;
  const report = (line) => {
    if (line !== said) quietly(() => log((said = line)));
  };

  // Nothing here may ever reach the request that is being traced.
  const quietly = (work) => {
    try {
      return work();
    } catch {
      return undefined;
    }
  };

  function begin(text) {
    active = {
      owner: null,
      start: now(),
      calls: new Map(),
      tools: [],
      counts: new Map(),
      typed: new Set(),
      thinking: undefined,
      text: captureText && typeof text === "string" ? text : undefined,
    };
    return active;
  }
  // The request under way, if this client may still speak for it. A client that
  // was replaced can't end or change the next one's trace.
  const mine = (client) =>
    active && client === owner && (!active.owner || active.owner === client)
      ? active
      : null;

  function finish(status, category, reply) {
    const trace = active;
    if (!trace) return;
    active = null;
    trace.end = now();
    trace.status = status;
    trace.category = category;
    if (captureText && typeof reply === "string") trace.reply = reply;
    for (const span of [...trace.calls.values(), ...trace.tools]) {
      if (span.end !== undefined) continue;
      span.end = trace.end;
      span.status = status;
      span.category = category;
    }
    if (![...trace.calls.values()].some((call) => call.waiting))
      return enqueue(trace);
    const timer = setTimeout(() => release(trace), usageWait);
    timer.unref?.();
    held.set(trace, timer);
  }
  const fail = (message, reply) => {
    const category = categorize(message);
    finish(stops.has(category) ? "cancelled" : "error", category, reply);
  };
  function release(trace) {
    if (!held.has(trace)) return;
    clearTimeout(held.get(trace));
    held.delete(trace);
    enqueue(trace);
  }
  function enqueue(trace) {
    quietly(() => queue.push(build(trace)));
    if (queue.length > maxQueue) queue.splice(0, queue.length - maxQueue);
    drain();
  }

  // One request at a time. What couldn't be sent is dropped, never retried.
  function drain() {
    if (sending || !queue.length) return;
    sending = (async () => {
      while (queue.length) await send(queue.splice(0, maxBatch));
      sending = null;
    })();
  }
  async function send(traces) {
    const controller = new AbortController();
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        report("Langfuse didn’t answer in time.");
        resolve();
      }, timeout);
      timer.unref?.();
    });
    const sent = (async () => {
      const response = await request(endpoint, {
        method: "POST",
        redirect: "error",
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          resourceSpans: [
            {
              resource: { attributes: [attribute("service.name", "buddy")] },
              scopeSpans: [{ scope: { name: "buddy" }, spans: traces.flat() }],
            },
          ],
        }),
      });
      report(answer(response?.status));
      // Not waited for.
      Promise.resolve(response?.body?.cancel?.()).catch(() => {});
    })().catch(() => {
      if (!controller.signal.aborted)
        report("Langfuse couldn’t be reached at " + url.hostname + ".");
    });
    await Promise.race([sent, late]);
    clearTimeout(timer);
  }

  const answer = (status) =>
    status >= 200 && status < 300
      ? "Langfuse received your request."
      : status === 401 || status === 403
        ? `Langfuse refused your keys at ${url.hostname}. Check both keys, and that LANGFUSE_BASE_URL is your region. The United States is https://us.cloud.langfuse.com.`
        : "Langfuse answered with an error: " + (Number(status) || "unknown");
  const attribute = (key, value) => ({
    key,
    value: { stringValue: String(value) },
  });
  const nano = (ms) => String(BigInt(Math.round(ms)) * 1000000n);
  function build(trace) {
    const {
      model: Model,
      provider: Provider,
      secrets = [],
    } = trace.owner ?? {};
    const scrub = scrubber([config.secretKey, config.publicKey, ...secrets]);
    const provider = /^[a-z]{1,20}$/.test(Provider) ? Provider : "unknown";
    const model =
      typeof Model === "string" &&
      /^[\w~][\w~.:/@+-]{0,159}$/.test(Model) &&
      !Model.includes("://") &&
      scrub(Model) === Model
        ? Model
        : "unknown";
    const traceId = id(16);
    const root = id(8);
    const span = (name, type, { start, end, status, category }, more) => {
      const from = Math.max(trace.start, start);
      const failed = status === "error";
      return {
        traceId,
        spanId: type === "span" ? root : id(8),
        ...(type === "span" ? {} : { parentSpanId: root }),
        name,
        kind: 1,
        startTimeUnixNano: nano(from),
        // The clock can be set back in the meantime.
        endTimeUnixNano: nano(Math.max(from, end)),
        attributes: [
          attribute("langfuse.trace.name", "request"),
          attribute("langfuse.observation.type", type),
          attribute(
            "langfuse.observation.level",
            failed ? "ERROR" : status === "ok" ? "DEFAULT" : "WARNING",
          ),
          attribute("langfuse.observation.metadata.status", status),
          ...(category
            ? [
                attribute("langfuse.observation.status_message", category),
                attribute("langfuse.observation.metadata.error", category),
              ]
            : []),
          ...more.map(([key, value]) =>
            attribute("langfuse.observation." + key, value),
          ),
        ],
        status: failed ? { code: 2, message: category } : { code: 1 },
      };
    };
    const calls = [...trace.calls.values()];
    const seen = calls.length > 0;
    // Live services, ChatGPT and local models don't report single calls. They
    // get one generation for the whole request, including its actions.
    if (!seen && trace.thinking !== undefined)
      calls.push({ ...pick(trace), start: trace.thinking });
    const words = [];
    if (captureText) {
      const typed = [...trace.typed].sort((a, b) => b.length - a.length);
      const clean = (text) => {
        if (typed.length > maxTyped) return "[typed]";
        const safe = scrub(text, typed);
        return safe.length > maxText ? safe.slice(0, maxText) + "…" : safe;
      };
      if (trace.text) words.push(["input", clean(trace.text)]);
      if (trace.reply)
        words.push([
          "output",
          holdsSteps(trace.reply) ? "[steps]" : clean(trace.reply),
        ]);
    }
    const total = [...trace.counts.values()].reduce((sum, n) => sum + n, 0);
    return [
      span("request", "span", trace, [
        ["metadata.provider", provider],
        ["metadata.model", model],
        ["metadata.model_calls", seen ? trace.calls.size : "unknown"],
        ["metadata.action_count", total],
        ["metadata.actions", JSON.stringify(Object.fromEntries(trace.counts))],
        ...words,
      ]),
      ...calls.map((call) =>
        span("model", "generation", call, [
          ["model.name", model],
          ["metadata.provider", provider],
          ["metadata.scope", seen ? "call" : "request"],
          ...(call.usage
            ? [["usage_details", JSON.stringify(call.usage)]]
            : []),
        ]),
      ),
      ...trace.tools.map((tool) =>
        span("desktop", "tool", tool, [
          ["metadata.actions", tool.names.join(",")],
          ["metadata.action_count", tool.names.length],
        ]),
      ),
    ];
  }
  const pick = ({ start, end, status, category }) => ({
    start,
    end,
    status,
    category,
  });

  // Notes which kinds of steps ran and when. The steps stay where they are.
  function act(client, steps) {
    const trace = mine(client);
    if (!trace) return;
    trace.owner = client;
    const names = [];
    for (const step of Array.isArray(steps) ? steps.slice(0, 20) : []) {
      const name = step?.action;
      const known = actions.has(name) ? name : "other";
      names.push(known);
      trace.counts.set(known, (trace.counts.get(known) ?? 0) + 1);
      // Kept until the trace is built, only to take it out of the reply.
      if (
        captureText &&
        typeof step?.text === "string" &&
        !["open", "press"].includes(name)
      )
        for (const part of [step.text, ...step.text.split(/[\r\n]+/)])
          if (part.trim()) trace.typed.add(part.trim());
    }
    if (trace.tools.length >= maxSpans) return;
    const span = { start: now(), names };
    trace.tools.push(span);
    return (failed, error) =>
      quietly(() => {
        if (span.end !== undefined) return;
        span.end = now();
        const category = failed ? categorize(error?.message) : undefined;
        span.category = category;
        span.status = !failed
          ? "ok"
          : stops.has(category)
            ? "cancelled"
            : "error";
      });
  }
  // Runs the original and hands back exactly what it gave or threw.
  function watched(client, steps, run) {
    const over = quietly(() => act(client, steps));
    let result;
    try {
      result = run();
    } catch (error) {
      over?.(true, error);
      throw error;
    }
    if (!over) return result;
    if (result instanceof Promise)
      result.then(
        () => over(false),
        (error) => over(true, error),
      );
    else over(false);
    return result;
  }

  function status(client, text) {
    if (typeof text !== "string" || client !== owner) return;
    if (text === "Listening…") return;
    const thinking = text === "Thinking…" || text === "Thinking locally…";
    if (!active && (thinking || text === "Looking…")) begin(client.heard);
    const trace = mine(client);
    if (!trace) return;
    trace.owner = client;
    if (thinking) trace.thinking ??= now();
  }
  function modelCall(client, event) {
    const { phase, call: number } = event ?? {};
    if (phase === "start") {
      const trace = mine(client);
      if (!trace || trace.calls.size >= maxSpans) return;
      trace.owner = client;
      // It can change when the service is busy.
      if (typeof event.model === "string") client.model = event.model;
      const call = { trace, start: now() };
      trace.calls.set(number, call);
      client.calls.set(number, call);
      return;
    }
    const call = client.calls.get(number);
    if (!call) return;
    if (phase === "end") {
      const cancelled = event.status === "cancelled";
      if (event.usagePending !== true) client.calls.delete(number);
      if (call.end !== undefined) return;
      call.end = now();
      call.waiting = event.usagePending === true;
      call.status = event.status === "ok" || cancelled ? event.status : "error";
      if (call.status === "error") call.category = callProblem(event);
      if (cancelled) call.category = "cancelled";
    } else if (phase === "usage") {
      if (call.waiting) client.calls.delete(number);
      call.waiting = false;
      const usage = {};
      for (const name of ["input", "output", "total"]) {
        const count = event.tokens?.[name];
        if (Number.isSafeInteger(count) && count >= 0) usage[name] = count;
      }
      if (Object.keys(usage).length) call.usage = usage;
      const { trace } = call;
      if (![...trace.calls.values()].some((other) => other.waiting))
        release(trace);
    }
  }

  // Takes the callbacks a client is made with, and returns ones that do the same
  // and are watched. "secrets" are only used to take them out of captured text.
  function wrap(callbacks, { secrets = [] } = {}) {
    const client = {
      provider: callbacks.provider,
      model: callbacks.model,
      secrets,
      calls: new Map(),
      heard: undefined,
    };
    // The one before was closed. A request that waits for this one stays.
    if (active?.owner) quietly(() => finish("cancelled", "cancelled"));
    owner = client;
    const out = Object.create(
      Object.getPrototypeOf(callbacks),
      Object.getOwnPropertyDescriptors(callbacks),
    );
    const replace = (name, make) => {
      const original = callbacks[name];
      if (typeof original !== "function") return;
      Object.defineProperty(out, name, {
        value: make(original),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    };
    const before = (name, note) =>
      replace(
        name,
        (original) =>
          function (...args) {
            quietly(() => note(...args));
            return original.apply(this, args);
          },
      );
    before("status", (text) => status(client, text));
    before("selected", (model) => {
      client.model = model;
    });
    // Only a finished transcript comes by here, never the words in between.
    before("workflow", (text) => {
      if (captureText) client.heard = text;
    });
    before("cancel", () => {
      client.heard = undefined;
      // Realtime cancels as its first step, before this request has begun.
      if (mine(client)?.owner) finish("cancelled", "cancelled");
    });
    before("done", (message) => {
      client.heard = undefined;
      if (!mine(client)) return;
      active.owner = client;
      if (typeof message === "string" && message.startsWith("Paused"))
        fail(message, message);
      else finish("ok", undefined, message);
    });
    before("error", (message) => {
      client.heard = undefined;
      const trace = mine(client);
      if (!trace) return;
      trace.owner = client;
      // The failed call knows more than its translated message.
      const last = [...trace.calls.values()].at(-1);
      if (last?.status === "error") finish("error", last.category);
      else fail(message);
    });
    replace(
      "act",
      (original) =>
        function (...args) {
          return watched(client, args[0], () => original.apply(this, args));
        },
    );
    replace(
      "zoom",
      (original) =>
        function (...args) {
          return watched(client, [{ action: "zoom" }], () =>
            original.apply(this, args),
          );
        },
    );
    // The model's steps go through the function that this returns, not "act".
    // It carries more functions, so stand in front of it instead of copying it.
    replace(
      "bind",
      (original) =>
        function (...args) {
          const bound = original.apply(this, args);
          if (typeof bound !== "function") return bound;
          return new Proxy(bound, {
            apply: (target, self, given) =>
              watched(client, given[0], () =>
                Reflect.apply(target, self, given),
              ),
          });
        },
    );
    const { modelCall: other } = callbacks;
    out.modelCall = function (...args) {
      quietly(() => modelCall(client, args[0]));
      return typeof other === "function" ? other.apply(this, args) : undefined;
    };
    return out;
  }

  return {
    enabled: true,
    reason: null,
    hostname: url.hostname,
    // Whether there is anything flush() would wait for.
    get pending() {
      return !!(active || held.size || queue.length || sending);
    },
    wrap: (callbacks, more) =>
      quietly(() => wrap(callbacks, more)) ?? callbacks,
    // A typed request is about to go to the AI.
    asked: (text) =>
      void quietly(() => {
        finish("cancelled", "cancelled");
        begin(text);
      }),
    // Stop, or an error outside the client. A no-op if the request has ended.
    stopped: (message) =>
      void quietly(() =>
        message ? fail(message) : finish("cancelled", "cancelled"),
      ),
    // Sends what is left before the app quits. Always resolves within the limit.
    async flush(limitMs = 1000) {
      quietly(() => finish("cancelled", "cancelled"));
      for (const trace of [...held.keys()]) release(trace);
      if (!sending) return;
      let timer;
      await Promise.race([
        sending,
        new Promise((resolve) => {
          timer = setTimeout(resolve, limitMs);
        }),
      ]);
      clearTimeout(timer);
    },
  };
}

module.exports = { createTracing, tracingConfig, tracingHost, variables };
