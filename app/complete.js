const { navigation, spoken } = require("./commands");
const { numberCommand } = require("./controls/numbers");

// Are these words a whole built-in command, so Opensky can act after a short
// pause? This only decides how long to wait. It never runs anything.
// “Click” can go on with “the second tab”, and typed words or a pressed key
// may be only the start. Those wait, and so does anything for the AI.
function complete(text, shortcuts, language) {
  if (["show", "hide"].includes(numberCommand(text, false, language)))
    return true;
  const step = shortcuts.peek(text, language);
  if (["scroll", "open", "copy_region"].includes(step?.action)) return true;
  return (
    step?.action === "press" &&
    (navigation(step) || !/^press\b/.test(spoken(text)))
  );
}
// Whether a click sounds finished, so it can go after 0.9 seconds. “Click the
// second” doesn't. People think longer before the name of a file or an app, so
// everything else keeps the full pause.
const open =
  /^(?:and|or|then|the|a|an|to|of|in|on|at|for|with|from|by|into|my|your|his|her|their|our|is|are|if|but|so|as|first|second|third|fourth|fifth|last|next|new|named|called|saying|um|uh)$/;
function soundsWhole(text) {
  const words = spoken(text).replace(/[,;]/g, " ").trim().split(/\s+/);
  return (
    /^(?:click|tap|select)$/.test(words[0]) &&
    words.length >= 2 &&
    words.length <= 9 &&
    !/[,…-]$/.test(text.trim()) &&
    !open.test(words.at(-1))
  );
}
module.exports = { complete, soundsWhole };
