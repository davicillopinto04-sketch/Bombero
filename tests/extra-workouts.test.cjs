const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const part = (start, end) => html.slice(html.indexOf(start), html.indexOf(end));
const code = [
  part("  function timeToSeconds(", "  function secondsToFormat("),
  part("  function dateToTimestamp(", "  function renderActiveView("),
  part("  function escapeHtml(", "  function workoutTimeValid("),
  part("  function workoutTimeValid(", "  document.getElementById(\"workout-series\").addEventListener"),
  part("  function pressGrade(", "  document.getElementById(\"rope-count\").addEventListener")
].join("\n");

function setup(sport = "cuerda", fail = false) {
  const fields = {
    "extra-date": { value: "2026-12-20", checkValidity: () => true },
    "extra-save": { disabled: false }, "extra-status": { textContent: "" },
    "rope-count": { value: "2" }, "rope-rest": { value: "" },
    "rope-times": { replaceChildren() { this.cleared = true; } },
    "press-repetitions": { value: "19" },
    "extra-history": {}, "press-summary": {}
  };
  const inputs = [{ value: "12,5" }, { value: "13.25" }];
  const saved = [];
  const deleted = [];
  const alerts = [];
  const context = {
    document: {
      getElementById: id => fields[id],
      querySelectorAll: selector => selector === "#rope-times input" ? inputs : []
    },
    currentUser: {}, currentSport: sport, workouts: [], workoutState: "ready",
    workoutFromCache: false, invalidWorkouts: 0,
    alert: message => alerts.push(message), confirm: () => true,
    console: { error() {} },
    firebase: { firestore: { FieldValue: { serverTimestamp: () => "timestamp" } } },
    db: { collection: name => {
      assert.equal(name, "workouts");
      return {
        add: async value => { if (fail) throw new Error("Sin conexión"); saved.push(value); },
        doc: id => ({ delete: async () => deleted.push(id) })
      };
    } }
  };
  vm.createContext(context);
  vm.runInContext(code, context);
  return { context, fields, inputs, saved, deleted, alerts };
}

test("press banca calcula nota estimada y valida repeticiones enteras", () => {
  const { context } = setup("press");
  assert.match(context.pressGrade(18).noteLabel, /No apto/);
  assert.equal(context.pressGrade(19).noteLabel, "~5");
  assert.equal(context.pressGrade(26).noteLabel, "~6");
  assert.equal(context.pressGrade(47).noteLabel, "~8.9");
  assert.equal(context.pressGrade(55).noteLabel, "10");
  assert.equal(context.pressGrade(90).noteLabel, "10");
  assert.match(context.pressScaleHtml(), /55\+ rep\./);
  for (const value of [-1, 1.5, 10000, "19"]) {
    assert.equal(context.extraWorkoutValid({ sport: "press", date: "20/12/2026", repetitions: value }), false);
  }
});

test("cuerda guarda cada tiempo y admite descanso sin especificar", async () => {
  const app = setup();
  await app.context.saveExtraWorkout({ preventDefault() {} });
  assert.deepEqual({ ...app.saved[0] }, {
    sport: "cuerda", times: "12.5;13.25", rest: "", date: "20/12/2026", createdAt: "timestamp"
  });
  assert.equal(app.fields["rope-count"].value, "");
  assert.equal(app.fields["rope-times"].cleared, true);
  const invalid = setup();
  invalid.inputs[1].value = "1:60";
  await invalid.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(invalid.saved.length, 0);
  assert.match(invalid.alerts[0], /tiempo válido/);
  const rest = setup();
  rest.fields["rope-rest"].value = "1:60";
  await rest.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(rest.saved.length, 0);
});

test("press se guarda separado, rechaza fracciones y conserva datos si falla", async () => {
  const app = setup("press");
  await app.context.saveExtraWorkout({ preventDefault() {} });
  assert.deepEqual({ ...app.saved[0] }, {
    sport: "press", repetitions: 19, date: "20/12/2026", createdAt: "timestamp"
  });
  const invalid = setup("press");
  invalid.fields["press-repetitions"].value = "19.5";
  await invalid.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(invalid.saved.length, 0);
  const failed = setup("press", true);
  await failed.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(failed.fields["press-repetitions"].value, "19");
  assert.equal(failed.fields["extra-save"].disabled, false);
  assert.match(failed.fields["extra-status"].textContent, /No se pudo guardar/);
});

test("el historial muestra datos propios y no permite borrar otras disciplinas", async () => {
  const app = setup("cuerda");
  app.context.workouts = [
    { id: "rope", sport: "cuerda", date: "20/12/2026", times: "12;13.5", rest: "" },
    { id: "press", sport: "press", date: "20/12/2026", repetitions: 55 }
  ];
  app.context.renderExtraWorkouts();
  assert.match(app.fields["extra-history"].innerHTML, /2 subidas/);
  assert.match(app.fields["extra-history"].innerHTML, /Sin especificar/);
  assert.doesNotMatch(app.fields["extra-history"].innerHTML, /55 repeticiones/);
  await app.context.deleteExtraWorkout("press");
  await app.context.deleteExtraWorkout("rope");
  assert.deepEqual(app.deleted, ["rope"]);
});

test("calendario conjunto incluye ambas disciplinas sin mezclarlas con marcas", () => {
  const app = setup();
  const fields = { "cal-detail": {}, "cal-legend": {} };
  app.context.document.getElementById = id => fields[id] || app.fields[id];
  app.context.generalRunningColor = "#b52e2b";
  app.context.calConfig = { mode: "workout", sport: "all" };
  app.context.workouts = [
    { sport: "cuerda", date: "20/12/2026", times: "12;13", rest: "" },
    { sport: "press", date: "20/12/2026", repetitions: 55 }
  ];
  vm.runInContext(part("  function getActiveTestIds(", "  function getTrackList("), app.context);
  const dates = app.context.getEntriesByDate();
  assert.equal(dates["20/12/2026"].length, 2);
  assert.deepEqual([...app.context.getDayDots(dates["20/12/2026"])], ["#eab308", "#a78bfa"]);
  app.context.renderCalendarDetail("20/12/2026", dates);
  assert.match(fields["cal-detail"].innerHTML, /Cuerda/);
  assert.match(fields["cal-detail"].innerHTML, /Press de banca/);
  assert.match(fields["cal-detail"].innerHTML, /55 repeticiones/);
  app.context.calConfig.sport = "cuerda";
  assert.equal(app.context.getEntriesByDate()["20/12/2026"].length, 1);
});
