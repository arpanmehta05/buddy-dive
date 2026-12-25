const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../app/vercel");
const { OpenAI, Google } = require("../app/openai");
const { readMessage } = require("../app/chat-stream");
const { modelTool } = require("../app/commands");
const { createTracing, tracingConfig, tracingHost } = require("../app/tracing");

const config = {
  publicKey: "pk-lf-synthetic-public",
  secretKey: "sk-lf-synthetic-secret",
};
const tick = () => new Promise(setImmediate);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A Langfuse that keeps what it got, and a clock and ids that are predictable.
function setup(overrides = {}, options = {}) {
  const posts = [];
  let time = 1_700_000_000_000,
    byte = 0;
  const tracing = createTracing(
    { ...config, ...overrides },
    {
      fetch: async (url, init) => {
        posts.push({ url, init, body: JSON.parse(init.body) });
        return new Response("{}");
      },
      now: () => (time += 5),
      random: (size) => Buffer.alloc(size, ++byte),
      ...options,
    },
  );
  const spans = () =>
    posts.flatMap(({ body }) => body.resourceSpans[0].scopeSpans[0].spans);
  return { tracing, posts, spans };
}
const fields = ({ attributes }) =>
  Object.fromEntries(
    attributes.map(({ key, value }) => [
      key.replace("langfuse.observation.", ""),
      value.stringValue,
    ]),
  );
const calls = (more = {}) => ({
  provider: "google",
  model: "gemini-4-hydrogen",
  preferences: "",
  arm() {},
  cancel() {},
  status() {},
  frame: async () => "data:image/jpeg;base64,AA==",
  act: async () => "Executed",
  done() {},
  error() {},
  ...more,
});
const sse = (...events) =>
  new Response(
    events.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );
const chunk = (delta, finish_reason = null, more = {}) => ({
  choices: [{ index: 0, delta, finish_reason }],
  ...more,
});
const steps = (list) => ({
  tool_calls: [
    {
      index: 0,
      id: "call-1",
      type: "function",
      function: { name: "desktop", arguments: JSON.stringify({ steps: list }) },
    },
  ],
});
const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };

test("a request becomes one trace with its model calls and actions", async () => {
  const { tracing, posts, spans } = setup({
    projectId: "project-1",
    baseUrl: "http://localhost:3000/",
  });
  const replies = [
    sse(
      chunk(
        steps([
          { action: "click", effect: "none", x: 5, y: 5 },
          { action: "type", effect: "none", text: "private words" },
        ]),
        "tool_calls",
        { usage },
      ),
    ),
    sse(chunk({ content: "All done" }, "stop"), { choices: [], usage }),
  ];
  const done = [];
  const bot = new Google(
    "provider-key",
    tracing.wrap(calls({ done: (text) => done.push(text) })),
    async () => replies.shift(),
  );
  tracing.asked("Do something");
  await bot.ask("Do something");
  assert.deepEqual(done, ["All done"]);
  await tracing.flush(500);
  assert.equal(posts.length, 1);
  const [{ url, init, body }] = posts;
  assert.equal(url, "http://localhost:3000/api/public/otel/v1/traces");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  assert(init.signal instanceof AbortSignal);
  assert.deepEqual(init.headers, {
    Authorization:
      "Basic " +
      Buffer.from(config.publicKey + ":" + config.secretKey).toString("base64"),
    "Content-Type": "application/json",
    "x-langfuse-ingestion-version": "4",
    "langfuse-project-id": "project-1",
  });
  assert.deepEqual(body.resourceSpans[0].resource.attributes, [
    { key: "service.name", value: { stringValue: "buddy" } },
  ]);
  const all = spans();
  assert.deepEqual(
    all.map(({ name }) => name),
    ["request", "model", "model", "desktop"],
  );
  const [root, first, , action] = all;
  for (const span of all) {
    assert.match(span.traceId, /^[0-9a-f]{32}$/);
    assert.match(span.spanId, /^[0-9a-f]{16}$/);
    assert.equal(span.traceId, root.traceId);
    assert.equal(span.parentSpanId, span === root ? undefined : root.spanId);
    assert.match(span.startTimeUnixNano, /^\d{19}$/);
    assert.match(span.endTimeUnixNano, /^\d{19}$/);
    assert(BigInt(span.endTimeUnixNano) >= BigInt(span.startTimeUnixNano));
    assert(
      span.attributes.every((a) => typeof a.value.stringValue === "string"),
    );
    assert.equal(span.kind, 1);
  }
  assert.equal(new Set(all.map(({ spanId }) => spanId)).size, 4);
  assert.deepEqual(fields(root), {
    "langfuse.trace.name": "request",
    type: "span",
    level: "DEFAULT",
    "metadata.status": "ok",
    "metadata.provider": "google",
    "metadata.model": "gemini-4-hydrogen",
    "metadata.model_calls": "2",
    "metadata.action_count": "2",
    "metadata.actions": '{"click":1,"type":1}',
  });
  assert.equal(fields(first)["model.name"], "gemini-4-hydrogen");
  for (const generation of all.slice(1, 3))
    assert.deepEqual(JSON.parse(fields(generation).usage_details), {
      input: 100,
      output: 20,
      total: 120,
    });
  assert.equal(fields(action)["metadata.actions"], "click,type");
  // Counting tokens must not change what the service gets back.
  assert(!JSON.stringify(bot.history).includes("usage"));
});

