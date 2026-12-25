// Small drawings for “Things you can say” in setup. These are fixed pictures
// that ship with Opensky. Nothing from the screen or an AI ends up here.
const box = (x, y, w, h, f = "#12201a") =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${f}"/>`,
  paper = (f) => `<rect width="118" height="72" fill="${f}"/>`;
const examples = [
  [
    "“Turn on dark mode”",
    "Changes a setting without the hunt.",
    paper("#bfe3ca") +
      '<path d="M59 0h59v72H59z" fill="#04110a"/>' +
      box(22, 16, 37, 40) +
      '<path d="M59 16h33a4 4 0 0 1 4 4v32a4 4 0 0 1-4 4H59z" fill="#1b2a21"/>' +
      box(30, 25, 22, 4, "#7fb492") +
      box(30, 34, 16, 4, "#4c7a5d") +
      box(66, 25, 22, 4, "#5b7d68") +
      box(66, 34, 16, 4, "#40584a"),
  ],
  [
    "“Where do I turn on captions?”",
    "Points to it on your screen.",
    paper("#0b2a18") +
      box(14, 12, 90, 48) +
      box(22, 22, 40, 4, "#7fb492") +
      box(22, 33, 52, 4, "#4c7a5d") +
      box(22, 44, 34, 4, "#4c7a5d") +
      '<rect x="80" y="28" width="16" height="10" rx="5" fill="#6c9a7d"/><rect x="74" y="22" width="28" height="22" rx="9" fill="none" stroke="#3fce74" stroke-width="3"/>',
  ],
  [
    "“Where did I go over budget?”",
    "Reads the sheet in front of you and explains it.",
    paper("#0b2a18") +
      [18, 20, 17, 22, 24, 46]
        .map(
          (h, i) =>
            `<rect x="${17 + i * 15}" y="${60 - h}" width="10" height="${h}" rx="3" fill="${i > 4 ? "#3fce74" : "#2c6b45"}"/>`,
        )
        .join(""),
  ],
  [
    "“Put my screenshots in a folder”",
    "Tidies up, and checks before it moves anything.",
    paper("#1b6b3a") +
      [
        [16, 10],
        [24, 17],
        [32, 24],
      ]
        .map(
          ([x, y]) =>
            `<rect x="${x}" y="${y}" width="36" height="26" rx="3" fill="#8fd3a6" stroke="#fff" stroke-width="2"/>`,
        )
        .join("") +
      '<path d="M72 26a4 4 0 0 1 4-4h9l4 5h13a4 4 0 0 1 4 4v19a4 4 0 0 1-4 4H76a4 4 0 0 1-4-4z" fill="#cdeed8"/>',
  ],
  [
    "“Fill in this form from the PDF”",
    "Copies details from one window to another.",
    paper("#0b2a18") +
      box(12, 12, 38, 48) +
      box(18, 20, 20, 4, "#3fce74") +
      box(18, 30, 26, 4, "#4c7a5d") +
      box(18, 40, 18, 4, "#4c7a5d") +
      box(62, 12, 44, 48) +
      [20, 33, 46]
        .map(
          (y, i) =>
            `<rect x="68" y="${y}" width="32" height="8" rx="3" fill="${i < 2 ? "#1d4d31" : "none"}" stroke="#4fa873" stroke-width="1.5"/>`,
        )
        .join(""),
  ],
  [
    "“What does this error mean?”",
    "Tells you in plain words, and what to do next.",
    paper("#0b2a18") +
      box(24, 14, 70, 44) +
      '<circle cx="38" cy="29" r="6" fill="#f0564f"/>' +
      box(50, 25, 34, 4, "#7fb492") +
      box(50, 34, 24, 4, "#4c7a5d") +
      box(64, 44, 22, 8, "#3fce74"),
  ],
];
if (typeof module !== "undefined") module.exports = { examples };
