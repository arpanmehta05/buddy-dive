const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setOption } = require("../app/options");

const root = path.join(__dirname, "..");
const manifest = require("../package.json");
const lock = require("../package-lock.json");

// Buddy is a fork. An updater would replace it with the upstream app.
test("no update code or release address is left in the app", () => {
  const files = ["app", "bin"].flatMap((dir) =>
    fs
      .readdirSync(path.join(root, dir), { recursive: true })
      .map((name) => path.join(dir, name))
      .filter((name) => /\.(js|html|json|py|cs)$/.test(name)),
  );
  assert.ok(files.length > 50);
  for (const name of files) {
    const text = fs.readFileSync(path.join(root, name), "utf8");
    for (const pattern of [
      /electron-updater|autoUpdater|setFeedURL|checkForUpdates|quitAndInstall/,
      /api\.github\.com/,
      /github\.com\/[^\s"'`]*\/releases/,
      /["'`]\/?releases(?:\/|["'`?])/,
      /automaticUpdates|checkUpdates/,
    ])
      assert.doesNotMatch(text, pattern, name);
  }
  assert.ok(!fs.existsSync(path.join(root, "app/updates.js")));
});

test("a build has no updater and no place to publish to", () => {
  assert.ok(!manifest.dependencies["electron-updater"]);
  assert.ok(!lock.packages["node_modules/electron-updater"]);
  // Left out, electron-builder would work out a GitHub address by itself and
  // package it in app-update.yml.
  assert.equal(manifest.build.publish, null);
  for (const target of ["mac", "win", "linux", "nsis", "appImage"])
    assert.ok(!manifest.build[target]?.publish, target);
});

test("other programs can’t run their own code inside an installed Buddy", () => {
  assert.deepEqual(manifest.build.electronFuses, {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
  });
});

test("a saved choice to update automatically can’t be set again", () => {
  for (const value of [true, false])
    assert.throws(() => setOption({}, "automaticUpdates", value));
});

test("Buddy has its own name, app ID and files", () => {
  assert.equal(manifest.name, "buddy-dove");
  assert.equal(manifest.productName, "Buddy");
  assert.equal(lock.name, manifest.name);
  assert.equal(lock.packages[""].name, manifest.name);
  assert.equal(manifest.build.appId, "app.buddydove.desktop");
  assert.equal(manifest.build.linux.executableName, "buddy");
  for (const name of [
    manifest.build.artifactName,
    manifest.build.nsis.artifactName,
  ])
    assert.match(name, /^Buddy-/);
});

// Someone may use both apps. Nothing here may write to Opensky's folder.
test("nothing moves the settings folder back to Opensky’s", () => {
  for (const name of ["app/main.js", "scripts/start.js"])
    assert.doesNotMatch(
      fs.readFileSync(path.join(root, name), "utf8"),
      /setPath\(|setName\(|app\.name\s*=/,
      name,
    );
});