test("nothing private leaves, whatever the callbacks are given", async () => {
  for (const captureText of [false, true]) {
    const { tracing, posts } = setup({ captureText });
    const secret = (name) => "SENTINEL-" + name;
    const extra = {
      image: "data:image/png;base64," + "QUJD".repeat(100),
      title: secret("title"),
      key: secret("key"),
      url: "https://private.example/" + secret("url"),
      x: 123456,
    };
    const wrapped = tracing.wrap(
      calls({
        ...extra,
        customBaseUrl: extra.url,
        bind: () =>
          Object.assign(async () => secret("result"), { private: extra }),
        act: async () => {
          throw Error(secret("error"));
        },
      }),
      { secrets: ["provider-credential"] },
    );
    tracing.asked("Ask with sk-lf-synthetic-secret");
    wrapped.status("Looking…");
    wrapped.status(secret("partial"));
    wrapped.modelCall({ phase: "start", call: 1, ...extra });
    wrapped.modelCall({
      phase: "usage",
      call: 1,
      tokens: { input: 3, output: secret("usage"), ...extra },
    });
    wrapped.modelCall({ phase: "end", call: 1, status: "ok", ...extra });
    const typed = { action: "type", text: secret("typed"), ...extra };
    await wrapped.bind("frame")([typed]);
    await assert.rejects(
      wrapped.act([{ action: secret("action"), ...extra }]),
      { message: secret("error") },
    );
    wrapped.done(
      `Reply: ${secret("typed").toLowerCase()} ${extra.url} ${extra.image} provider-credential AIzaSyntheticKey123456`,
    );
    await tracing.flush(500);
    const sent = JSON.stringify(posts[0].body);
    assert(!/SENTINEL/i.test(sent), sent);
    for (const text of [
      "QUJD",
      "private.example",
      "123456",
      "synthetic",
      "provider-credential",
      "AIza",
    ])
      assert(!sent.includes(text), text);
    assert.equal(sent.includes("Reply"), captureText);
    assert.equal(sent.includes("Ask with"), captureText);
    assert(sent.includes('\\"other\\":1'));
  }
});

test("captured text is cut, and steps written as text are left out", async () => {
  const { tracing, spans } = setup({ captureText: true });
  const wrapped = tracing.wrap(calls());
  for (const reply of [
    "word ".repeat(1000),
    '{"steps":[{"action":"type","text":"hunter2"}]}',
  ]) {
    tracing.asked("Hello");
    wrapped.status("Thinking…");
    wrapped.done(reply);
  }
  await tracing.flush(500);
  const [long, plan] = spans()
    .filter(({ name }) => name === "request")
    .map(fields);
  assert.equal(long.output.length, 2001);
  assert.equal(long.input, "Hello");
  assert.equal(plan.output, "[steps]");
});

