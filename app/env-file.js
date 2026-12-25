// Reads keys and a few settings from a private .env file. Its values are
// returned, never written to process.env, because every program that Buddy
// starts inherits that. Names that aren't in the list are ignored, so a file
// can't change the PATH, a proxy or how Node and Electron run.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { settingNames } = require("./providers");

const largest = 64 * 1024;

function parse(text) {
  const values = Object.create(null);
  // trim() also takes the mark that some Windows editors put first.
  for (const line of text.split(/\r\n?|\n/)) {
    const [, name, raw] =
      /^(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line.trim()) ?? [];
    if (!settingNames.has(name)) continue;
    const quoted = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(raw);
    const value = quoted ? quoted[2] : raw.replace(/(?:^|\s+)#.*$/, "");
    // A line that is still empty, as in the example, sets nothing.
    if (value && !/\p{Cc}/u.test(value)) values[name] = value;
  }
  return values;
}

// The first folder that sets a name wins. Never pass the current folder: a file
// that somebody left there could send your data elsewhere.
function readEnvFiles(folders, { warn = console.warn } = {}) {
  const values = Object.create(null);
  for (const folder of [...folders].reverse()) {
    let text;
    try {
      text = readFileSync(join(folder, ".env"), "utf8");
      if (text.length > largest) throw Error("Too large");
    } catch (error) {
      // The reason can name a private folder, and a line can hold a key.
      if (error.code !== "ENOENT") warn("Could not read the .env file.");
      continue;
    }
    Object.assign(values, parse(text));
  }
  return values;
}
module.exports = { readEnvFiles, parse };
