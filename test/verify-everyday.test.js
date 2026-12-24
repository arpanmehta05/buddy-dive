// Counts the questions in ordinary requests, through the real guard with a fake
// desktop, so that a stricter rule shows what it costs. `max` is what was
// measured or what is reasonable, whichever is lower.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Guard } = require("../app/controls/guard");
const { validate } = require("../app/commands");

const p = (text) => ({ action: "press", text, effect: "none" });
const t = (text) => ({ action: "type", text, effect: "none" });
const c = (name, effect = "none") => ({ action: "click", name, effect });
const open = (text) => ({ action: "open", text, effect: "none" });
const scroll = { action: "scroll", dy: 5 };
const ids = {
  darwin: {
    browser: "com.google.Chrome",
    notes: "com.apple.Notes",
    mail: "com.apple.mail",
    files: "com.apple.finder",
    word: "com.microsoft.Word",
    sheet: "com.microsoft.Excel",
    chat: "com.tinyspeck.slackmacgap",
    music: "com.spotify.client",
    calendar: "com.apple.iCal",
    code: "com.microsoft.VSCode",
    other: "com.example.todo",
  },
  win32: {
    browser: "chrome.exe",
    notes: "Notepad.exe",
    mail: "OUTLOOK.EXE",
    files: "explorer.exe",
    word: "WINWORD.EXE",
    sheet: "EXCEL.EXE",
    chat: "slack.exe",
    music: "Spotify.exe",
    calendar: "olk.exe",
    code: "Code.exe",
    other: "todo.exe",
  },
};
// name, app, steps
const everyday = [
  [
    "write a note",
    "notes",
    [open("notes"), p("primary+n"), t("Buy milk and eggs")],
  ],
  ["a note of three lines", "notes", [p("primary+n"), t("Milk\nEggs\nBread")]],
  [
    "a list, key by key",
    "notes",
    [t("Milk"), p("enter"), t("Eggs"), p("enter"), t("Bread")],
  ],
  [
    "search the web",
    "browser",
    [p("primary+l"), t("weather in Tokyo"), p("enter")],
  ],
  ["open a site", "browser", [p("primary+l"), t("wikipedia.org"), p("enter")]],
  [
    "open a page",
    "browser",
    [p("primary+l"), t("en.wikipedia.org/wiki/Cat"), p("enter")],
  ],
  ["search on a page", "browser", [c("Search"), t("blue shoes"), p("enter")]],
  ["new tab", "browser", [p("primary+t")]],
  ["close and reopen a tab", "browser", [p("primary+w"), p("primary+shift+t")]],
  ["next tab", "browser", [p("ctrl+tab")]],
  ["scroll and read", "browser", [scroll, scroll, p("pagedown"), scroll]],
  ["follow a link", "browser", [c("Read more"), scroll]],
  [
    "copy and paste",
    "notes",
    [p("primary+a"), p("primary+c"), p("end"), p("primary+v")],
  ],
  ["undo", "notes", [p("primary+z"), p("primary+shift+z")]],
  ["save", "word", [p("primary+s")]],
  ["bold a heading", "word", [p("home"), p("shift+end"), p("primary+b")]],
  [
    "draft a reply",
    "mail",
    [c("Reply"), t("Hi Ann,\n\nThanks, see you at 6.\n\nBo")],
  ],
  [
    "fill in a form",
    "browser",
    [
      c("First name"),
      t("Ann"),
      p("tab"),
      t("Lee"),
      p("tab"),
      t("ann@example.com"),
      p("tab"),
      t("12 High Street"),
    ],
  ],
  ["tick a box", "browser", [c("Remember me")]],
  ["find in a page", "browser", [p("primary+f"), t("price"), p("enter")]],
  ["rename a file", "files", "rename"],
  ["new folder", "files", [p("primary+shift+n"), t("Holiday"), p("enter")]],
  ["open a folder", "files", [open("downloads"), scroll]],
  ["fill two cells", "sheet", [t("12"), p("tab"), t("15"), p("enter")]],
  ["play a song", "music", [c("Search"), t("Miles Davis"), p("enter")]],
  [
    "add an event",
    "calendar",
    [c("New event"), t("Dentist"), p("tab"), t("3 pm"), p("enter")],
  ],
  ["edit code", "code", [t("const a = 1;"), p("primary+s")]],
  ["zoom in", "browser", [p("primary+="), p("primary+=")]],
  ["full screen", "browser", [p("escape")]],
  ["add to an unknown app", "other", [t("Buy milk"), p("enter")]],
];
async function count(steps, platform, id, linuxNames = true) {
  const asked = [];
  const control = {
    id: "1",
    role: "button",
    x: 40,
    y: 40,
    width: 20,
    height: 20,
  };
  const guard = new Guard({
    platform,
    bounds: () => (linuxNames ? { x: 0, y: 0, width: 100, height: 100 } : null),
    access: {
      close() {},
      run: async (method) =>
        method === "snapshot"
          ? { window: "w", controls: [{ ...control }] }
          : true,
    },
    read: async () => "frame",
    patchMatches: () => true,
    approve: async (proposal) => (asked.push(proposal), true),
    delay: async () => {},
    reviewMode: () => "matters",
    front: () => (id ? { id, name: id } : null),
  });
  for (const step of steps) {
    const { name, ...rest } = step;
    control.name = name;
    const recent = guard.recent;
    await guard.observe("frame");
    guard.recent = recent;
    const [ready] = validate([name ? { ...rest, x: 500, y: 500 } : rest]);
    await guard.before(ready, async () => {});
    await guard.after(ready).catch(() => {});
    guard.unverified = false;
    guard.retry = null;
    guard.stalled = [];
    guard.blocked = false;
  }
  return asked.map(({ kind, step }) => kind + ":" + (step.text ?? step.action));
}
const rename = {
  darwin: [c("photo.jpg"), p("enter"), t("Beach"), p("enter")],
  win32: [c("photo.jpg"), p("enter"), t("Beach"), p("enter")],
  linux: [c("photo.jpg"), p("enter"), t("Beach"), p("enter")],
};
module.exports = { everyday, count, ids, rename };

const total = async (platform, names) => {
  const list = [];
  for (const [title, app, steps] of everyday) {
    const asked = await count(
      steps === "rename" ? rename[platform] : steps,
      platform,
      ids[platform]?.[app],
      names,
    );
    if (process.env.SHOW) console.log(platform, names ?? "", title, asked);
    list.push([title, asked.length]);
  }
  return list;
};
const names = (list) => list.filter(([, n]) => n).map(([title]) => title);
test("on a Mac and Windows, everyday requests ask rarely", async () => {
  for (const platform of ["darwin", "win32"]) {
    const list = await total(platform);
    assert(names(list).length <= 6, platform + ": " + names(list));
    assert(
      list.every(([, n]) => n <= 1),
      platform,
    );
  }
});
test("on Linux, only Return and unread buttons add questions", async () => {
  const list = await total("linux", true);
  for (const quiet of [
    "write a note",
    "new tab",
    "scroll and read",
    "undo",
    "save",
    "zoom in",
  ])
    assert(!names(list).includes(quiet), quiet);
  await total("linux", false);
});