test("spoken words are captured only as a finished request", async () => {
  const { tracing, spans } = setup({ captureText: true });
  const wrapped = tracing.wrap(calls({ workflow() {}, partial() {} }));
  // A built-in command never reaches a model, so there is nothing to trace.
  wrapped.status("Transcribing locally…");
  wrapped.workflow("type my password");
  await wrapped.act([{ action: "type", text: "x" }], true);
  wrapped.done("Done");
  assert.equal(tracing.pending, false);
  wrapped.workflow("What is this?");
  wrapped.status("Looking…");
  wrapped.done("A window");
  await tracing.flush(500);
  assert.deepEqual(
    spans().map((span) => fields(span).input),
    ["What is this?"],
  );
});

test("tracing is off without both keys, or with an unsafe address", () => {
  const callbacks = calls();
  const never = { fetch: assert.fail };
  for (const [settings, reason] of [
    [{}, "missing_keys"],
    [{ LANGFUSE_PUBLIC_KEY: "pk" }, "missing_keys"],
    [{ LANGFUSE_SECRET_KEY: "sk", LANGFUSE_PUBLIC_KEY: " " }, "missing_keys"],
  ]) {
    const tracing = createTracing(tracingConfig(settings), never);
    assert.equal(tracing.enabled, false);
    assert.equal(tracing.reason, reason);
    assert.equal(tracing.wrap(callbacks), callbacks);
    tracing.asked("x");
    tracing.stopped("x");
  }
  for (const baseUrl of [
    "http://langfuse.example",
    "http://127.0.0.1.example",
    "https://name:private@langfuse.example",
    "https://langfuse.example/?private=1",
    "ftp://localhost",
    "private",
  ]) {
    const tracing = createTracing({ ...config, baseUrl }, never);
    assert.equal(tracing.reason, "invalid_base_url");
    assert.equal(tracingHost({ ...config, baseUrl }), null);
  }
  for (const [baseUrl, host] of [
    ["", "cloud.langfuse.com"],
    ["https://us.cloud.langfuse.com", "us.cloud.langfuse.com"],
    ["http://[::1]:3000", "[::1]"],
    ["http://127.0.0.1:3000", "127.0.0.1"],
  ])
    assert.equal(createTracing({ ...config, baseUrl }).hostname, host);
  for (const [change, reason] of [
    [{ publicKey: "a:b" }, "invalid_keys"],
    [{ secretKey: "a\nb" }, "invalid_keys"],
    [{ projectId: "a\nb" }, "invalid_project_id"],
  ])
    assert.equal(createTracing({ ...config, ...change }).reason, reason);
});

test("settings come from a plain object, and text needs exactly true", () => {
  const read = (more) => tracingConfig({ LANGFUSE_HOST: "https://b", ...more });
  assert.equal(read().baseUrl, "https://b");
  assert.equal(read({ LANGFUSE_BASE_URL: "https://a" }).baseUrl, "https://a");
  for (const value of ["TRUE", "1", "yes", " true", true, undefined])
    assert.equal(read({ LANGFUSE_CAPTURE_TEXT: value }).captureText, false);
  assert.equal(read({ LANGFUSE_CAPTURE_TEXT: "true" }).captureText, true);
});

test("wrapped callbacks return, throw and receive exactly the same", async () => {
  const { tracing } = setup();
  const failure = Error("no");
  const promise = Promise.resolve("yes");
  const self = {};
  const seen = [];
  const bound = Object.assign(() => promise, { unsent: () => true });
  const wrapped = tracing.wrap({
    provider: "google",
    model: "m",
    done(...args) {
      seen.push(this, args);
      return promise;
    },
    error() {
      throw failure;
    },
    act: () => promise,
    zoom: () => "sync",
    bind: () => bound,
  });
  tracing.asked("x");
  assert.equal(wrapped.act([]), promise);
  assert.equal(wrapped.zoom({}), "sync");
  assert.equal(wrapped.bind("frame")([]), promise);
  assert.equal(wrapped.bind("frame").unsent(), true);
  assert.throws(() => wrapped.error("x"), failure);
  assert.equal(wrapped.done.call(self, "a", 2), promise);
  assert.equal(seen[0], self);
  assert.deepEqual(seen[1], ["a", 2]);
  // Clients check whether these exist. None may appear by itself.
  assert.equal("status" in wrapped, false);
  await tracing.flush(100);
});

