const fs = require("node:fs");
const { Resvg } = require("@resvg/resvg-js");
for (const [source, target, width] of [
  ["assets/icon.svg", "assets/tray.png", 36],
  ["assets/icon.svg", "assets/icon.png", 1024],
]) {
  const svg = new Resvg(fs.readFileSync(source), {
    fitTo: { mode: "width", value: width },
    font: { defaultFontFamily: "Arial" },
  });
  fs.writeFileSync(target, svg.render().asPng());
}
// The taskbar menu on Windows only takes an .ico. This is one 256 px picture
// behind the 22 bytes that say so. A size of 0 means 256.
const picture = new Resvg(fs.readFileSync("assets/icon.svg"), {
  fitTo: { mode: "width", value: 256 },
})
  .render()
  .asPng();
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(picture.length, 14);
header.writeUInt32LE(22, 18);
fs.writeFileSync("assets/icon.ico", Buffer.concat([header, picture]));
