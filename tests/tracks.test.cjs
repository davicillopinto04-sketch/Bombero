const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

test("las pistas se muestran como ocho elementos editables", () => {
  assert.match(html, /for \(let i = 1; i <= 8; i\+\+\)/);
  assert.equal((html.match(/Pista 9/g) || []).length, 0);
  assert.equal((html.match(/Pista 10/g) || []).length, 0);
  assert.match(html, /id="track-editor-modal"/);
  assert.match(html, /openTrackEditor/);
  assert.match(html, /saveTracks/);
});

test("los enlaces se sincronizan por documento individual", () => {
  assert.match(html, /collection\("tracks"\)\.doc\(id\)\.onSnapshot/);
  assert.match(html, /db\.collection\("tracks"\)\.doc\(track\.id\)\.set/);
  assert.match(html, /Array\.from\(\{ length: 8 \}/);
});

test("solo se aceptan enlaces web seguros", () => {
  assert.match(html, /\["http:", "https:"\]\.includes\(parsed\.protocol\)/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
});