test("a server that is down, refuses, hangs or throws changes nothing", async () => {
  for (const fetch of [
    () => {
      throw Error("private");
    },
    async () => {
      throw Error("private");
    },
    async () => new Response("no", { status: 401 }),
    async () => new Response("no", { status: 500 }),
    () => undefined,
    () => new Promise(() => {}),
  ]) {
    let requests = 0;
    const { tracing } = setup(
      {},
      {
        timeout: 30,
        fetch: (...args) => {
          requests++;
          return fetch(...args);
        },
      },
    );
    const done = [];
    const bot = new Google(
      "",
      tracing.wrap(calls({ done: (text) => done.push(text) })),
      async () => sse(chunk({ content: "Hi" }, "stop", { usage })),
    );
    await bot.ask("Hello");
    assert.deepEqual(done, ["Hi"]);
    await wait(60);
    assert.equal(tracing.pending, false);
    assert.equal(requests, 1); // No retry.
  }
});

test("a broken clock or random source stays out of the way", () => {
  for (const name of ["now", "random"]) {
    const { tracing } = setup(
      {},
      {
        [name]: () => {
          throw Error("broken");
        },
      },
    );
    const wrapped = tracing.wrap(calls({ done: () => "kept" }));
    tracing.asked("x");
    wrapped.status("Thinking…");
    assert.equal(wrapped.done("Hi"), "kept");
  }
});

test("one request at a time, and only the newest traces wait", async () => {
  const held = [];
  let most = 0;
  const { tracing, posts } = setup(
    {},
    {
      fetch: (url, init) => {
        posts.push(JSON.parse(init.body));
        const answer = Promise.withResolvers();
        held.push(answer);
        most = Math.max(most, held.length);
        return answer.promise;
      },
    },
  );
  const wrapped = tracing.wrap(calls());
  for (let i = 0; i < 200; i++) {
    tracing.asked("x");
    wrapped.done("y");
  }
  assert.equal(held.length, 1);
  while (held.length) {
    held.pop().resolve(new Response());
    await tick();
  }
  assert.equal(most, 1);
  const sizes = posts.map(
    (body) => body.resourceSpans[0].scopeSpans[0].spans.length,
  );
  assert.deepEqual(sizes, [1, 10, 10, 10, 10, 10]);
});

test("flush ends on time when the server hangs", async () => {
  const { tracing } = setup({}, { fetch: () => new Promise(() => {}) });
  tracing.asked("x");
  assert.equal(tracing.pending, true);
  const started = performance.now();
  await tracing.flush(50);
  assert(performance.now() - started < 1000);
});

test("Stop, a new request and errors each end the trace once", async () => {
  const { tracing, spans } = setup();
  const wrapped = tracing.wrap(calls());
  tracing.asked("one");
  // Realtime cancels before it starts. That isn't the end of this request.
  wrapped.cancel();
  wrapped.status("Looking…");
  wrapped.modelCall({ phase: "start", call: 1 });
  tracing.stopped();
  wrapped.done("late");
  tracing.asked("two");
  tracing.asked("three"); // before the second one finished
  wrapped.status("Looking…");
  wrapped.error("Check your Google API key.");
  tracing.stopped("Check your Google API key.");
  // The connection couldn't even be made.
  tracing.asked("four");
  tracing.stopped("Something nobody has classified: private");
  // Speech that interrupts, in a live conversation.
  wrapped.status("Thinking…");
  wrapped.cancel();
  wrapped.done("Listening…");
  // A client that was replaced can't end the next request.
  const next = tracing.wrap(calls());
  tracing.asked("five");
  next.status("Thinking…");
  wrapped.done("stale");
  next.done("Paused · You took control");
  await tracing.flush(500);
  const roots = spans().filter(({ name }) => name === "request");
  assert.deepEqual(
    roots.map(fields).map((f) => [f["metadata.status"], f["metadata.error"]]),
    [
      ["cancelled", "cancelled"],
      ["cancelled", "cancelled"],
      ["error", "auth"],
      ["error", "other"],
      ["cancelled", "cancelled"],
      ["cancelled", "took_control"],
    ],
  );
  assert.deepEqual(roots[2].status, { code: 2, message: "auth" });
  assert(!JSON.stringify(spans()).includes("private"));
  const [open] = spans().filter(({ name }) => name === "model");
  assert.equal(fields(open)["metadata.status"], "cancelled");
});

