const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const timeFunction = html.slice(html.indexOf("  function timeToSeconds("), html.indexOf("  function secondsToFormat("));
const modalFunctions = html.slice(html.indexOf("  function openModal("), html.indexOf("  async function deleteMark("));

async function save(testId, time) {
  const saved = [];
  const alerts = [];
  const input = { value: time, addEventListener() {} };
  const modal = { classList: { remove() {} } };
  const context = {
    currentTest: testId,
    currentUser: {},
    document: { getElementById: id => id === "time-input" ? input : modal },
    alert: message => alerts.push(message),
    db: { collection: () => ({ add: async mark => saved.push(mark) }) },
    firebase: { firestore: { FieldValue: { serverTimestamp: () => "timestamp" } } }
  };
  vm.createContext(context);
  vm.runInContext(timeFunction + modalFunctions, context);
  await context.saveMark();
  return { saved, alerts };
}

test("validación de marcas por prueba", async () => {
  const cases = [
    ["natacion", "1.23", false], ["natacion", "49.99", false],
    ["natacion", "0:49.99", false], ["natacion", "50", true],
    ["natacion", "59,999", true], ["natacion", "60", false],
    ["natacion", "1:00", true], ["natacion", "1:23", true],
    ["cuerda", "14,65", true], ["cuerda", "1:00", false],
    ["cuerda", "60", false], ["m60", "8.40", true], ["m60", "1:00", false],
    ["m300", "50", true], ["m300", "1:20", true],
    ["m300", "80.001", false], ["m300", "1:20.01", false],
    ["m2000", "460", false], ["m2000", "0:59", false],
    ["m2000", "1:00", true], ["m2000", "7:40", true],
    ["natacion", "1:60", false], ["m300", "0", false],
    ["m60", "abc", false]
  ];

  for (const [testId, time, valid] of cases) {
    const result = await save(testId, time);
    assert.equal(result.saved.length, valid ? 1 : 0, `${testId}: ${time}`);
    assert.equal(result.alerts.length, valid ? 0 : 1, `${testId}: ${time}`);
  }
});
