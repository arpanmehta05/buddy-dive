const test = require("node:test");
const assert = require("node:assert/strict");
const { Nvidia } = require("../app/nvidia");
const { checkKey } = require("../app/connections");
const { services } = require("../app/ai");
const { selectProvider } = require("../app/headless/cli");
const {
  availableKey,
  credentials,
  defaults,
  readKey,
  saveConfig,
} = require("../app/providers");

const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
const save = (provider, key, model = defaults[provider]) =>
  saveConfig({}, { provider, model, key, preferences: "" }, storage, {});

test("NVIDIA gets the model, picture and tool, and thinks only briefly", async () => {
  const answers = [];
  const client = new Nvidia(
    "nvapi-sample",
    {
      model: defaults.nvidia,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      error: assert.fail,
      done: (answer) => answers.push(answer),
    },
    async (url, options) => {
      assert.equal(url, "https://integrate.api.nvidia.com/v1/chat/completions");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "Bearer nvapi-sample");
      const body = JSON.parse(options.body);
      assert.equal(body.model, "nvidia/nemotron-3.5-super-vl-120b-a12b");
      assert.equal(body.stream, true);
      assert.equal(body.reasoning_effort, "low");
      assert.equal(body.messages.at(-1).content[1].type, "image_url");
      assert.equal(body.tools[0].function.name, "desktop");
      return Response.json({ choices: [{ message: { content: "Hello" } }] });
    },
  );
  await client.ask("What is on my screen?");
  assert.deepEqual(answers, ["Hello"]);
});

test("the key check asks for one word, since a model list may not prove a key", async () => {
  await checkKey(
    "nvidia",
    defaults.nvidia,
    "nvapi-sample",
    async (url, init) => {
      assert.equal(url, "https://integrate.api.nvidia.com/v1/chat/completions");
      const body = JSON.parse(init.body);
      assert.equal(body.model, defaults.nvidia);
      assert.equal(body.max_tokens, 1);
      return new Response("");
    },
  );
});

test("an NVIDIA key is only ever saved for NVIDIA", () => {
  const saved = save("nvidia", "nvapi-sample");
  assert.equal(readKey("nvidia", saved, storage, {}), "nvapi-sample");
  assert(credentials(saved, {}).nvidia.saved);
  assert.equal(availableKey({ nvidiaSecret: "saved" }, {}), "nvidia");
  for (const id of ["openai", "google", "gemini", "deepseek", "trustedrouter"])
    assert.throws(() => save(id, "nvapi-sample"), /Choose NVIDIA/, id);
  for (const key of ["sk-or-sample", "AIzaSample", "sk-proj-sample"])
    assert.throws(() => save("nvidia", key), /beginning with nvapi-/, key);
});

test("both free options say that the service may keep what it sees", () => {
  for (const id of ["google", "nvidia"]) {
    const model = services
      .flatMap((service) => service.models)
      .find((m) => m.connection === id && m.id === defaults[id]);
    assert.match(
      model.detail,
      /^Free.* your screen and text to improve its products/,
    );
  }
});

test("the terminal version works with Google and NVIDIA too", () => {
  const env = { GEMINI_API_KEY: "google", NVIDIA_API_KEY: "nvapi-sample" };
  assert.equal(selectProvider({}, env).model, "gemini-3.5-flash-lite");
  const named = selectProvider({}, { ...env, BUDDY_PROVIDER: "nvidia" });
  assert.equal(named.Client, Nvidia);
  assert.equal(named.key, "nvapi-sample");
  const chosen = { provider: "google" };
  assert.equal(
    selectProvider(chosen, { ...env, BUDDY_PROVIDER: "nvidia" }).id,
    "google",
  );
  assert.throws(
    () => selectProvider({}, { ...env, BUDDY_PROVIDER: "nvida" }),
    /Unknown provider nvida/,
  );
});
