# How Buddy works

Buddy is your own assistant for your laptop. You type or say what you want. Buddy looks at your screen, asks an AI what to do, and then clicks, types or explains. It asks you before anything risky.

Buddy is based on [Opensky](https://github.com/saadkamal/opensky) by Saad Kamal and contributors (MIT license).

**Not tested yet:** nobody has run Buddy on a real Windows PC or Mac, or with a real key. It was tested on Linux with a pretend screen and pretend AI servers. Try your first requests on something harmless, such as an empty note.

## What happens when you ask something

1. You press the shortcut, usually **Ctrl+Space**, and type or speak.
2. If you speak, a program on your laptop turns your voice into text. With Google and NVIDIA, your voice does not leave the laptop. Live voice services are different, see below.
3. Simple commands such as "scroll down" run right away. No AI is used.
4. For anything else, Buddy sends your text and a picture of your screen to the AI you chose.
5. The AI answers, or suggests steps such as "click here".
6. Buddy checks each step on your laptop. If a step could pay, send, delete, run a command or share something, it asks you first.
7. Buddy does the steps. Press **Esc** or **Stop** to stop it at any time.

## Which free AI should I choose?

| | Google Gemini | NVIDIA |
| --- | --- | --- |
| Model | `gemini-3.5-flash-lite` | `nvidia/nemotron-3.5-super-vl-120b-a12b` |
| Get a key | <https://aistudio.google.com/apikey> | <https://build.nvidia.com> |
| Cost | Reported to have a free plan with limits. Google's own page could not be opened during the build, so check it | NVIDIA's page lists a free trial, up to 40 requests a minute |
| What they do with your data | On the free plan, Google may use it to improve its products | NVIDIA records it, and asks you not to send personal information |

**"Free" means they may keep pictures of your screen.** Close private windows first. For private work, use the offline choice at the end of this page.

**The first time, Buddy shows a warning** that the free service may record your screen and text. Nothing is sent until you press **Continue**.

**Live voice sends your voice out.** Gemini Live (`gemini`) sends your voice and screen to Google all the time while it listens. Buddy never picks it by itself. OpenAI and OpenRouter have live voice too, and Buddy **does** start OpenAI's live voice if `OPENAI_API_KEY` is your only key. ChatGPT gets voice clips if you turn off **Turn speech into text on this computer**.

## Set up on Windows

1. Install [Git](https://git-scm.com/download/win) and [Node.js 24](https://nodejs.org).
2. Open **Command Prompt** (press the Windows key and type `cmd`). Use this, not PowerShell, because PowerShell can block `npm`.
3. Run these lines one at a time:

   ```bat
   git clone https://github.com/arpanmehta05/buddy-dive-.git
   cd buddy-dive-
   npm ci --ignore-scripts
   node node_modules/electron/install.js
   copy .env.example .env
   notepad .env
   ```

4. In Notepad, put your key after `GEMINI_API_KEY=` or `NVIDIA_API_KEY=`. If you add both keys, also write `BUDDY_PROVIDER=google` or `BUDDY_PROVIDER=nvidia`. Save and close.
5. Add offline voice (next section), or skip it and type.
6. Start Buddy:

   ```bat
   npm start
   ```

### Offline voice on Windows

You do this once. It builds the speech program and downloads a 60 MB speech model.

1. Run this in the terminal. It installs Microsoft's free build tools, with everything Buddy needs. It is a download of several GB, so it takes a while. Say **Yes** when Windows asks for permission.

   ```bat
   winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```

2. In the project folder, run:

   ```bat
   npm run whisper
   ```

   Wait for "Speech recognition built". This takes a few minutes.

3. Close Buddy and start it again with `npm start`.

## Set up on a Mac

You need macOS 13 or newer.

1. Install [Node.js 24](https://nodejs.org).
2. Open **Terminal** and run this. It installs Git and the build tools:

   ```sh
   xcode-select --install
   ```

3. Run these lines one at a time:

   ```sh
   git clone https://github.com/arpanmehta05/buddy-dive-.git
   cd buddy-dive-
   npm ci --ignore-scripts
   node node_modules/electron/install.js
   cp .env.example .env
   open -e .env
   ```

4. Put your key after `GEMINI_API_KEY=` or `NVIDIA_API_KEY=`. If you add both keys, also write `BUDDY_PROVIDER=google` or `BUDDY_PROVIDER=nvidia`. Save and close.
5. Add offline voice (next section), or skip it and type.
6. Start Buddy:

   ```sh
   npm start
   ```

7. macOS asks to allow **Microphone**, **Screen Recording** and **Accessibility**. When you start Buddy this way, the name in the list can be **Electron** or **Terminal** instead of Buddy. Turn it on, then quit Buddy and start it again.

### Offline voice on a Mac

You do this once. Install [CMake](https://cmake.org/download/), or run `brew install cmake` if you use Homebrew. Then run:

```sh
npm run whisper
npm start
```

If the terminal says that CMake is missing, it is not on your PATH. The Homebrew version avoids this.

### Check that voice stays on your laptop

Open **Settings → Voice** in Buddy. It shows who hears you. With Google or NVIDIA it says that speech is turned into text on your computer. With ChatGPT, keep **Turn speech into text on this computer** on.

## Work fully offline

Then Buddy sends nothing out, not even pictures of your screen. (Leave the Langfuse keys empty.) The small offline AI makes more mistakes than Google or NVIDIA.

1. Install the tools from the offline voice section.
2. Run `npm run servers`. This builds the voice program and the AI program.
3. Run `npm start` and choose **Keep it on this Mac** or **this PC** in setup, or later under **Settings → Your AI → Switch**.
4. Buddy downloads the AI once (1.9 GB). After that you can turn off the internet.

## How Buddy protects you

- **Questions first.** Buddy asks before risky steps. This is on by default. For banking, email or work, choose **Every click and keystroke** in Settings. Do not choose **Never** when you use the web.
- **More questions than Opensky.** Buddy also asks before it presses Return after typing in many apps, for example when it renames a file, and before it opens a typed link. On Linux it asks much more often.
- **Network lock.** Buddy itself can contact only the AI you chose, Langfuse if you turned it on, and your own laptop. There are short exceptions that you start yourself: checking a key, signing in to ChatGPT, and downloading the offline AI or the ChatGPT helper. ChatGPT uses a separate program called Codex, and the lock cannot see what that program sends. Buddy's own browser window is off unless you turn it on.
- **A list you can read.** `hosts.log` shows the time and name of each server Buddy contacted or refused. It never has your text or keys.
- **No updates from Opensky.** Opensky cannot replace Buddy. This also means security fixes do not arrive by themselves. You bring them in.

**What the lock cannot do.** Buddy controls your real browser and apps. A bad web page could try to trick the AI into typing something from your screen into a website. The questions stop many of these tricks, not all of them. Watch Buddy while it works.

## See how requests went, with Langfuse (optional)

Langfuse is another company. It is off until you add both keys to `.env`:

```sh
LANGFUSE_PUBLIC_KEY=
LANGFUSE_SECRET_KEY=
```

The default server is in Europe. For the United States, set `LANGFUSE_BASE_URL=https://us.cloud.langfuse.com`.

Buddy then sends the model name, the time taken, whether it worked, which kinds of action ran and the token count if it is known. It never sends pictures, sound, typed text or keys. It sends your request and the answer only if you write `LANGFUSE_CAPTURE_TEXT=true`.

If Langfuse is down, Buddy works as usual.

**To check that it works,** look at the terminal where you ran `npm start`. It says "Langfuse is on" when Buddy starts, and "Langfuse received your request" after your first request to the AI. If not, it says why. Simple commands such as "scroll down" never go to the AI, so they are not in Langfuse.

## Where your files are

| | Folder |
| --- | --- |
| Windows | `%APPDATA%\Buddy` |
| Mac | `~/Library/Application Support/Buddy` |
| Linux | `~/.config/Buddy` |

It holds your settings and `hosts.log`. Opensky uses a different folder, so both apps can be installed.

Buddy reads `.env` from this folder or from the project folder. Never share that file. Restart Buddy after you change it. An AI you choose in Settings is used before `BUDDY_PROVIDER`.

## If something goes wrong

| Problem | Try this |
| --- | --- |
| "Request failed. Check your network and API key." | Check the key and your internet. Then look in `hosts.log`: a line that ends with `blocked` means the network lock refused that server |
| The shortcut does nothing | Another app may use Ctrl+Space. Open Buddy from the menu bar (Mac) or the tray (Windows) and change the shortcut in Settings |
| Buddy cannot see or click on a Mac | Check step 7 of the Mac setup |
| "Voice isn't set up yet" | Follow the offline voice section for your computer. If you did, run `npm run whisper` again and read the last lines |
| Too many requests | You reached the free limit. Wait, or use the other AI |

## Get the newest version

In the `buddy-dive-` folder, run:

```sh
git pull
npm ci --ignore-scripts
node node_modules/electron/install.js
```

## Read more

- [What was checked for security](SECURITY-REPORT.md)
- [How the code fits together](KNOWLEDGE.md)
