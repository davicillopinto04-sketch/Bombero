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
    "rope-ballast-toggle": { checked: false },
    "rope-ballast-weight": { hidden: true },
    "rope-ballast-kg": { value: "", disabled: true, checkValidity: () => true },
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
  assert.match(invalid.alerts[0], /deben ser válidos/);
  const rest = setup();
  rest.fields["rope-rest"].value = "1:60";
  await rest.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(rest.saved.length, 0);
});

test("cuerda normaliza unidades y admite subidas sin tiempo pero no tiempos inválidos", async () => {
  const app = setup();
  app.inputs[0].value = "12,5 segundos";
  app.inputs[1].value = "0,25 min";
  app.fields["rope-rest"].value = "2 minutos";
  await app.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(app.saved[0].times, "12.5;15");
  assert.equal(app.saved[0].rest, "2:00");
  assert.equal(app.fields["rope-count"].value, "");

  const partial = setup();
  partial.inputs[0].value = "";
  partial.inputs[1].value = "12";
  await partial.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(partial.saved[0].times, ";12");
  const blank = setup();
  blank.inputs[0].value = "";
  blank.inputs[1].value = "";
  await blank.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(blank.saved[0].times, ";");
  assert.equal((blank.context.workoutDetailsHtml(blank.saved[0], false).match(/workout-series-value">-<\/strong>/g) || []).length, 2);

  for (const input of ["12 seg extra", "0 seg"]) {
    const invalid = setup();
    invalid.inputs[1].value = input;
    await invalid.context.saveExtraWorkout({ preventDefault() {} });
    assert.equal(invalid.saved.length, 0, input);
    assert.equal(invalid.alerts.length, 1, input);
  }
});

test("el desplegable de descanso se cierra y se oculta al abrir press banca", () => {
  const app = setup();
  app.fields["workout-save"] = { disabled: false };
  app.fields["extra-form"] = { reset() {} };
  app.fields["extra-title"] = {};
  app.fields["rope-count-label"] = {};
  app.fields["rope-rest-label"] = { hidden: false, open: true };
  app.fields["rope-ballast"] = {};
  app.fields["press-repetitions-label"] = {};
  app.context.showView = () => {};
  app.context.openExtraWorkout("press");
  assert.equal(app.fields["rope-rest-label"].hidden, true);
  assert.equal(app.fields["rope-rest-label"].open, false);
  app.context.openExtraWorkout("cuerda");
  assert.equal(app.fields["rope-rest-label"].hidden, false);
  assert.equal(app.fields["rope-rest-label"].open, false);
});

test("cuerda guarda el lastre opcional y sus kilos solo cuando se activan", async () => {
  const app = setup();
  app.fields["rope-ballast-toggle"].checked = true;
  app.fields["rope-ballast-kg"].value = "5.5";
  app.context.updateRopeBallast();
  assert.equal(app.fields["rope-ballast-weight"].hidden, false);
  assert.equal(app.fields["rope-ballast-kg"].disabled, false);
  await app.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(app.saved[0].ballast, true);
  assert.equal(app.saved[0].ballastKg, 5.5);
  assert.equal(app.fields["rope-ballast-toggle"].checked, false);
  assert.equal(app.fields["rope-ballast-weight"].hidden, true);
  const unspecified = setup();
  unspecified.fields["rope-ballast-toggle"].checked = true;
  await unspecified.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(unspecified.saved[0].ballast, true);
  assert.equal("ballastKg" in unspecified.saved[0], false);
  const invalid = setup();
  invalid.fields["rope-ballast-toggle"].checked = true;
  invalid.fields["rope-ballast-kg"].value = "-1";
  await invalid.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(invalid.saved.length, 0);
  assert.match(invalid.alerts[0], /lastre válido/);
  const disabled = setup();
  disabled.fields["rope-ballast-kg"].value = "5";
  await disabled.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal("ballast" in disabled.saved[0], false);
  assert.equal("ballastKg" in disabled.saved[0], false);
});

test("lastre se muestra en historial y calendario sin alterar registros anteriores", () => {
  const app = setup();
  const entry = { sport: "cuerda", date: "20/12/2026", times: "12;13", rest: "" };
  assert.equal(app.context.extraWorkoutValid(entry), true);
  assert.doesNotMatch(app.context.workoutDetailsHtml(entry, true), /lastre/);
  assert.match(app.context.workoutDetailsHtml({ ...entry, ballast: true }, true), /Con lastre/);
  assert.match(app.context.workoutDetailsHtml({ ...entry, ballast: true, ballastKg: 5.5 }, false), /Con lastre<\/span>\s*<span[^>]*>5,5 kg/);
  assert.match(app.context.workoutDetailsHtml(entry, true), /workout-series-number">1<\/span> <strong class="workout-series-value">12s<\/strong>/);
  assert.match(app.context.workoutDetailsHtml(entry, true), /workout-series-number">2<\/span> <strong class="workout-series-value">13s<\/strong>/);
  assert.match(app.context.workoutDetailsHtml(entry, false, false, false, false), /1: <strong>12 s<\/strong> · 2: <strong>13 s<\/strong>/);
  assert.equal(app.context.extraWorkoutValid({ ...entry, ballastKg: 5 }), false);
  assert.equal(app.context.extraWorkoutValid({ ...entry, ballast: true, ballastKg: 0 }), false);
  assert.equal(app.context.extraWorkoutValid({ ...entry, ballast: true, ballastKg: 1001 }), false);
});

test("cuerda acepta s y muestra unidades sin cambiar los datos", async () => {
  const app = setup();
  app.inputs[0].value = "12.5 s";
  app.inputs[1].value = "13 S";
  app.fields["rope-rest"].value = "30 s";
  await app.context.saveExtraWorkout({ preventDefault() {} });
  assert.equal(app.saved[0].times, "12.5;13");
  assert.equal(app.saved[0].rest, "30");
  const details = app.context.workoutDetailsHtml(app.saved[0], true);
  assert.match(details, /Descanso<\/span>\s*<span[^>]*>30 s</);
  assert.match(details, /workout-series-number">1<\/span> <strong class="workout-series-value">12\.5s<\/strong>/);
  assert.match(details, /workout-series-number">2<\/span> <strong class="workout-series-value">13s<\/strong>/);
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
  app.context.sportTagInfo = { natacion: { color: "#38bdf8" }, carrera: { color: "#b52e2b" }, cuerda: { color: "#facc15" }, press: { color: "#a78bfa" } };
  app.context.workouts = [
    { id: "rope", sport: "cuerda", date: "20/12/2026", times: "12;13.5", rest: "" },
    { id: "press", sport: "press", date: "20/12/2026", repetitions: 55 }
  ];
  app.context.renderExtraWorkouts();
  assert.match(app.fields["extra-history"].innerHTML, /2 series/);
  assert.match(app.fields["extra-history"].innerHTML, /Descanso<\/span>\s*<span[^>]*>-</);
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
  assert.deepEqual([...app.context.getDayDots(dates["20/12/2026"])], ["#facc15", "#a78bfa"]);
  app.context.renderCalendarDetail("20/12/2026", dates);
  assert.match(fields["cal-detail"].innerHTML, /Cuerda/);
  assert.match(fields["cal-detail"].innerHTML, /Press de banca/);
  assert.match(fields["cal-detail"].innerHTML, /55 repeticiones/);
  app.context.calConfig = { mode: "workout", sport: "all", sports: ["natacion", "carrera"] };
  assert.equal(Object.keys(app.context.getEntriesByDate()).length, 0);
  app.context.calConfig = { mode: "workout", sport: "cuerda" };
  assert.equal(app.context.getEntriesByDate()["20/12/2026"].length, 1);
});
