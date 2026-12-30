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

test("las tablas de natación y 2.000 m muestran segundos enteros", () => {
  const tests = html.slice(html.indexOf("  const tests = {"), html.indexOf("  const generalRunningColor"));
  const functions = html.slice(html.indexOf("  function timeToSeconds("), html.indexOf("  function toggleScale("));
  const context = vm.createContext({});
  vm.runInContext(tests + functions, context);

  const times = id => [...context.buildScaleHtml(id).matchAll(/<span class="t">([^<]+)<\/span>/g)].map(match => match[1]);
  assert.deepEqual(times("natacion"), ["1:40", "1:33", "1:26", "1:19", "1:12", "1:05"]);
  assert.deepEqual(times("m2000"), ["7:40", "7:24", "7:08", "6:52", "6:36", "6:20"]);
  assert.equal(times("m60")[0], "10.00 s");
  assert.ok(times("cuerda").every(time => time.endsWith(" s")));
  assert.ok(times("m300").every(time => time.endsWith(" s")));
  assert.equal(context.getGradeInfo("natacion", "1:33.50").noteLabel, "~5.9");
});

test("las marcas muestran segundos con unidad sin cambiar los valores guardados", () => {
  const tests = html.slice(html.indexOf("  const tests = {"), html.indexOf("  const generalRunningColor"));
  const functions = html.slice(html.indexOf("  function timeToSeconds("), html.indexOf("  function showView("));
  const escape = html.slice(html.indexOf("  function escapeHtml("), html.indexOf("  function workoutTimeValid("));
  const fields = { detail: {} };
  const context = vm.createContext({
    data: { cuerda: [{ time: "8.40", date: "19/12/2026" }] },
    document: { getElementById: id => fields[id] }
  });
  vm.runInContext(tests + functions + escape, context);
  context.renderDetail("cuerda", "detail");
  assert.match(fields.detail.innerHTML, /class="best[^"]*"[^>]*>8\.40 s</);
  assert.match(fields.detail.innerHTML, /class="entry-time[^"]*"[^>]*>8\.40 s</);
  assert.equal(context.data.cuerda[0].time, "8.40");
  for (const [input, expected] of [["55", "55 s"], ["55.2", "55.2 s"], ["22.33", "22.33 s"], ["1:05", "1:05"], ["-", "-"]]) {
    assert.equal(context.formatTimeDisplay(input), expected);
  }
});

test("las marcas guardadas conservan las centésimas", async () => {
  for (const [testId, time] of [["natacion", "1:23.45"], ["m2000", "7:12.34"]]) {
    const result = await save(testId, time);
    assert.equal(result.saved[0].time, time);
  }
});

test("las marcas aceptan unidades y guardan el tiempo normalizado", async () => {
  for (const [testId, input, expected] of [
    ["cuerda", "14,65 SEG", "14.65"],
    ["cuerda", "14.43 s", "14.43"],
    ["m300", "54 S", "54"],
    ["m60", "0,14 minutos", "8.4"],
    ["natacion", "60 segundos", "1:00"],
    ["m300", "1,25 min", "1:15"],
    ["m2000", "7.001 minutos", "7:00.06"],
    ["m2000", "6 minutos y 30 segundos", "6:30"],
    ["natacion", "1 minuto 25 segundos", "1:25"],
    ["m300", "0 min y 45,5 seg", "45.5"]
  ]) {
    const result = await save(testId, input);
    assert.equal(result.saved[0]?.time, expected, input);
    assert.equal(result.alerts.length, 0, input);
  }
  for (const [testId, input] of [
    ["cuerda", "1 min"], ["natacion", "49 segundos"],
    ["m300", "1.5 min"], ["m2000", "59 seg"],
    ["m60", "8 segundos extra"], ["m60", "8.1234 seg"],
    ["m60", "1:02 min"], ["m60", "-2 seg"],
    ["m2000", "6 minutos y 30"], ["m2000", "6 minutos y y 30 segundos"]
  ]) {
    const result = await save(testId, input);
    assert.equal(result.saved.length, 0, input);
    assert.equal(result.alerts.length, 1, input);
  }
});
