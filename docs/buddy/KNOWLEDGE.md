# Buddy knowledge base

Written in phase 1 for the security, builder and verifier agents. Base: upstream `saadkamal/opensky` v0.9.13 at `cd7a42f`, branch `buddy-setup`. Line numbers are for that commit and will drift once builders edit.

**Labels.** Statements with a `file:line` or an official URL are **confirmed** by reading that source, unless marked otherwise. **[run]** means observed by running it in this container. **[search]** means a search-engine summary of an official page that could not be opened directly: treat as likely, not proven. **[unverified]** means not established. Paths without a folder are under `app/`.

## 0. Read this first

1. **`GEMINI_API_KEY` alone selects Gemini Live**, which streams microphone audio and screen images (`providers.js:96-105`, `ai.js:37-43`). The quieter `google` provider is never chosen automatically; it needs `config.provider`.
2. **The app's `google` default, `gemini-4-neon` (`providers.js:79`), is not on Google's free tier [search].** `gemini-4-hydrogen` is.
3. **A provider id missing from `checks` sends its key to TrustedRouter** (`connections.js:66-68`). Adding "nvidia" without a `checks` entry would leak the key.
4. **`LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are not stripped** from the environment inherited by child processes: the filter only matches `/_API_KEY$/i` (`providers.js:67-70`).
5. **Langfuse Basic auth with `public:secret` still works for project keys**, although its docs now lead with a Bearer token plus project ID (sections 9.3 and 11).
6. **Chromium contacts Google by itself** for a spellcheck dictionary. A `fetch` lock cannot see it, nor can `webRequest` (section 3.4).
7. **Own-window detection matches the name "opensky"** (`linux.js:162`, `controls/linux.js:47,97`). Renaming the windows without these can let the assistant act on its own approval window.
8. `new Updates` (`main.js:719`) captures `fetch` before `followSystemProxy` (`main.js:4200`), so a network lock must be installed at the very top of `main.js`.

## 1. Baseline

### 1.1 Results [run]

| Check | Node | Result |
| --- | --- | --- |
| `node scripts/check-lockfile.js` | 22 | pass, silent |
| `npm ci --ignore-scripts` | 22 | pass, 0 vulnerabilities reported |
| `node --test` | 22.24.0 | **1594 tests, 1586 pass, 0 fail, 8 skipped** (same as upstream reference) |
| `node --test` | 24.24.0 | **1594 tests, 1587 pass, 0 fail, 7 skipped** |
| `npm run check` | 24.24.0 | exit 0 |
| `npm run smoke`, as root | 22 | **fails**: Electron refuses root without `--no-sandbox`; passing the flag does not fix the Wayland child launches |
| `npm run smoke`, as uid 65534 | 22 | exit 0 |

**The one difference** is `test/proxy.test.js:133`, "downloads, services and live conversations leave through the system's proxy". It skips on Node 22 ("Needs a newer Node.js") and passes on 24. The other 7 skips are platform or library limits: 4 Windows, 2 macOS, 1 PyGObject.

The Prettier part of `npm run check` covers `app scripts test design/*.html design/*.json package.json`. It does not cover `docs/`.

### 1.2 Commands that work

Container default is Node 22 at `/opt/node22/bin`. Node 24, which AGENTS.md asks for, is at
`/tmp/claude-0/s/323756488959/scratchpad/node24/node-v24.24.0-linux-x64/bin` (checksum verified; session-only).

```sh
cd /home/user/buddy-dive-
export PATH=/tmp/claude-0/s/323756488959/scratchpad/node24/node-v24.24.0-linux-x64/bin:$PATH
node scripts/check-lockfile.js && npm ci --ignore-scripts
node node_modules/electron/install.js      # once: --ignore-scripts skips the Electron binary
node --test test/<name>.test.js            # one file
npm run check                              # Prettier and all tests
```

Smoke must run as a non-root user, with Node 22 because the scratchpad is readable by root only:

```sh
mkdir -p /tmp/smokehome && chown nobody /tmp/smokehome
cd /home/user/buddy-dive-
PATH=/opt/node22/bin:$PATH setpriv --reuid=65534 --regid=65534 --clear-groups \
  env HOME=/tmp/smokehome XDG_RUNTIME_DIR= TMPDIR=/tmp/smokehome xvfb-run -a npm run smoke
```

Don't pipe it if you need the exit code. `node_modules` is installed, including Electron.

## 2. Architecture

Electron 45.7.0, CommonJS, plain JavaScript. Main process: `main.js` (4319 lines). CLI: `bin/opensky-cli.js` to `headless/cli.js`.

### 2.1 Startup order in main.js

| Line | What |
| --- | --- |
| 19 | reads `OPENSKY_WAYLAND_LOCAL`. **An `.env` loader must run before this** |
| 21 | loads the desktop driver (`linux.js` or `native.js`) |
| 39-40 | X11 relaunch. `gnome.js:58-77` starts the AppImage with the full `process.env` |
| 182 | `provider()` |
| 235 | `providerEnv = takeProviderEnvironment(process.env)`: captures and strips keys |
| 265 | `packagedWhisper()` definition; called at 4149 |
| 276 | `config` |
| 649 | `reviewMode()` |
| 718-719 | `new Login`, `new Updates` (captures `fetch`) |
| 815 / 835 / 867 | `write()` (atomic, 0600), `change()`, `settings()` |
| 1069 | `connect` IPC handler: checks and saves a chosen AI |
| 3089-3369 | `connect()`: builds the provider client |
| 3373-3386 | API key page links |
| 3849 / 3940 | typed `command` IPC, `run()` |
| 4059-4084 | `windowFor()`: sandbox, context isolation, navigation blocked |
| 4085-4108 | `cleanup()` |
| 4110 | single-instance lock |
| 4115 | `whenReady`: preferences path 4121, `trustSystem()` 4199, `followSystemProxy` 4200, `OnDevice` 4206, `Setup` 4212, `Presence` 4258, `updates.schedule` 4260 |
| 4316 | `will-quit` |

### 2.2 Request flow

1. **Typed:** bar, then IPC `command` (3849), `run()` (3940). Built-in commands, saved workflows and numbers are matched locally and never reach a model. Otherwise `connect()` (4047) and `client.ask(input)` (4048).
2. **Spoken:** `bar.js:368` opens the microphone and sends PCM on IPC `audio` (`main.js:3411`) to `live.audio`. Text providers transcribe with local Whisper first, then match local commands. Live providers send the audio out directly.
3. **Ask loop** (`chat-completions.js:109`): up to 20 rounds of screenshot, request (line 196, 90 s timeout), reply. A reply is text, or a call to the single tool `desktop` with `steps`.
4. Steps go to the `act` callback (`main.js:3261`), then `controls/guard.js` checks and possibly the approval window, then the desktop driver.
5. The turn ends in `done` (`main.js:3274`) or `error: stop` (3306).

### 2.3 Provider map (`main.js:3103-3119`)

| id | Class | Wire |
| --- | --- | --- |
| `openai` | `OpenAI`, `openai.js:78` | Responses API, streaming, `store:false` |
| `google` | `Google`, `openai.js:103` | OpenAI-compatible, streaming, `reasoning_effort:"low"` |
| `gemini`, `routerlive` | `Gemini`, `gemini.js` and `gemini-wire.js` | Live WebSocket |
| `api` | `Live`, `realtime.js` | OpenAI Realtime WebSocket |
| `openrouter`, `vercel`, `deepseek`, `trustedrouter` | own files | OpenAI-compatible |
| `custom` | `CustomGateway`, `vercel.js:53` | OpenAI-compatible, not streaming, sends no reasoning option |
| `here`, `ollama`, `studio` | `LocalVision` | loopback |
| `minicpm` | `MiniCPM` | loopback WebSocket |
| `chatgpt` | `Subscription`, `codex.js` | Codex child process |

## 3. Every outbound address

"Auto" means it can happen without a user action at that moment.

### 3.1 AI services

| Host | Source | Trigger | Data sent | Auto? | Only with |
| --- | --- | --- | --- | --- | --- |
| `api.openai.com/v1/responses` | `openai.js:80` | request | text, history, screenshots | no | `openai` |
| `generativelanguage.googleapis.com/v1beta/openai/chat/completions` | `openai.js:107` | request | same | no | `google` |
| `wss://generativelanguage.googleapis.com/ws/…BidiGenerateContent?key=` | `gemini-wire.js:17` | listening or request | **audio, about 1 screen frame a second**, text. **Key is in the URL**: never log full URLs | while listening | `gemini` |
| `wss://openrouter.ai/api/alpha/realtime` | `gemini-wire.js:117` | same | same | while listening | `routerlive` |
| `wss://api.openai.com/v1/realtime` | `realtime.js:75` | same | audio, selected images, text | while listening | `api` |
| `openrouter.ai/api/v1/chat/completions` | `openrouter.js:24` | request | text, screenshots, sometimes voice clips | no | `openrouter` |
| `openrouter.ai/api/v1/models` | `openrouter.js:6` | "More models" | nothing personal | no | any |
| `ai-gateway.vercel.sh/v1` | `vercel.js:7` | request, model list | text, screenshots | no | `vercel` |
| `api.deepseek.com` | `deepseek.js:4` | request, model list | text, screenshots | no | `deepseek` |
| `api.trustedrouter.com/v1` | `trustedrouter.js:4`, `connections.js:67` | request, key check | text, screenshots | no | `trustedrouter`, **and any id without a `checks` entry** |
| the custom base URL | `vercel.js:58`, `connections.js:217` | setup, request | setup may send tiny test pictures; then text, screenshots | no | `custom` |
| service hosts above | `connections.js:13-25`, `62-93` | connecting a key | the key, model id | no | the chosen one |

Opening the bar can start listening by itself when speech is transcribed locally. Live providers wait for an opt-in (`providers.js:19-20`).

### 3.2 Updates and downloads

| Host | Source | Trigger | Auto? |
| --- | --- | --- | --- |
| `api.github.com/repos/saadkamal/opensky/releases` | `updates.js:7`, `182` | 30 s after launch, then daily | **yes**, if packaged and `automaticUpdates === true`; also "Check now" |
| `github.com/saadkamal/opensky/releases/download` | `updates.js:5`, `354`, through electron-updater | after a found update | can follow the above |
| `registry.npmjs.org/@openai/codex/…0.178.0…` | `connector.js:157` | choosing ChatGPT without Codex installed; SHA-512 pinned | no |
| `huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF` | `on-device.js:12` | choosing the private AI; digest checked. **Follows redirects to another host** (`download.js:76` sets no `redirect`) | no |

electron-updater uses Electron's `net` on its own session partition (`node_modules/electron-updater/out/electronHttpExecutor.js:7-8`), so a `fetch` wrapper does not see it.

### 3.3 Loopback

`local-services.js:6-13`: studio 8080, whisper 8178, minicpm 9060, ollama 11434, each overridable with `OPENSKY_<NAME>_PORT`. Packaged Whisper and llama servers use a random `127.0.0.1` port and secret path (`whisper.js:28,93`). MiniCPM uses a raw `ws` socket (`minicpm.js:21`).

### 3.4 Chromium's own traffic [run]

A net-log of the smoke run, and of a minimal Electron window, shows requests to
`https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-2.bdic`: the **spellcheck dictionary**, automatic at startup, not in app code. It sends no user text. Tried in the minimal window on Linux:

| Attempt | Request still made? |
| --- | --- |
| `webPreferences.spellcheck: false` | **yes** |
| `session.setSpellCheckerEnabled(false)` in `whenReady` | **yes** |
| `webRequest.onBeforeRequest` cancelling everything | **yes**, and the listener never saw it |
| `--host-resolver-rules`, `--disable-features=SpellcheckService` | **yes**, still attempted |
| **`session.setSpellCheckerLanguages([])` inside `app.on("session-created")`** | **no** |

Use the last one, registered before `whenReady`. Not tested on Windows or macOS **[unverified]**. No other Chromium host appeared in the URL extraction, but the runs were short and offline from Google, so other background traffic is not ruled out.

### 3.5 Renderer windows

Every page has a Content-Security-Policy and loads from disk. No renderer code uses `fetch`, `WebSocket` or `RTCPeerConnection`; `getUserMedia` and `getDisplayMedia` (`bar.js:368,561`) are local capture. The exception is the user-driven **browser window** (`browser/index.js:43,283`): it opens any HTTPS origin the user types, blocks cross-origin requests with its own `onBeforeRequest` (line 52) and uses a throwaway partition.

### 3.6 Child processes that can use the network

| Child | Source | Network |
| --- | --- | --- |
| Codex | `codex.js:113` | talks to OpenAI itself. **Outside any in-process lock** |
| Whisper, llama | `whisper.js:94` | loopback; llama is started with `--offline` |
| Apps the user asks to open | drivers | whatever that app does |

### 3.7 Links opened in the user's browser

All are user-initiated: OpenAI sign-in (`main.js:197-215`, origin checked), `openLink` for any HTTPS URL (973-978), OS settings (1210-1261), Linux guide on GitHub (1263), opening a program or site (2275), API key pages (3373-3385), release page (`updates.js:177`). The "open browser" command can open google.com (`commands.js:11`, `linux.js:88`).

### 3.8 CLI

`headless/cli.js` supports only `openrouter`, `vercel`, `custom`, `ollama` and `chatgpt`. **It has no `google` or `gemini`.** Keys come from the environment only. It never runs `main.js`, so a lock or `.env` loader needs its own hook there.

### 3.9 Build time only

`scripts/whisper.js:18,23` (GitHub, Hugging Face), `scripts/llama.js:6` (GitHub), `check-whisper.js:18` (raw.githubusercontent.com), Electron's installer, the npm registry. electron-builder's own tool downloads are **[unverified]**.

## 4. How requests are made, and where a lock can go

- Provider classes take `request = fetch` as a default parameter, resolved when the object is constructed.
- `followSystemProxy` (`proxy.js:84-88`) replaces `globalThis.fetch`. `new Updates` (`main.js:719`) and the Whisper server (4149) are built before it runs (4200).
- `ProxiedSocket` (`proxy.js:100-109`) is the default socket of `gemini.js:129` and `realtime.js:69`. MiniCPM uses raw `ws`.

**Recommended lock, all layers needed:**

| Layer | Hook | Covers |
| --- | --- | --- |
| 1. `fetch` | wrap `globalThis.fetch` as the first statement of `main.js`, before other requires. `followSystemProxy` then wraps the lock, so it still checks the real target | all provider, catalogue, key-check, update-check and download requests |
| 2. Sockets | host check in the `ProxiedSocket` constructor | Gemini Live, OpenRouter Live, OpenAI Realtime |
| 3. Electron sessions | `app.on("session-created")`: no spellcheck languages, plus `webRequest` deny for non-file requests | windows, stray Chromium session requests |
| 4. Updater | never construct or schedule it | electron-updater |
| 5. Codex | refuse to spawn in `Server` (`codex.js:107`) unless `chatgpt` is chosen | child process |

Traps:

- **Redirects** are invisible to a `fetch` host check unless `redirect` is `"error"` or `"manual"`. Provider calls set it (`chat-completions.js:198`, `connections.js:86`); `download.js:76` does not. The lock can force `"error"`, but that breaks the Hugging Face download unless its CDN hosts are followed and checked one by one.
- Electron allows one `onBeforeRequest` listener per session, so exclude the browser window's `browser-<uuid>` partition from layer 3 or its own rule is replaced. Decide whether that browser feature is outside the lock and tell the user.
- A socket-level check would see the system proxy's host instead of the target. Prefer URL-level checks. Whether patching `net`/`tls` affects built-in `fetch` is **[unverified]**.
- **Allowed hosts must change when the user connects a new AI.** The key check runs before the choice is saved (`main.js:1069`), so allow the candidate host for that check only.
- `proxy.js:90-95` lists proxy addresses only for `chatgpt`, `api`, `gemini` and `routerlive`.
- The host log must store host and time only. The Gemini Live URL contains the key.

## 5. Keys and environment

- `providers.js`: `names` 21, `slots` 34, `variables` 46, `takeProviderEnvironment` 60, `defaults` 77, `availableKey` 96.
- Environment keys: `OPENAI_API_KEY`, `GEMINI_API_KEY`, `AI_GATEWAY_API_KEY`, `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY`, `TRUSTEDROUTER_API_KEY`, `OPENSKY_CUSTOM_API_KEY`, plus `OPENSKY_CUSTOM_BASE_URL` and `OPENSKY_MODEL` (applies only to provider `api`).
- Every `*_API_KEY` is deleted from `process.env`, but only known names are read. **`NVIDIA_API_KEY` is stripped and then ignored** today.
- Automatic choice order: `gemini`, `api`, `openrouter`, `vercel`, `deepseek`, `trustedrouter`. Never `google` or `custom`.
- Saved keys are encrypted with Electron `safeStorage` into `preferences.json`. Saving is refused when Linux only offers `basic_text` (`providers.js:253-262`). A custom key is bound to its base URL (151-154).

**Child environments**

| Child | Gets |
| --- | --- |
| Codex (`codex.js:110-112`) | all of `process.env` without keys, plus proxy variables |
| Whisper, llama (`whisper.js:94`), Linux app launches, `open` | inherits all of `process.env` |
| AppImage relaunch (`gnome.js:58-77`) | full `process.env`, **before keys are stripped**; it is Buddy itself |
| Windows helper (`controls/windows.js:94`) | `SystemRoot`, `WINDIR` only |
| GNOME helper (`gnome.js:180`), Linux controls (`controls/linux.js:296`) | allow-list |
| Worker threads (`platform.js:19`, `pointing.js:77`) | empty |

So anything a `.env` loader puts in `process.env` that is not stripped reaches several children. Capture and delete `LANGFUSE_*` at the same point.

`.gitignore` already ignores `.env` and `.env.*`. **`.env.example` therefore needs a `!.env.example` line.** `scripts/verify-sources.js` rejects `.env*` files inside packages. For a packaged app, choose where `.env` lives (the settings folder is the natural place); the working directory is unreliable.

## 6. Approval

- `reviewMode` is `matters` (default), `all` or `never` (`providers.js:5-9`). Old saved `all` moves to `matters` once (13). Changing connection turns `never` back to `matters` (208).
- `controls/guard.js`: `needsReview` 45, `asks` 236, enforcement 801. Numbered choices always ask. `never` skips the rest. `matters` asks only when a step has a cost.
- **Mandatory:** sensitive steps in saved workflows always ask (`requireReview`, set at `main.js:2725`).
- `controls/cost.js` classifies pay, delete, run, send, record, move, agree and unknown. The model's own `effect` can add a question, never remove one. For pay, delete, run and unknown a spoken yes is not enough (`needsHand`, 221).
- `controls/review.js:272` `approve`: needs trusted input events, waits 400 ms before accepting, timeout means no (24 s, rule ASK-2), window hidden from screen capture.
- The CLI asks for a 4-digit code on the terminal (`headless/approve.js`).
- Rules to keep true, in `PRODUCT.md`: AI 256-269, ASK 679-691, UPD 1037-1043, DATA 1116-1120. **DATA-1 says nothing is collected about use, and DATA-3 requires `SECURITY.md` to list any new destination.** Langfuse tracing changes both, so B's work needs those texts updated.

## 7. Local files

| What | Where |
| --- | --- |
| Settings folder | Electron `userData`: the OS app-data folder plus the app name. On Linux normally `~/.config/<productName>` **[standard Electron behaviour, path not run-verified]** |
| Inside it | `preferences.json`, workflows JSON, `gnome-session` (0600), `connector/<version>/`, `models/`, Chromium data |
| Autostart, Linux | `~/.config/autostart/opensky.desktop` (`login.js:75`) |
| Recordings | `<Videos>/Opensky-<time>.webm` (`main.js:2836`) |
| CLI temporary files | `opensky-capture-*` (`headless/capture.js:258`) |

There is no app log file. Changing `productName` gives Buddy its own folder. Settings and saved keys from an installed Opensky will not carry over, which the task wants. Keep the autostart file name separate too, so the two apps don't overwrite each other.

## 8. The name "Opensky"

Largest files: `i18n.js` (322 lines), `PRODUCT.md` (170), `SECURITY.md` (83), `README.md` (60), `design/prototype.html` (55), `main.js` (43), `setup.js` (21), `updates.js` (12).

### 8.1 Must change

| Group | Places |
| --- | --- |
| **Safety, together with titles and WM class** | `linux.js:162` (`^Opensky$`), `controls/linux.js:47` (WM class), `:97` (accessible app name), `packaging/omarchy/opensky.lua`. **Match both `buddy` and `opensky`.** Prefer an exact or anchored match for "buddy": a substring would also exclude unrelated apps with that word in their name |
| Window titles and labels | `bar.html:9,17,23,26`, `menu.html:6,12`, `coach.html:6`, `helper.html:6`, `overlay.html:4`, `setup.html:9`, `controls/review.html:12` |
| Main process text | `main.js:1908,1918,1919,1959,3125`, `presence.js:34,56,64,162,202`, `menu.js:13`, `setup-window.js:107`, `settings.js:699`, `login.js:189`, `trouble.js`, `setup.js` |
| Translations | `i18n.js`: about 70 entries in each of ko, zh-Hans and zh-Hant. **Change keys and values together with the `tr()` call** |
| Model prompts | `realtime.js:11`, `local-vision.js:128`, `commands.js` tool text |
| Spoken prefix | `commands.js:137`: add `buddy`, keep `open sky` |
| CLI text | `headless/approve.js:98`, `headless/target.js:131` |
| Package | `package.json:2` name to `buddy-dive`, `:3` productName, `:13` pack id and "Opensky Dev", `:46` appId, `:163` executableName, `:176,188,29` artifact names, `NSMicrophoneUsageDescription`; `package-lock.json` name in **two** places |
| Build checks tied to those | `scripts/verify-package.js`, `check-mac-launch.js:52-54`, `check-mac-release.swift:69`, `verify-mac.sh:9`, `updates.js:108`, `windows-helper.cs:19-20`, `.github/workflows` |
| Updates | `updates.js:5-7`, `package.json:53-56` publish block: disable or remove |

### 8.2 Decide

`X-Title: Opensky` (`openrouter.js:25`, `gemini-wire.js:119`, asserted at `test/gemini.test.js:1383`), Codex `clientInfo` name (`codex.js:187`), updater User-Agent (`updates.js:185`, moot if disabled).

### 8.3 Must stay

`LICENSE` and its copyright line, credits, all `OPENSKY_*` variables, IPC names such as `opensky:review`, `opensky-controls.exe`, `opensky_local`, GNOME and PipeWire tokens, `x-opensky-paste`, benchmarks, upstream links in the README and translated guides. No custom URL scheme is registered.

### 8.4 Tests and checks that constrain edits

| Test | Constraint |
| --- | --- |
| `i18n.test.js` | every `tr()` string and every `ai.js` `detail` must be in all 3 tables; unused entries fail; `{gaps}` must match |
| `design.test.js` | generated files must match generators; every screen needs a picture, a FLOWS and a PRODUCT entry; no raw colours or sizes; relative links must exist |
| `languages.test.js` | README and translated guides must keep upstream demo and download links and default model names. **Add the fork credit; don't replace those links** |
| `website.test.js` | website version equals `package.json` |
| `connections.test.js:22-36` | each service's **first** suggested model must equal `defaults[connection]`; `livePair("gemini").quiet.id` must be `gemini-4-neon` |
| `onboarding.test.js:20`, `:398` | Gemini defaults; pack appId must differ from build appId |
| `provider-environment.test.js` | environment stripping |
| `check-lockfile.js` | no install hooks, registry URLs only |

Tests that assert the name include approval, bar-preview, diagnostics, gemini, headless-cli, i18n, languages, linux, linux-controls, linux-launch, login, numbers, onboarding, setup-window, shortcuts, updates, verify-sources, website, whisper, window-lifecycle and workflows. Find them with `git grep -n "Opensky" test`.

## 9. Official docs

### 9.1 Google Gemini

This container cannot open `aistudio.google.com`, and `ai.google.dev` redirects there. **Everything here is [search].** Open the pages before publishing any claim.

| Model id | Free tier | Images | Tools | API |
| --- | --- | --- | --- | --- |
| `gemini-4-hydrogen` | **yes** | yes | yes | standard only, **no Live** |
| `gemini-4-neon` | **no** (one summary conflicted) | – | – | standard |
| `gemini-4-live` | yes | yes | yes | Live only |

Sources: <https://aistudio.google.com/docs/models/gemini-4-hydrogen>, <https://aistudio.google.com/docs/pricing>, <https://aistudio.google.com/docs/thinking>.

- Hydrogen thinking levels are low, medium, high and xhigh, default high; "minimal" is rejected and thinking can't be turned off. The app's `"low"` is accepted.
- **Data use:** on the free tier, "Content used to improve our products" is Yes; on paid, No. Upstream's `SECURITY.md` says the same. Whether people review free-tier content is **[unverified]**.
- **Fit:** Hydrogen cannot run through `gemini.js`, which speaks only Live. It fits provider `google` (`openai.js:103`) with a new entry in `ai.js`. Images plus tools for Hydrogen through the OpenAI-compatible endpoint: **[unverified]**, needs one live test.

### 9.2 NVIDIA

Candidate: **`nvidia/nemotron-3.5-super-vl-120b-a12b`**, page read directly: <https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b>

- "Start building with a free API endpoint", "Input Modalities Text, Image, Video", "Function Calling Supported". Base URL `https://integrate.api.nvidia.com/v1`, 262K context.
- The page's schema has `tools`, `tool_choice` and `reasoning_effort` none, low or high, **default high**.
- Limits: "Up to 40 rpm", "10,000 requests per day", "Rate limits may vary by model". One Buddy task can use up to 20 requests.
- **Logging:** "Your input and output will be recorded to provide you with this trial experience and to improve NVIDIA products and services". The page adds: "**Do not upload any confidential information or personal data**". Buddy sends screenshots, so this must be shown to the user before they choose it.
- Intended use is prototyping: "prototyping, research, development and testing purposes only" (<https://docs.api.nvidia.com/nim/docs/product>).
- **[unverified]:** any live call (the host is blocked here), image size limit, data-URL images, key prefix.

**How to connect.** `custom` works in principle: `OPENSKY_CUSTOM_BASE_URL=https://integrate.api.nvidia.com/v1` with `OPENSKY_CUSTOM_API_KEY`, then choose it in Settings and type the model id. Browsing the list instead makes setup send test pictures to several models. `CustomGateway` sends no reasoning option, so the model would run at "high" inside a 90 s limit. **Better: a dedicated `nvidia` provider** with streaming and `reasoning_effort: "low"`. It needs entries in `providers.js` (names, slots, variables, defaults), `ai.js`, `connections.js` `checks`, and `main.js` (client map, key link).

### 9.3 Langfuse over OpenTelemetry

Pages read directly: <https://langfuse.com/integrations/native/opentelemetry> and <https://cloud.langfuse.com/generated/api/openapi.yml>.

- **Endpoint:** `POST <host>/api/public/otel/v1/traces`. HTTP with JSON or protobuf, no gRPC. The old `/api/public/ingestion` is deprecated.
- **Hosts:** `cloud.langfuse.com` (EU), `us.cloud`, `jp.cloud`, `hipaa.cloud.langfuse.com`, or self-hosted such as `http://localhost:3000`.
- **Auth, differs from the brief:** "Langfuse authenticates requests with your secret key as a Bearer token and the project ID in the `langfuse-project-id` header". The OpenAPI file documents Basic auth with **username = project ID**, password = secret key. **Resolved from the server source:** `pk-lf-…:sk-lf-…` Basic is still parsed and accepted; the `langfuse-project-id` header is ignored for a project key and needed only for an organization key (langfuse/langfuse `main`, read 2026-12-24: `web/src/features/apiKey/helpers/parseAuthorizationHeader.ts`, `web/src/features/public-api/server/enforceAuth.ts`, `getProjectId`). Not tested with a live key.
- Header `x-langfuse-ingestion-version: 4`; without it data can take up to 10 minutes to appear.
- **Body:** `{resourceSpans:[{resource, scopeSpans:[{spans:[…]}]}]}`. Each span has `traceId` (32 hex characters), `spanId` (16), `parentSpanId`, `name`, `kind: 1`, start and end `UnixNano`, and `attributes` as `{key, value:{stringValue}}`. Send both times; decimal strings avoid number rounding **[string form from general knowledge]**.
- **Attributes:** `langfuse.trace.name`, `langfuse.session.id`, `langfuse.environment`, `langfuse.observation.type` (`span`, `generation`, `tool`, …), `.input`, `.output`, `.model.name`, `.usage_details` (JSON string), `.level`, `.status_message`, `.metadata.*`. `langfuse.trace.input` and `.output` are deprecated; use the root observation.

### 9.4 Where trace data is available

- Start and finish: the callbacks at `main.js:3173`, chiefly `done` 3274, `error` 3306, `act` 3261. One wrapper covers every provider.
- Token usage is **not** exposed. `chat-stream.js:172` skips usage-only chunks and returns at the finish reason; `stream_options` is not sent. OpenAI's `response.completed` event may carry `response.usage` (`openai.js:46`) **[unverified shape]**.
- Never attach usage to the returned message: `openai.js:18` and the history replay it to the service.
- **Leak risks:** `done` text, `status` partials, `steps[].text` (typed text), window titles, workflow inputs and error messages can all contain personal content. With text capture off, send only action names, counts, durations, model, provider and a fixed error category.

## 10. File ownership plan

A's rename touches most files B and C want, so the order is: new modules in parallel, then the rename is handed over, then B and C on separate files.

### Step 1, in parallel

| Builder | Works on |
| --- | --- |
| **A** Rename | all existing files listed under A below, and `main.js` |
| **B** Langfuse | **new files only:** `app/tracing.js`, `test/tracing.test.js` |
| **C** Safety | **new files only:** `app/env-file.js`, `app/network-lock.js`, `.env.example`, and a test for each |

**A owns:** `package.json`, `package-lock.json`, `i18n.js`, every HTML page, `bar.js`, `menu.js`, `settings.js`, `setup.js`, `setup-window.js`, `presence.js`, `login.js`, `trouble.js`, `updates.js`, `linux.js`, `controls/linux.js`, `commands.js`, `realtime.js`, `local-vision.js`, `gemini-wire.js`, `openrouter.js`, `headless/*`, `packaging/`, `scripts/`, `.github/`, `design/`, `README.md`, `PRODUCT.md`, `DESIGN.md`, and existing tests that assert the name. A leaves files in the step 2 lists alone and reports any name left there.

### Step 2, in parallel, after A is finished

| Builder | Owns |
| --- | --- |
| **B** | `chat-completions.js`, `chat-stream.js`, `openai.js` (usage reporting only) |
| **C** | `main.js`, `providers.js`, `ai.js`, `connections.js`, `vercel.js`, `proxy.js`, `codex.js`, `whisper.js`, `download.js`, `updates.js`, `i18n.js`, `settings.js`, `setup.js`, `headless/cli.js`, `.gitignore`, `SECURITY.md`, `PRODUCT.md`, and their tests |

New model descriptions need `i18n.js` entries in all 3 tables, or reuse an existing `detail` such as "Your voice stays on this computer."

### main.js hooks

One owner at a time: **A in step 1, C in step 2.** C also applies B's hooks, from exact lines B supplies.

| Where | Hook | For |
| --- | --- | --- |
| before 19 and all other requires | load `.env`, install the lock on `globalThis.fetch`, register `session-created` | C |
| 235 | capture and delete `LANGFUSE_*` (inside `takeProviderEnvironment`) | B, C |
| 719, 4260 | make updates inert; remove the Settings rows and `daily:on` path (3884) with it | A |
| 1069-1110 | allow the candidate host during the key check | C |
| 3099 | set allowed hosts from the active provider | C |
| 3103 | `nvidia` in the client map | C |
| 3173 | wrap the callbacks object with the tracer | B |
| 3373 | `nvidia` key page link | C |
| 4085 | flush the tracer with a short limit, never blocking quit | B |

### Step 3

The verifier runs `npm run check` on Node 24 and smoke as the non-root user, repeats the net-log check from 3.4, and confirms no name-based window check was missed.

### Ownership in force (coordinator, replaces steps 1 and 2 above)

**Now, in parallel**

| Builder | Owns |
| --- | --- |
| **A** | `main.js`, `package.json`, `package-lock.json`, `i18n.js`, every HTML page (including `controls/review.html`), `bar.js`, `menu.js`, `settings.js`, `setup.js`, `setup-window.js`, `presence.js`, `login.js`, `trouble.js`, `updates.js`, `linux.js`, `controls/linux.js`, `commands.js`, `realtime.js`, `local-vision.js`, `gemini-wire.js`, `openrouter.js`, `headless/approve.js`, `headless/target.js`, `packaging/`, `scripts/`, `.github/`, `design/`, `README.md`, `PRODUCT.md`, `SECURITY.md`, `DESIGN.md`, and tests that assert the name or updates |
| **B** | new `tracing.js` and its test; `chat-completions.js`, `chat-stream.js`, `openai.js` and their tests |
| **C** | new `env-file.js`, `network-lock.js`, `.env.example` and tests; `.gitignore`; `controls/cost.js`, `controls/guard.js`, `controls/review.js`; `providers.js`, `ai.js`, `connections.js`, `vercel.js`, `proxy.js`, `codex.js`, `whisper.js`, `download.js`, `on-device.js`, `headless/cli.js`, and their tests |

**After A reports done**, C also takes `main.js`, `i18n.js`, `setup.js`, `settings.js`, `setup-window.js`, `package.json`, `PRODUCT.md`, `SECURITY.md`, and applies B's hooks. Anyone who needs a change in someone else's file reports it instead of making it.

## 11. Decisions (coordinator)

1. **Langfuse auth:** Basic `LANGFUSE_PUBLIC_KEY:LANGFUSE_SECRET_KEY`, as the brief asks. `LANGFUSE_PROJECT_ID` is optional; when set, it is sent as `langfuse-project-id`. `LANGFUSE_BASE_URL` (or `LANGFUSE_HOST`) picks the region, default `https://cloud.langfuse.com`.
2. **A lone `GEMINI_API_KEY` starts on provider `google` with `gemini-4-hydrogen`**, not on Gemini Live. Speech is transcribed on the computer and no audio is sent. Live stays selectable. `defaults.google` becomes `gemini-4-hydrogen`. Since 25 December 2026 it is `gemini-3.5-flash-lite`, because Hydrogen allowed 20 free requests a day and took 2.5 to 18 seconds per answer in our measurements.
3. **NVIDIA is a dedicated provider `nvidia`** using `NVIDIA_API_KEY`, streaming, with `reasoning_effort: "low"`. It must have its own `checks` entry.
4. **Network lock is strict by default.** Allowed: the chosen provider's host, Langfuse when tracing is on, and loopback. Narrow exceptions, all documented:
   - a provider being connected is allowed only during its key check;
   - the Hugging Face model download is allowed only while a download the user started is running, following redirects one hop at a time;
   - the built-in browser window is refused unless `BUDDY_ALLOW_BROWSER=true`;
   - Codex may start only when ChatGPT is the chosen provider. It is a separate program, so the lock cannot see inside it.
5. **Free model warnings:** choosing either free option shows that the vendor may record or use screenshots and text to improve its products.
6. **Name:** package `buddy-dive`, confirmed by the owner. The app ID is `app.buddydive.desktop`.
