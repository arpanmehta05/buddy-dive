const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");

// The real question window logic, with a fake window and shortcut.
const ipcMain = new EventEmitter();
let pressed, panel;
class BrowserWindow extends EventEmitter {
  constructor() {
    super();
    panel = this;
    this.webContents = Object.assign(new EventEmitter(), {
      mainFrame: {},
      send() {},
      setWindowOpenHandler() {},
    });
  }
  isDestroyed() {
    return !!this.gone;
  }
  destroy() {
    this.gone = true;
  }
  getBounds() {
    return {};
  }
  setBounds() {}
  showInactive() {}
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  setContentProtection() {}
  loadFile() {
    return Promise.resolve();
  }
}
const file = require.resolve("electron");
require.cache[file] = {
  id: file,
  filename: file,
  loaded: true,
  exports: {
    BrowserWindow,
    ipcMain,
    globalShortcut: {
      register: (_, press) => ((pressed = press), true),
      unregister() {},
    },
    screen: {
      getPrimaryDisplay: () => ({
        workArea: { x: 0, y: 0, width: 1000, height: 800 },
      }),
    },
    nativeImage: {
      createFromDataURL: () => ({ isEmpty: () => true, getSize: () => ({}) }),
    },
  },
};
const { approve } = require("../app/controls/review");

test("the approval shortcut waits as long as a click before it counts", async (t) => {
  let answer;
  const done = approve(
    {
      step: { action: "press", text: "enter" },
      kind: "unknown",
      signal: new AbortController().signal,
    },
    (text) => text,
  ).then((value) => (answer = value));
  t.after(() => panel.emit("closed"));
  const event = {
    sender: panel.webContents,
    senderFrame: panel.webContents.mainFrame,
  };
  ipcMain.emit("opensky:painted", event, 200);
  ipcMain.emit("opensky:read", event);
  // Somebody pressed it in another app just as the question appeared.
  pressed();
  await wait(20);
  assert.equal(answer, undefined);
  await wait(420);
  pressed();
  await done;
  assert.equal(answer, true);
});