test("services that hide their calls get one generation per request", async () => {
  const { tracing, spans } = setup();
  const wrapped = tracing.wrap(calls({ provider: "api", selected() {} }));
  wrapped.selected("picked-model");
  wrapped.status("Thinking…");
  wrapped.done("Hi");
  await tracing.flush(500);
  const [root, generation, ...more] = spans().map(fields);
  assert.equal(root["metadata.model_calls"], "unknown");
  assert.equal(generation["metadata.scope"], "request");
  assert.equal(generation["model.name"], "picked-model");
  assert.deepEqual(more, []);
});

test("failures say what kind they are", async () => {
  const reply = (response) => async () => response;
  for (const [request, error] of [
    [reply(new Response("private", { status: 401 })), "auth"],
    [reply(new Response("private", { status: 429 })), "rate_limit"],
    [reply(new Response("private", { status: 502 })), "server"],
    [reply(new Response("private")), "invalid_reply"],
    [reply(sse()), "incomplete"],
    [async () => Promise.reject(Error("private")), "network"],
    [
      async () => Promise.reject(new DOMException("private", "TimeoutError")),
      "timeout",
    ],
  ]) {
    const { tracing, spans } = setup();
    await new Google("", tracing.wrap(calls()), request).ask("Hello");
    await tracing.flush(500);
    // A full model hands over to two others first.
    assert.equal(spans().length, error === "rate_limit" ? 4 : 2);
    for (const span of [spans()[0], spans().at(-1)]) {
      assert.equal(fields(span)["metadata.error"], error);
      assert.equal(span.status.code, 2);
    }
    assert(!JSON.stringify(spans()).includes("private"));
  }
  // It failed before there was a model call.
  const { tracing, spans } = setup();
  const frame = async () => {
    throw Error("private");
  };
  const bot = new Google("", tracing.wrap(calls({ frame })), assert.fail);
  await bot.ask("Hello");
  await tracing.flush(500);
  assert.equal(spans().length, 1);
  assert.equal(fields(spans()[0])["metadata.model_calls"], "unknown");
});

test("every action the model can use has a name here", async () => {
  const { tracing, spans } = setup();
  const wrapped = tracing.wrap(calls());
  const client = { controlRefs: true, observe() {}, bind() {} };
  const names = modelTool(client, "zoom").parameters.properties.steps.items
    .properties.action.enum;
  tracing.asked("x");
  for (const action of names) await wrapped.act([{ action }]);
  wrapped.done("y");
  await tracing.flush(500);
  assert.deepEqual(
    Object.keys(JSON.parse(fields(spans()[0])["metadata.actions"])),
    names,
  );
});

test("a late token count never delays the reply", async () => {
  let source, cancelled;
  const body = new ReadableStream({
    start: (controller) => void (source = controller),
    cancel: () => void (cancelled = true),
  });
  const send = (data) =>
    source.enqueue(Buffer.from("data: " + JSON.stringify(data) + "\n\n"));
  const counts = [];
  const response = new Response(body, {
    headers: { "Content-Type": "text/event-stream" },
  });
  send(chunk({ content: "Hi" }, "stop"));
  const message = await readMessage(
    response,
    undefined,
    undefined,
    "Test",
    (tokens) => counts.push(tokens),
  );
  assert.deepEqual(message, { role: "assistant", content: "Hi" });
  assert.deepEqual(counts, []);
  send({ choices: [], usage: { ...usage, note: "private" } });
  await tick();
  assert.deepEqual(counts, [{ input: 100, output: 20, total: 120 }]);
  assert.equal(cancelled, true);
});

test("a token count that never comes is given up on", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start: (source) =>
      source.enqueue(
        Buffer.from(
          "data: " + JSON.stringify(chunk({ content: "Hi" }, "stop")) + "\n\n",
        ),
      ),
    cancel: () => void (cancelled = true),
  });
  const { promise, resolve } = Promise.withResolvers();
  await readMessage(
    new Response(body, { headers: { "Content-Type": "text/event-stream" } }),
    undefined,
    undefined,
    "Test",
    resolve,
  );
  assert.equal(cancelled, false);
  const keep = setTimeout(assert.fail, 5000);
  assert.equal(await promise, null);
  clearTimeout(keep);
  assert.equal(cancelled, true);
});

