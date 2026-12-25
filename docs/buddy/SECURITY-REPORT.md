# Buddy security report

Phase 2 of 4. Reviewed: `buddy-setup` at `97dcfa4`. App code is identical to upstream v0.9.13 (`cd7a42f`). Paths without a folder are under `app/`. Read [KNOWLEDGE.md](KNOWLEDGE.md) first; its section 11 decisions are assumed here.

**Status words.** *Reproduced*: I ran the real module with fakes, or a throwaway shell. *Traced*: I read the whole code path but did not run it. *Suspected*: at least one link is not proven. *Latent*: harmless today, becomes real if the planned build is done without the fix.

## 0. Status after the build

The findings below describe the code **before** the build. This table says what happened to them. "Fixed" means that tests with fakes prove it and that an agent which did not write the fix tried to break it. Nothing was tried on a real Windows PC or Mac.

| ID | Status |
| --- | --- |
| H1 | Fixed. The first fix had gaps on Windows (Explorer's address bar) and Mac (Escape, then `a`); both are closed. Your own unusual shell key bindings can still turn an allowed key into Return |
| M1 | Fixed: clicks Buddy can't name ask where names are unavailable. In known apps with names, an unnamed click still relies on the AI's label |
| M2 | Narrowed: typed addresses beyond a plain site name ask. A plain site name or a web search can still carry data |
| M3 | Fixed: the updater is removed |
| M4, M5 | Fixed |
| M6, M7 | Fixed. "Send" can still be approved by voice in a known app |
| L1, L4, L5, L6, L7 | Fixed. L4 could not be tried against Hugging Face |
| L2 | Fixed; checked on a packaged Linux build only |
| L3, L8 | No code change; good to know |
| I1 | Fixed; checked on Linux only |

## 1. The main question

**With Gemini or NVIDIA selected, does my screen, voice, text or key go anywhere other than that provider?**

### Upstream code as it stands now

| Selected | Screen and text | Voice | Key |
| --- | --- | --- | --- |
| **`google`** (Gemini, normal API) | Google only | Stays on this computer; a local speech server turns it into text | Google only |
| **`gemini`** (Gemini Live) | Google only. While listening, about one screen picture a second, even between requests | **Goes to Google**, live | Google only, inside the connection address |
| **NVIDIA through `custom`** | NVIDIA only | Stays on this computer | NVIDIA only. A saved key is tied to that exact address |

**No, the app itself sends them nowhere else.** I found no telemetry, hidden address or fallback to another provider. What does happen besides:

- **A lone `GEMINI_API_KEY` selects Gemini Live**, so your voice goes to Google once you start listening (`providers.js:96-105`).
- **GitHub and Google's download server can see your internet address**, but no content: the daily update check in an installed copy, and Chromium's spelling dictionary (KNOWLEDGE 3.4).
- **A system proxy or security program you installed** can carry the traffic. One that inspects secure connections can read it (`certificates.js:8-24`, `proxy.js`).
- **The assistant works your computer.** A malicious page that fools the model can make it type what is on your screen into a website. That data leaves through your browser, not through Buddy, and no network lock inside Buddy can stop it. See M1 and M2.

### What the planned build must do for the answer to stay "no"

1. Give `nvidia` its own `checks` entry, and refuse unknown ids. Otherwise the NVIDIA key goes to TrustedRouter (M4).
2. Make a lone Gemini key choose `google`, not Live.
3. Install the network lock before anything else in `main.js`, with the rules in section 5.
4. Remove the updater and the spelling download.
5. Treat **Langfuse as a second destination**. With tracing on, the honest answer becomes "also to Langfuse". Tracing must be off without keys, and text capture must be off by default.

The promise to print is: "Buddy sends your screen, voice, text and key only to the provider you chose, and to Langfuse if you turn tracing on." It must not claim that nothing can leave through apps the assistant controls.

## 2. Findings

| Severity | Count |
| --- | --- |
| Critical | 0 |
| High | 1 |
| Medium | 7 |
| Low | 8 |
| Info | 7 |

### High

#### H1. A terminal command can run without a question, by using a key that means Return

- **Where:** `controls/cost.js:157-200`, mainly the final `return null` for any "ordinary" Ctrl chord; enforced through `controls/guard.js:236-245`.
- **Status:** reproduced, in two halves. The real `Guard` and `cost` in `matters` mode, with a fake desktop, gave the results below. Separately, a throwaway `bash` ran the typed command on each of those three bytes.

| Steps from the model, all marked `effect: "none"` | Questions asked |
| --- | --- |
| Linux: Ctrl+Alt+T, type a command, **Enter** | 1 |
| Linux: Ctrl+Alt+T, type a command, **Ctrl+J** | **0** |
| Mac Terminal: type, **Ctrl+M** or **Ctrl+O** | **0** |
| Windows Terminal: type, **Ctrl+M** | **0** |

- **Scenario:** text on a web page fools the model into "opening a help window". It presses Ctrl+Alt+T, which opens a terminal on many Linux desktops, types a download-and-run command, then presses Ctrl+J. The command runs with your permissions and nobody is asked. On a Mac or Windows a terminal must already be open or be clicked open.
- **What stands in the way:** only the model's instruction not to run terminal commands (`realtime.js:11`). The local check, which is meant to hold when the model is fooled, does not.
- **Not covered:** the full chain on a live desktop was not run. `all` mode does ask.
- **Fix, `controls/cost.js` `key()`:** treat a chord containing Ctrl plus `j`, `m` or `o` as Return: `"run"` when a terminal is in front, `"unknown"` when the front app is unknown (always so on Linux). On Windows and Linux, `primary` counts as Ctrl. Also return `"unknown"` for Ctrl+Alt+T. Add tests to `test/approval.test.js` for all three systems and a `Guard` test for the whole sequence. Update rule ASK-6 or ASK-8 in `PRODUCT.md`.

### Medium

#### M1. A click on something Buddy can't read is not questioned if the model calls it harmless

- **Where:** `controls/cost.js:208`. Control names are never available on GNOME Wayland or Hyprland, nor on X11 with display scaling (`main.js:565-577`), nor on X11 without `python3-dbus` and `python3-xlib`.
- **Status:** reproduced for the rule; traced for the platforms.
- **Scenario:** on GNOME Wayland the local list of words such as "Pay" or "Delete" is never consulted, because there is no name to compare. A fooled model marks "Place order" as `none` and the click goes through.
- **Upstream says so** in part (`SECURITY.md:150`), but does not say it applies to *every* click on those desktops.
- **Fix:** in `controls/cost.js`, accept a flag that names are unavailable, and return `"unknown"` for any unnamed click when it is set. Pass it from `controls/guard.js:808` using `this.bounds() === null`. This adds many questions on Wayland. If the owner finds that too much, the alternative is a clear notice there. Choose the safe one by default.

#### M2. Text on your screen can be sent to a website without a question

- **Where:** `controls/cost.js:151-156` (Return with `effect: "none"` in a browser is free on Mac and Windows) and `:211` (typing is free).
- **Status:** reproduced: Cmd/Ctrl+L, type an address containing data, Enter gave 0 questions with Chrome in front. On Linux that Enter does ask, but M1 clicks do not.
- **Scenario:** a page says "to continue, open this address with the code shown in your email". A fooled model builds the address from text visible elsewhere on the screen.
- **Upstream states** that typing and other shortcuts are not questioned. This is a design choice, not a slip.
- **Fix:** in `controls/guard.js`, remember that text was typed since the last question, and make Return in a browser ask when that text looks like a web address with a query (`?`, `#` or a long path). Normal searches stay free. This narrows the hole and does not close it. **The user must know:** use "Every click and keystroke" near anything private.

#### M3. The updater would replace Buddy with upstream Opensky

- **Where:** `updates.js:5-7`, `:43`, `:354`; `package.json:53-56`; schedule at `main.js:4260`; consent at `main.js:3884-3889`, where showing the message is enough to save "on".
- **Status:** reproduced for the choice (`findUpdate` offers upstream 0.9.14 to a 0.9.13 or 0.1.0 copy); traced for the install.
- **Scenario:** a packaged Linux AppImage downloads upstream's AppImage and installs it on quit. Every fix in this fork disappears. The Linux file is checked only against a checksum from the same release page. On a Mac the signature mismatch should stop it **[not tested]**.
- **Fix:** as already planned for A: never construct or schedule `Updates`, remove the `publish` block, the "Check for updates" menu entry and Settings row, and the `daily:on` path. Removing the `electron-updater` dependency is best.

#### M4. A provider without its own key check sends its key to TrustedRouter (latent)

- **Where:** `connections.js:62-68`.
- **Status:** reproduced with a fake request: `checkKey("nvidia", …)` posted the key to `api.trustedrouter.com`. Not reachable today, because no such provider exists.
- **Fix:** in `connections.js`, add `nvidia` and an explicit `trustedrouter` entry, and throw for any other id. If NVIDIA's model list accepts anyone, it cannot prove a key; use a one-token chat request to NVIDIA instead **[unverified which]**. In `providers.js` `saveConfig`, refuse a key starting `nvapi-` for every other provider **[prefix unverified]**. Test that every id in `slots` other than `custom` goes to its own host.

#### M5. Langfuse and other secrets reach every program Buddy starts (latent)

- **Where:** the filter `providers.js:67-70` matches only `*_API_KEY`. Full environment is passed on at `linux.js:128`, `whisper.js:94`, `codex.js:110-112` and `main.js:2255-2263`.
- **Status:** reproduced: `LANGFUSE_SECRET_KEY` and `LANGFUSE_PUBLIC_KEY` stay in the environment after filtering.
- **Scenario:** "open Slack" starts Slack with your Langfuse secret in its environment. Codex gets it too.
- **Fix:** in `takeProviderEnvironment`, capture and delete everything starting `LANGFUSE_`. Better, the `.env` loader in `env-file.js` should return values without writing secrets to `process.env` at all.

#### M6. A sound can approve "send", "move", "record" and "allow access"

- **Where:** `controls/cost.js:221-226`, `controls/answer.js:17-22`.
- **Status:** reproduced for the rule. That real speakers get through echo cancellation (`bar.js:369`) is suspected.
- **Scenario:** voice is on. A page gets the model to click "Authorize", the question appears, and the page's own audio says "Allow". Granting an app access to an account is as serious as paying.
- **Upstream states** this risk (`SECURITY.md:154`), but leaves "agree" open to voice.
- **Fix:** add `"agree"` to the list in `needsHand`. Update `test/approval.test.js` ("need a hand") and ASK-6. Whether "send" also needs a hand is the owner's choice.

#### M7. On Linux, a typed space can press the focused button

- **Where:** `controls/cost.js:211` only looks for line breaks. `linux.js` sends text as real key presses through `xdotool type`.
- **Status:** rule reproduced: Tab then *press* Space asks, Tab then *type* `" "` does not. That the app then activates the button is **suspected**; I sent no real input.
- **Scenario:** the model presses Tab until "Pay" has the focus, then types a space.
- **Fix, `controls/cost.js`:** return `"unknown"` for typed text that contains a tab or is only spaces. In `controls/guard.js`, also ask for typing that contains a space if the last input was Tab and no click has chosen a box since. Limit the second rule to Linux.

### Low

| ID | Finding | Where | Status | Fix |
| --- | --- | --- | --- | --- |
| L1 | Button words missing. "Accept", "I accept", "Run", "Run anyway", "Confirm" and "Turn off" don't ask. A name starting with "Shared" is treated as harmless, so "Shared – delete all" passes. `SECURITY.md:140` says accepting terms and running commands ask | `controls/cost.js:99-111`, `:128-129` | reproduced | Add the words; anchor `shared` as `shared(?: with me)?$` |
| L2 | No Electron fuses are set. Another program under your account can start a packaged Buddy as plain Node and may borrow its Mac permissions for screen and input | no `electronFuses` in `package.json` | traced; effect suspected | Set `runAsNode`, `enableNodeOptionsEnvironmentVariable` and `enableNodeCliInspectArguments` to false in `package.json`, then run the packaged checks |
| L3 | The Linux speech server is a fixed port, 8178, with no proof of identity. Any program that takes the port first hears your microphone and decides what you "said" | `local-services.js:6`, `:127-140` | traced | Keep; tell the user. Fine on a single-user computer. Packaged Mac and Windows servers use a random port and secret path |
| L4 | Model download follows redirects to any HTTPS host. Contents are safe, since size and SHA-256 are pinned; only your address is exposed | `download.js:76-83` | traced | One hop at a time in `network-lock.js`, as decided |
| L5 | The approval shortcut Ctrl/Cmd+Shift+Enter works at once. The 400 ms guard covers clicks only. Someone pressing it in another app as the question opens would approve it | `controls/review.js:363-367` against `:336` | traced | Apply the same `settle` check in the shortcut callback |
| L6 | Buddy's own windows have no permission handler, so Electron's permissive default applies. Only bundled pages load there, so there is no known way to use it | none in `main.js`; contrast `browser/index.js:47-50` | traced | In `main.js`, allow only microphone and screen capture, and only for the bar |
| L7 | Own-window matching by name, see below | `linux.js:162`, `controls/linux.js:47,97` | traced | Match both names |
| L8 | A reply can contain a clickable link written by the model. A fooled model could put screen text in it. It opens only if you click | `bar.js:177-191`, `main.js:973` | traced | Show the full address, as now; no change needed |

**L7, correcting KNOWLEDGE 0.7.** Renaming alone does not let Buddy act on its own approval window. On X11 the helper first compares process ids (`controls/linux.js:47`, `os.getppid()`), Hyprland does the same (`linux.js`, `target()`), and no action can start while a question is open (`main.js`, `runBatch`, `reviewing()`). The name is a second layer. It still matters for a copy of Opensky running beside Buddy, and the Hyprland rule at `linux.js:162` stops the bar from taking the keyboard, so requests would pause after a rename without it. Match `opensky` and an exact `buddy`.

### Info

| ID | Note |
| --- | --- |
| I1 | The spelling dictionary request goes to Google's download server. Fix as in KNOWLEDGE 3.4. |
| I2 | System certificates and the system proxy are trusted, like in a browser. Useful at work, but whoever runs an inspecting proxy can read screenshots and keys. |
| I3 | Codex, used only for ChatGPT, is a separate program. No lock in Buddy covers it. |
| I4 | A page can change what a button does without changing how it looks. Buddy compares pictures and controls again after approval, but a tiny gap remains. Upstream says so. |
| I5 | `stop`, `hide` and `audio` messages don't check which window sent them (`main.js:3398-3416`). Only Buddy's own bundled windows can send them, and none can approve or start an action. |
| I6 | Google's free tier and NVIDIA's trial may record and use what you send. This is the provider you chose, but it matters as much as any finding here. |
| I7 | Fork workflows: all jobs are read-only except `staged` in `verify-downloads.yml:84-89`, which can write but only starts by hand. They use no repository secrets. After the rename, the download checks will fail on names; delete them or leave them unused. |

## 3. What a hostile page can get done without a question

Default `matters` mode, assuming the page has already fooled the model:

| Action | Mac, Windows | Linux X11 | Linux Wayland |
| --- | --- | --- | --- |
| Open listed apps, switch tabs, scroll, copy | yes | yes | yes |
| Type anything that has no line break | yes | yes | yes |
| Open a web address with your data in it | **yes** (M2) | Enter asks | Enter asks |
| Click a button named "Pay", "Delete" or "Send" | asks | asks | **yes** if called harmless (M1) |
| Click a misleading or unreadable button | yes | yes | yes |
| Run a command in a terminal | **yes** (H1) | **yes** (H1) | **yes** where the keys reach it (H1) |
| Record the screen | asks | asks | asks |
| Approve its own question | no | no | no, except by sound (M6) |

`never` mode removes all of these questions except numbered choices and sensitive workflow steps. Switching provider ends it (`providers.js:208`).

## 4. Checked and fine

- **No telemetry or analytics.** A search for common services and crash reporting found nothing. The app writes two fixed warnings and logs no content.
- **No hidden addresses or code.** Every long encoded string is a checksum, except one 64×32 test picture (`connections.js:127`). No invisible or direction-changing characters in app code apart from emoji and Persian joiners. PNG and JPEG files have no data after their end. The only other binaries are two raw sound samples in `test/fixtures`; videos were not inspected and are not packaged.
- **No remote code.** No `eval`, `new Function`, `vm` or computed `require`. The browser window runs one fixed bundled function (`browser/index.js`).
- **Downloaded programs are pinned.** Codex by size and SHA-512 (`connector.js:13-43`), with archive names never used as paths. The model by SHA-256.
- **Keys.** Provider requests refuse redirects (`chat-completions.js:198`, `connections.js:86`, `:144`), so a key can't follow one. Raw network errors are never shown (`chat-completions.js:32-63`, `gemini.js`, `realtime.js`). Keys are not put in program arguments. Saving without a real key store is refused (`providers.js:253-262`).
- **Windows.** Sandbox and context isolation on for every window, navigation and pop-ups blocked (`main.js:4072-4081`, `setup-window.js:110-116`, `controls/review.js:318`, `:409-410`), and a content policy on each page. Model replies are built as text, not HTML.
- **Channels.** Fixed lists in each preload; handlers that change anything check the sender (`main.js:942-956`, `setup-window.js:77-85`).
- **Approval window.** Checks sender and trusted click, waits 400 ms, times out to "no", needs long text scrolled to the end, and shows hidden characters. The model's own explanation never appears.
- **After approval.** App, window, control and picture are checked again (`controls/guard.js:845-930`). Click and typing are not retried automatically.
- **No command injection found.** Every app start uses a fixed list and separate arguments. The two scripted cases, Hyprland and one Mac command, use fixed text plus a checked window id (`linux.js`, `hotkey.js:60-65`). Typed text goes through standard input, not a command line.
- **Local servers.** Bound to `127.0.0.1` with a random port and secret path (`whisper.js:88-93`), which also defeats DNS rebinding. Llama runs with `--offline`.
- **Terminal version (CLI).** Approves with a random code read from the terminal, asks for every click and most keys, so H1 does not apply.
- **Dependencies.** `check-lockfile.js` and `check-dependencies.js` pass; `npm audit` reports 0 vulnerabilities. No project install hooks; every package comes from the npm registry with SHA-512.
- **Build downloads.** Whisper and Llama sources are pinned by commit, the speech model by SHA-256 (`scripts/whisper.js`, `scripts/llama.js`). Workflow actions are pinned by full commit id.

## 5. Must fix, for builder C, in order

1. **H1** `controls/cost.js`: Ctrl+J, Ctrl+M, Ctrl+O and Ctrl+Alt+T. Failing test first.
2. **M4** `connections.js`, `providers.js`: own `nvidia` check, throw on unknown ids.
3. **Network lock**, `network-lock.js` and the first lines of `main.js`. Beyond KNOWLEDGE section 4:
   - Compare the parsed `hostname` exactly, never by substring or ending. Require HTTPS, except for loopback. Refuse addresses containing a user name.
   - Accept a string, a `URL` and a `Request` as input.
   - Loopback means `127.0.0.1`, `[::1]` and `localhost` only.
   - Force `redirect: "error"` except for the model download.
   - Fail closed: no provider chosen means no outside host.
   - Close the key-check exception in a `finally`, also after errors and time-outs.
   - Log host and time only.
4. **M5** and `.env`, `providers.js` and `env-file.js`:
   - Read only known names. Never accept `PATH`, `NODE_OPTIONS`, `ELECTRON_*`, `LD_*` or proxy and certificate settings from the file.
   - Read it from the settings folder or, when running from source, the project folder. **Never from the current folder:** a file planted there could point `LANGFUSE_BASE_URL` at a stranger.
   - Real environment variables win. Never print a value or the raw line in an error.
5. **Langfuse**, `tracing.js` and `main.js`: HTTPS or loopback only, no redirects, off without both keys, no text by default. Never send raw error messages, window titles or addresses.
6. **M3** with builder A: confirm no updater code can run, then check with a network log.
7. **M1** `controls/cost.js`, `controls/guard.js`: ask for unnamed clicks where names are unavailable.
8. **M6** `controls/cost.js`: `agree` needs a hand.
9. **M7** `controls/cost.js`, `controls/guard.js`: typed tab and space on Linux.
10. **M2** `controls/guard.js`: ask before opening a typed address that carries data.
11. **Cheap and worth doing:** L1, L5, L6, L7, I1.
12. **If time allows:** L2, tested in a packaged build only.

H1, M1, M2, M6 and M7 share files that KNOWLEDGE section 10 gives to nobody. **C should own `controls/cost.js`, `controls/guard.js`, `controls/review.js`, `test/approval.test.js` and `test/control-guard.test.js`.** Every changed question must match `PRODUCT.md` ASK rules and `SECURITY.md`.

## 6. What the user must simply know

- **Free means recorded.** Google's free tier and NVIDIA's trial may keep and use your screenshots and text. NVIDIA asks you not to send personal data. Buddy sends screenshots, so close private windows first.
- **Gemini Live hears you.** The normal Gemini choice does not.
- **A web page can try to trick the assistant.** The questions catch the serious cases, not all of them. Use **Every click and keystroke** near banking, email or work accounts, and never use **Never** on the open web.
- **Turn voice off** when playing sound you don't trust.
- **Linux on Wayland is weaker:** Buddy can't read button names there.
- **ChatGPT** uses a separate program that the lock can't cover.
- **Tracing** sends data to Langfuse, a second company, only if you add its keys.
- **You will get no automatic updates.** Security fixes from upstream, and new Electron versions, must be brought in by hand.

## 7. Not checked

- Nothing was tested on Windows or a Mac, on a live desktop with real input, or with a live key.
- `npm audit signatures`: the signing service is blocked here. The package checksums did match on install.
- Whether a model is actually fooled by a given page. The findings assume that it can be.
- Code inside dependencies, Electron, Codex, Whisper and Llama, and the tools electron-builder downloads for itself.
- Video files, and whether the two test sound samples contain only speech.
- GitHub settings of the fork, such as branch protection and who may start workflows.
- Long-running Chromium background traffic beyond KNOWLEDGE 3.4.