test("a trace waits briefly for a late count, but flush doesn't", async () => {
  const { tracing, posts, spans } = setup();
  const wrapped = tracing.wrap(calls());
  const answer = (call) => {
    tracing.asked("x");
    wrapped.modelCall({ phase: "start", call });
    wrapped.modelCall({ phase: "end", call, status: "ok", usagePending: true });
    wrapped.done("y");
  };
  answer(1);
  await tick();
  assert.equal(posts.length, 0);
  wrapped.modelCall({ phase: "usage", call: 1, tokens: { total: 7 } });
  await tick();
  assert.equal(fields(spans()[1]).usage_details, '{"total":7}');
  answer(2);
  await tracing.flush(500);
  assert.equal(posts.length, 2);
});

test("OpenAI and one-piece replies report tokens, apart from the message", async () => {
  const output = [
    { type: "message", content: [{ type: "output_text", text: "Hi" }] },
  ];
  const events = [];
  const modelCall = (event) => events.push(event);
  const response = {
    status: "completed",
    output,
    usage: { input_tokens: 5, output_tokens: 6, total_tokens: 11 },
  };
  const bot = new OpenAI("", calls({ modelCall }), async () =>
    sse({ type: "response.completed", response }),
  );
  await bot.ask("Hello");
  const gateway = new CustomGateway(
    "",
    calls({ modelCall, baseUrl: "http://127.0.0.1:1/v1" }),
    async () =>
      Response.json({ choices: [{ message: { content: "Hi" } }], usage }),
  );
  await gateway.ask("Hello");
  assert.deepEqual(
    events.map(({ phase, status, usagePending, tokens }) =>
      phase === "usage" ? tokens : [phase, status, usagePending],
    ),
    [
      ["start", undefined, undefined],
      { input: 5, output: 6, total: 11 },
      ["end", "ok", false],
      ["start", undefined, undefined],
      { input: 100, output: 20, total: 120 },
      ["end", "ok", false],
    ],
  );
  assert(events.filter((e) => e.phase === "end").every((e) => e.ms >= 0));
});

test("an observer that throws can't break a request", async () => {
  const done = [];
  const modelCall = () => {
    throw Error("broken");
  };
  const bot = new Google(
    "",
    calls({ modelCall, done: (text) => done.push(text) }),
    async () => sse(chunk({ content: "Hi" }, "stop")),
  );
  await bot.ask("Hello");
  assert.deepEqual(done, ["Hi"]);
});

test("token counts are only asked for when the option is on", async () => {
  for (const streamUsage of [undefined, true]) {
    let body;
    const bot = new Google("", calls({ streamUsage }), async (_, init) => {
      body = JSON.parse(init.body);
      return sse(chunk({ content: "Hi" }, "stop"));
    });
    await bot.ask("Hello");
    assert.deepEqual(
      body.stream_options,
      streamUsage && { include_usage: true },
    );
  }
});

test("the terminal says once whether Langfuse took the data, without a key", async () => {
  const lines = [];
  let answer = () => new Response("private", { status: 401 });
  const { tracing } = setup(
    {},
    { fetch: async () => answer(), log: (line) => lines.push(line) },
  );
  const bot = new Google("", tracing.wrap(calls()), async () =>
    sse(chunk({ content: "Hi" }, "stop", { usage })),
  );
  const ask = async () => {
    await bot.ask("Hello");
    await wait(20);
  };
  await ask();
  await ask();
  answer = () => {
    throw Error("private");
  };
  await ask();
  answer = () => new Response("{}");
  await ask();
  assert.equal(lines.length, 3);
  assert.match(lines[0], /refused your keys at cloud\.langfuse\.com/);
  assert.match(lines[1], /couldn’t be reached/);
  assert.match(lines[2], /received/);
  assert.doesNotMatch(lines.join(), /private|lf-synthetic|Hello/);
});
