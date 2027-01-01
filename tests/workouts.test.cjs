const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const timeCode = html.slice(html.indexOf("  function timeToSeconds("), html.indexOf("  function secondsToFormat("));
const workoutCode = html.slice(html.indexOf("  function workoutTimeValid("), html.indexOf('  document.getElementById("workout-series").addEventListener'));
const sortCode = html.slice(html.indexOf("  function dateToTimestamp("), html.indexOf("  function renderActiveView("));
const escapeCode = html.slice(html.indexOf("  function escapeHtml("), html.indexOf("  function workoutTimeValid("));

function setup({ fail = false } = {}) {
  const fields = {
    "workout-series": { value: "4" },
    "workout-distance": { value: "300" },
    "workout-average": { value: "1:05,25" },
    "workout-rest": { value: "2:00" },
    "workout-date": { value: "2026-12-19", checkValidity: () => true },
    "workout-save": { disabled: false },
    "workout-save-status": { textContent: "" },
    "workout-total": { textContent: "" },
    "workout-history": { innerHTML: "", textContent: "" },
    "workout-series-times": { open: false },
    "workout-series-times-grid": { replaceChildren() {}, querySelectorAll: () => [] }
  };
  const saved = [];
  const deleted = [];
  const alerts = [];
  const context = {
    document: {
      getElementById: id => fields[id],
      querySelector: () => null,
      querySelectorAll: () => []
    },
    currentUser: {},
    currentSport: "carrera",
    workouts: [],
    workoutState: "ready",
    workoutFromCache: false,
    invalidWorkouts: 0,
    sportTagInfo: { natacion: { color: "#38bdf8" }, carrera: { color: "#b52e2b" }, cuerda: { color: "#facc15" }, press: { color: "#a78bfa" } },
    alert: message => alerts.push(message),
    confirm: () => true,
    console: { error() {} },
    db: { collection: name => {
      assert.equal(name, "workouts");
      return {
        add: async value => {
          if (fail) throw new Error("Sin conexión");
          saved.push(value);
        },
        doc: id => ({ delete: async () => deleted.push(id) })
      };
    } },
    firebase: { firestore: { FieldValue: { serverTimestamp: () => "timestamp" } } }
  };
  vm.createContext(context);
  vm.runInContext(timeCode + sortCode + escapeCode + workoutCode, context);
  return { context, fields, saved, deleted, alerts };
}

test("calcula distancias y valida tiempos sin imponer límites de simulacro", () => {
  const { context } = setup();
  assert.equal(context.workoutTotal("4", "300"), 1200);
  for (const [series, distance] of [["0", "300"], ["1000", "300"], ["4", "1.5"], ["4", "100001"]]) {
    assert.equal(context.workoutTotal(series, distance), null);
  }
  assert.equal(context.workoutTimeValid("1:05.25", false), true);
  assert.equal(context.workoutTimeValid("65.5", false), true);
  assert.equal(context.workoutTimeValid("1:60", false), false);
  assert.equal(context.workoutTimeValid("0", false), false);
  assert.equal(context.workoutTimeValid("0", true), true);
  assert.equal(context.workoutTimesValid({ series: 4 }), true);
  assert.equal(context.workoutTimesValid({ series: 4, times: "1:05;1:06;1:07;1:08" }), true);
  assert.equal(context.workoutTimesValid({ series: 4, times: "1:05;1:06" }), false);
  assert.equal(context.workoutTimesValid({ series: 4, times: "1:60;1:06;1:07;1:08" }), false);
});

test("guarda los campos exigidos por Firestore y muestra errores", async () => {
  const app = setup();
  await app.context.saveWorkout({ preventDefault() {} });
  assert.deepEqual({ ...app.saved[0] }, {
    sport: "carrera", series: 4, distance: 300, average: "1:05.25",
    rest: "2:00", date: "19/12/2026", createdAt: "timestamp"
  });
  assert.equal(app.fields["workout-series"].value, "");
  assert.match(app.fields["workout-save-status"].textContent, /guardado/);
  const failed = setup({ fail: true });
  await failed.context.saveWorkout({ preventDefault() {} });
  assert.equal(failed.fields["workout-series"].value, "4");
  assert.equal(failed.fields["workout-save"].disabled, false);
  assert.match(failed.fields["workout-save-status"].textContent, /No se pudo guardar/);
  const invalid = setup();
  invalid.fields["workout-rest"].value = "2:60";
  await invalid.context.saveWorkout({ preventDefault() {} });
  assert.equal(invalid.saved.length, 0);
  assert.match(invalid.alerts[0], /descanso válido/);
});

test("guarda solo series y metros sin tiempo medio, descanso ni tiempos por serie", async () => {
  const app = setup();
  app.fields["workout-average"].value = "";
  app.fields["workout-rest"].value = "";
  await app.context.saveWorkout({ preventDefault() {} });
  assert.deepEqual({ ...app.saved[0] }, {
    sport: "carrera", series: 4, distance: 300, date: "19/12/2026", createdAt: "timestamp"
  });
});

test("muestra los datos de natación y carrera en columnas sin perder tiempos", () => {
  const { context } = setup();
  for (const sport of ["natacion", "carrera"]) {
    const entry = { sport, series: 2, distance: 100, date: "19/12/2026", times: "1:05;1:10" };
    const history = context.workoutDetailsHtml(entry, true);
    assert.match(history, /19\/12\/2026/);
    assert.match(history, /Distancia<\/span>\s*<span[^>]*>200 m/);
    assert.match(history, /T\. Medio<\/span>\s*<span[^>]*>-/);
    assert.match(history, /Descanso<\/span>\s*<span[^>]*>-/);
    assert.match(history, /workout-series-number">1<\/span> <strong class="workout-series-value">1:05<\/strong>/);
    assert.match(history, /workout-series-number">2<\/span> <strong class="workout-series-value">1:10<\/strong>/);
    assert.doesNotMatch(context.workoutDetailsHtml(entry, false), /19\/12\/2026/);
  }
});

test("los tiempos de entrenamiento muestran la unidad solo para segundos", () => {
  const { context } = setup();
  for (const sport of ["natacion", "carrera"]) {
    const entry = { sport, series: 2, distance: 100, average: "55.2", rest: "1:05", times: "54.43;1:02" };
    const html = context.workoutDetailsHtml(entry, false);
    assert.match(html, /Tiempo medio<\/span>\s*<span[^>]*>55\.2 s</);
    assert.match(html, /Descanso<\/span>\s*<span[^>]*>1:05</);
    assert.match(html, /workout-series-number">1<\/span> <strong class="workout-series-value">54\.43s<\/strong>/);
    assert.match(html, /workout-series-number">2<\/span> <strong class="workout-series-value">1:02<\/strong>/);
    assert.equal(entry.times, "54.43;1:02");
  }
});

test("los tiempos en pastillas escapan datos y conservan series sin tiempo", () => {
  const { context } = setup();
  const html = context.workoutDetailsHtml({ sport: "carrera", series: 3, distance: 100, times: "7;;<1:05>" }, true);
  assert.match(html, /workout-series-value">7s<\/strong>/);
  assert.match(html, /workout-series-number">2<\/span> <strong class="workout-series-value">-<\/strong>/);
  assert.match(html, /workout-series-value">&lt;1:05&gt;<\/strong>/);
});

test("al abrir natación los desplegables de tiempo vuelven a cerrarse", () => {
  const app = setup();
  app.fields["extra-save"] = { disabled: false };
  app.fields["workout-title"] = {};
  app.fields["workout-form"] = { reset() { app.fields["workout-series"].value = ""; } };
  app.fields["workout-average-details"] = { open: true };
  app.fields["workout-rest-details"] = { open: true };
  app.fields["workout-series-times"].open = true;
  app.context.showView = () => {};
  app.context.openWorkout("natacion");
  assert.equal(app.fields["workout-average-details"].open, false);
  assert.equal(app.fields["workout-rest-details"].open, false);
  assert.equal(app.fields["workout-series-times"].open, false);
});

test("guarda tiempos por serie opcionales y exige completarlos todos", async () => {
  const app = setup();
  app.context.document.querySelectorAll = () => [
    { value: "1:04" }, { value: "1:05" }, { value: "1:06" }, { value: "1:07" }
  ];
  await app.context.saveWorkout({ preventDefault() {} });
  assert.equal(app.saved[0].times, "1:04;1:05;1:06;1:07");

  const partial = setup();
  partial.context.document.querySelectorAll = () => [
    { value: "1:04" }, { value: "" }, { value: "1:06" }, { value: "1:07" }
  ];
  await partial.context.saveWorkout({ preventDefault() {} });
  assert.equal(partial.saved.length, 0);
  assert.match(partial.alerts[0], /todas las series/);
});

test("normaliza unidades en tiempo medio, descanso y cada serie", async () => {
  const app = setup();
  app.fields["workout-average"].value = "1,5 minutos";
  app.fields["workout-rest"].value = "0 seg";
  app.context.document.querySelectorAll = () => [
    { value: "65 segundos" }, { value: "1.001 min" },
    { value: "59,123 seg" }, { value: "2 MIN" }
  ];
  await app.context.saveWorkout({ preventDefault() {} });
  assert.equal(app.saved[0].average, "1:30");
  assert.equal(app.saved[0].rest, "0");
  assert.equal(app.saved[0].times, "1:05;1:00.06;59.123;2:00");
  assert.equal(app.fields["workout-series"].value, "");

  for (const input of ["1 min extra", "1.1234 min", "1:30 seg", "-1 seg"]) {
    const invalid = setup();
    invalid.fields["workout-average"].value = input;
    await invalid.context.saveWorkout({ preventDefault() {} });
    assert.equal(invalid.saved.length, 0, input);
    assert.equal(invalid.alerts.length, 1, input);
  }
});

test("acepta segundos con s en todos los campos de entrenamiento", async () => {
  const app = setup();
  app.fields["workout-average"].value = "54.43 s";
  app.fields["workout-rest"].value = "0 s";
  app.context.document.querySelectorAll = () => [
    { value: "55 s" }, { value: "55.2s" }, { value: "1:06" }, { value: "59 S" }
  ];
  await app.context.saveWorkout({ preventDefault() {} });
  assert.equal(app.saved[0].average, "54.43");
  assert.equal(app.saved[0].rest, "0");
  assert.equal(app.saved[0].times, "55;55.2;1:06;59");
});

test("separación por deporte, historial escapado y borrado limitado", async () => {
  const app = setup();
  app.context.workouts = [
    { id: "run", sport: "carrera", series: 4, distance: 300, date: "19/12/2026", average: "<1:05>", rest: "2:00" },
    { id: "swim", sport: "natacion", series: 5, distance: 100, date: "20/12/2026", average: "1:30", rest: "30" }
  ];
  app.context.renderWorkouts();
  assert.match(app.fields["workout-history"].innerHTML, /4 × 300 m/);
  assert.match(app.fields["workout-history"].innerHTML, /&lt;1:05&gt;/);
  assert.match(app.fields["workout-history"].innerHTML, /class="workout-metric-value workout-average">&lt;1:05&gt;/);
  assert.doesNotMatch(app.fields["workout-history"].innerHTML, /5 × 100 m/);
  await app.context.deleteWorkout("swim");
  await app.context.deleteWorkout("run");
  assert.deepEqual(app.deleted, ["run"]);
  app.context.workoutState = "error";
  app.context.renderWorkouts();
  assert.match(app.fields["workout-history"].textContent, /No se pudieron cargar/);
});

test("sincronización muestra caché, datos incorrectos y errores sin afectar a marcas", () => {
  const app = setup();
  const subscription = html.slice(
    html.indexOf('    unsubscribeWorkouts = db.collection("workouts").onSnapshot'),
    html.indexOf("    unsubscribeTracks = Array.from", html.indexOf('    unsubscribeWorkouts = db.collection("workouts").onSnapshot'))
  );
  let success;
  let failure;
  let calendarRenders = 0;
  app.context.calConfig = { mode: "workout", sport: "carrera" };
  app.context.document.querySelector = () => ({ id: "calendario" });
  app.context.renderCalendar = () => { calendarRenders++; };
  app.context.user = app.context.currentUser;
  app.context.db = { collection: name => {
    assert.equal(name, "workouts");
    return { onSnapshot: (options, onSuccess, onFailure) => {
      assert.equal(options.includeMetadataChanges, true);
      success = onSuccess;
      failure = onFailure;
      return () => {};
    } };
  } };
  vm.runInContext(subscription, app.context);
  const entries = [
    { sport: "carrera", series: 4, distance: 300, average: "1:05", rest: "2:00", date: "19/12/2026" },
    { sport: "carrera", series: 0 }
  ];
  success({
    metadata: { fromCache: true },
    forEach: callback => entries.forEach((value, i) => callback({ id: String(i), data: () => value }))
  });
  assert.match(app.fields["workout-history"].innerHTML, /podrían estar incompletos/);
  assert.match(app.fields["workout-history"].innerHTML, /datos incorrectos/);
  assert.match(app.fields["workout-history"].innerHTML, /4 × 300 m/);
  assert.equal(calendarRenders, 1);
  app.context.calConfig.sport = "all";
  success({ metadata: { fromCache: false }, forEach() {} });
  assert.equal(calendarRenders, 2);
  failure(new Error("Permiso denegado"));
  assert.match(app.fields["workout-history"].textContent, /No se pudieron cargar/);
  assert.equal(calendarRenders, 3);
  app.context.calConfig = { mode: "general" };
  success({ metadata: { fromCache: false }, forEach() {} });
  assert.equal(calendarRenders, 4);
  failure(new Error("Sin conexión"));
  assert.equal(calendarRenders, 5);
});

test("calendarios filtran cada disciplina, muestran detalles y respetan estados de conexión", () => {
  const app = setup();
  const fields = { "cal-detail": {}, "cal-legend": {} };
  app.context.document.getElementById = id => fields[id] || app.fields[id];
  app.context.calConfig = { mode: "workout", sport: "natacion" };
  app.context.data = { natacion: [{ date: "19/12/2026", time: "1:23" }] };
  app.context.workouts = [
    { sport: "natacion", series: 5, distance: 100, date: "19/12/2026", average: "<1:30>", rest: "30" },
    { sport: "natacion", series: 3, distance: 50, date: "19/12/2026", average: "45", rest: "20" },
    { sport: "carrera", series: 4, distance: 300, date: "19/12/2026", average: "1:05", rest: "2:00" }
  ];
  app.context.generalRunningColor = "#b52e2b";
  app.context.sportTagInfo = { natacion: { color: "#38bdf8" }, carrera: { color: "#b52e2b" }, cuerda: { color: "#facc15" }, press: { color: "#a78bfa" } };
  app.context.runningCalendarColors = { m60: "#ffd6d6", m300: "#ff7777", m2000: "#ed0000" };
  const calendarCode = html.slice(html.indexOf("  function getActiveTestIds("), html.indexOf("  function getTrackList("));
  vm.runInContext(calendarCode, app.context);
  let byDate = app.context.getEntriesByDate();
  assert.equal(byDate["19/12/2026"].length, 2);
  assert.deepEqual([...app.context.getDayDots(byDate["19/12/2026"])], ["#38bdf8"]);
  app.context.renderCalendarDetail("19/12/2026", byDate);
  assert.match(fields["cal-detail"].innerHTML, /class="cal-detail-date">19\/12\/2026/);
  assert.match(fields["cal-detail"].innerHTML, /5 × 100 m/);
  assert.match(fields["cal-detail"].innerHTML, /3 × 50 m/);
  assert.match(fields["cal-detail"].innerHTML, /class="workout-metric-value workout-average">&lt;1:30&gt;/);
  assert.doesNotMatch(fields["cal-detail"].innerHTML, /4 × 300 m|Nota/);
  app.context.calConfig.sport = "carrera";
  byDate = app.context.getEntriesByDate();
  assert.equal(byDate["19/12/2026"].length, 1);
  assert.deepEqual([...app.context.getDayDots(byDate["19/12/2026"])], ["#b52e2b"]);
  app.context.calConfig.sport = "all";
  byDate = app.context.getEntriesByDate();
  assert.equal(byDate["19/12/2026"].length, 3);
  assert.deepEqual([...app.context.getDayDots(byDate["19/12/2026"])], ["#38bdf8", "#b52e2b"]);
  assert.deepEqual([...app.context.getDayDots(byDate["19/12/2026"].filter(e => e.sport === "carrera"))], ["#b52e2b"]);
  app.context.renderLegend();
  assert.match(fields["cal-legend"].innerHTML, /Natación/);
  assert.match(fields["cal-legend"].innerHTML, /Carrera/);
  app.context.renderCalendarDetail("19/12/2026", byDate);
  assert.match(fields["cal-detail"].innerHTML, /Natación/);
  assert.match(fields["cal-detail"].innerHTML, /Carrera/);
  assert.match(fields["cal-detail"].innerHTML, /5 × 100 m/);
  assert.match(fields["cal-detail"].innerHTML, /4 × 300 m/);
  assert.doesNotMatch(fields["cal-detail"].innerHTML, /Nota/);
  app.context.workoutFromCache = true;
  app.context.renderCalendarDetail("18/12/2026", byDate);
  assert.match(fields["cal-detail"].innerHTML, /class="cal-detail-date">18\/12\/2026/);
  assert.match(fields["cal-detail"].innerHTML, /podrían estar incompletos/);
  assert.match(fields["cal-detail"].innerHTML, /Sin entrenamientos/);
  app.context.workoutState = "error";
  app.context.renderCalendarDetail("19/12/2026", byDate);
  assert.match(fields["cal-detail"].innerHTML, /No se pudieron cargar/);
  app.context.calConfig = { mode: "single", testId: "natacion" };
  byDate = app.context.getEntriesByDate();
  assert.equal(byDate["19/12/2026"][0].time, "1:23");
  assert.equal(byDate["19/12/2026"].length, 1);
  app.context.renderCalendarDetail("18/12/2026", byDate);
  assert.match(fields["cal-detail"].innerHTML, /class="cal-detail-date">18\/12\/2026/);
  app.context.tests = { natacion: { name: "Natación", group: "swim" } };
  app.context.getGradeInfo = () => ({ color: "red", noteLabel: "~5" });
  app.context.renderCalendarDetail("19/12/2026", byDate);
  assert.match(fields["cal-detail"].innerHTML, /class="cal-detail-date">19\/12\/2026/);
});

test("calendario general combina pruebas y todos los entrenamientos sin ocultar errores", () => {
  const app = setup();
  const fields = { "cal-detail": {}, "cal-legend": {} };
  app.context.document.getElementById = id => fields[id] || app.fields[id];
  app.context.calConfig = { mode: "general" };
  app.context.tests = {
    natacion: { name: "Natación", group: "swim" },
    m60: { name: "Carrera 60 m", group: "run" },
    cuerda: { name: "Cuerda", group: "rope" }
  };
  app.context.generalRunningColor = "#b52e2b";
  app.context.runningCalendarColors = { m60: "#ffd6d6", m300: "#ff7777", m2000: "#ed0000" };
  app.context.data = { natacion: [{ date: "19/12/2026", time: "1:23" }] };
  app.context.workouts = [
    { sport: "natacion", series: 4, distance: 100, average: "55", times: "54.43;1:02", date: "19/12/2026" },
    { sport: "carrera", series: 8, distance: 200, times: "30;40", date: "19/12/2026" },
    { sport: "cuerda", times: "5;", date: "19/12/2026" },
    { sport: "press", repetitions: 20, date: "19/12/2026" }
  ];
  app.context.getGradeInfo = () => ({ color: "red", noteLabel: "~5" });
  app.context.pressGrade = () => ({ color: "red", noteLabel: "~5" });
  const code = html.slice(html.indexOf("  function getActiveTestIds("), html.indexOf("  function getTrackList("));
  vm.runInContext(code, app.context);
  const byDate = app.context.getEntriesByDate();
  assert.equal(byDate["19/12/2026"].length, 5);
  const markers = app.context.generalCalendarDayMarkers([
    ...byDate["19/12/2026"],
    { testId: "m60" }, { testId: "cuerda" }, { testId: "m60" }
  ]);
  assert.equal((markers.match(/class="cal-general-dot"/g) || []).length, 3);
  assert.equal((markers.match(/class="cal-general-bar"/g) || []).length, 4);
  assert.match(markers, /Natación: marca/);
  assert.match(markers, /Carrera: marca/);
  assert.match(markers, /Cuerda: marca/);
  assert.match(markers, /Press de banca: entrenamiento/);
  for (const color of ["#38bdf8", "#b52e2b", "#facc15", "#a78bfa"]) {
    assert.ok(markers.includes(`style="background:${color}"`), color);
  }
  assert.equal(app.context.generalCalendarDayMarkers([]), "");
  app.context.renderLegend();
  for (const label of ["Natación", "Carrera", "Cuerda", "Press banca", "Marca", "Entrenamiento"]) {
    assert.ok(fields["cal-legend"].innerHTML.includes(label), label);
  }
  app.context.calConfig.sportFilter = "natacion";
  const filtered = app.context.getEntriesByDate()["19/12/2026"];
  assert.equal(JSON.stringify(filtered.map(entry => entry.sport || entry.testId)), '["natacion","natacion"]');
  app.context.calConfig.sportFilter = "press";
  assert.equal(JSON.stringify(app.context.getEntriesByDate()["19/12/2026"].map(entry => entry.sport)), '["press"]');
  app.context.calConfig.sportFilter = null;
  app.context.renderCalendarDetail("19/12/2026", byDate);
  for (const text of ["Marcas", "1:23", "Entrenamientos", "4 × 100 m", "8 × 200 m", "2 series", "20 repeticiones"]) {
    assert.ok(fields["cal-detail"].innerHTML.includes(text), text);
  }
  assert.match(fields["cal-detail"].innerHTML, /T\. Medio<\/span>\s*<span class="workout-metric-value workout-average">55 s<\/span>/);
  for (const time of ["54.43s", "1:02", "30s", "40s", "5s", "-"]) {
    assert.ok(fields["cal-detail"].innerHTML.includes(`class="workout-series-value">${time}</strong>`), time);
  }
  app.context.workouts = [];
  app.context.workoutState = "error";
  app.context.renderCalendarDetail("19/12/2026", app.context.getEntriesByDate());
  assert.match(fields["cal-detail"].innerHTML, /No se pudieron cargar los entrenamientos/);
  assert.match(fields["cal-detail"].innerHTML, /1:23/);
  app.context.renderCalendarDetail("19/12/2026", {
    "19/12/2026": [
      { testId: "m60", time: "8.40" },
      { sport: "cuerda", times: "5;6", rest: "30" }
    ]
  });
  assert.match(fields["cal-detail"].innerHTML, /8\.40 s</);
  assert.match(fields["cal-detail"].innerHTML, /class="workout-series-value">5s<\/strong>/);
  assert.match(fields["cal-detail"].innerHTML, />30 s</);
  app.context.workoutState = "ready";
  app.context.renderCalendarDetail("18/12/2026", {});
  assert.match(fields["cal-detail"].innerHTML, /Sin marcas ni entrenamientos/);
});

test("acceso al calendario general distingue clic, pulsación larga y desplazamiento", () => {
  const handlers = {};
  const button = { addEventListener(name, callback) { handlers[name] = callback; } };
  const calls = [];
  let nextId = 0;
  const timers = new Map();
  const context = vm.createContext({
    openCalendar(config, view) { calls.push([config.mode, view]); },
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  const code = html.slice(html.indexOf("  function setupHomeCalendarButton("), html.indexOf('  setupHomeCalendarButton(document.'));
  vm.runInContext(code, context);
  context.setupHomeCalendarButton(button);
  const touch = (x = 0) => ({ identifier: 1, clientX: x, clientY: 0 });
  const event = data => ({ preventDefault() { this.prevented = true; }, ...data });
  handlers.click(event({ shiftKey: false }));
  handlers.click(event({ shiftKey: true }));
  const rightClick = event({ pointerType: "mouse" });
  handlers.contextmenu(rightClick);
  assert.equal(rightClick.prevented, true);
  assert.deepEqual(calls, [["all", "home"], ["general", "home"], ["general", "home"]]);

  handlers.touchstart(event({ touches: [touch()], changedTouches: [touch()] }));
  assert.equal([...timers.values()][0].delay, 1000);
  const mobileMenu = event({ pointerType: "touch" });
  handlers.contextmenu(mobileMenu);
  assert.equal(calls.length, 3);
  assert.equal(mobileMenu.prevented, true);
  const task = [...timers.values()][0];
  timers.clear();
  task.callback();
  const release = event({ changedTouches: [touch()] });
  handlers.touchend(release);
  assert.equal(release.prevented, true);
  handlers.click(event({ shiftKey: false }));
  assert.deepEqual(calls.at(-1), ["general", "home"]);
  assert.equal(calls.length, 4);

  handlers.touchstart(event({ touches: [touch()], changedTouches: [touch()] }));
  handlers.touchmove(event({ touches: [touch(20)] }));
  assert.equal([...timers.values()].some(timer => timer.delay === 1000), false);
  handlers.touchend(event({ changedTouches: [touch(20)] }));
  assert.equal(calls.length, 4);
  handlers.touchstart(event({ touches: [touch()], changedTouches: [touch()] }));
  handlers.touchcancel(event({ changedTouches: [touch()] }));
  assert.equal([...timers.values()].some(timer => timer.delay === 1000), false);
  handlers.contextmenu(event({}));
  assert.equal(calls.length, 4);
});

test("resúmenes del calendario muestran series y metros solo para natación y carrera", () => {
  const app = setup();
  const code = html.slice(html.indexOf("  function workoutCalendarSupportsSummaries("), html.indexOf("  function getActiveTestIds("));
  app.context.pressGrade = () => ({ color: "red" });
  app.context.calConfig = { mode: "workout", sport: "natacion" };
  vm.runInContext(code, app.context);
  for (const sport of ["natacion", "carrera", "all"]) {
    app.context.calConfig.sport = sport;
    assert.equal(app.context.workoutCalendarSupportsSummaries(), true);
  }
  app.context.calConfig.sport = "cuerda";
  assert.match(app.context.workoutCalendarDaySummaries([{ sport: "cuerda", times: "1;2;3" }, { sport: "press", repetitions: 9 }]), /rope">3 series/);
  app.context.calConfig.sport = "press";
  const press = app.context.workoutCalendarDaySummaries([{ sport: "cuerda", times: "1" }, { sport: "press", repetitions: 60 }]);
  assert.match(press, /press"[^>]*>60 rep\./);
  assert.doesNotMatch(press, /sub\./);
  app.context.calConfig = { mode: "all" };
  assert.equal(app.context.workoutCalendarSupportsSummaries(), false);

  const summaries = app.context.workoutCalendarDaySummaries([
    { sport: "natacion", series: 4, distance: 100 },
    { sport: "carrera", series: 8, distance: 200 },
    { sport: "natacion", series: 3, distance: 50 },
    { sport: "cuerda" }
  ]);
  assert.match(summaries, /swim">4 × 100/);
  assert.match(summaries, /run">8 × 200/);
  assert.match(summaries, />\+1</);
  assert.doesNotMatch(summaries, /undefined|3 × 50/);
  assert.equal(app.context.workoutCalendarDaySummaries([{ sport: "press" }]), "");
});

test("el botón Tiempos solo aplica a los calendarios de marcas y muestra los tiempos", () => {
  const app = setup();
  const code = html.slice(html.indexOf("  function loadWorkoutCalendarPreference("), html.indexOf("  function getActiveTestIds("));
  const storage = {};
  app.context.localStorage = { getItem: key => storage[key] ?? null, setItem: (key, value) => { storage[key] = value; } };
  app.context.calConfig = { mode: "all" };
  app.context.calMarkTimes = false;
  app.context.renderCalendar = () => {};
  app.context.testSport = id => ({ natacion: "natacion", cuerda: "cuerda", m60: "carrera" })[id];
  vm.runInContext(code, app.context);
  for (const mode of ["all", "single", "running"]) {
    app.context.calConfig = { mode };
    assert.equal(app.context.markCalendarSupportsTimes(), true);
  }
  for (const config of [{ mode: "workout", sport: "natacion" }]) {
    app.context.calConfig = config;
    assert.equal(app.context.markCalendarSupportsTimes(), false);
  }
  app.context.calConfig = { mode: "general" };
  assert.equal(app.context.markCalendarSupportsTimes(), true);
  app.context.calConfig = { mode: "single" };
  app.context.toggleWorkoutCalendarSummaries();
  assert.equal(storage["bombero-calendar-times"], "true");
  assert.equal(app.context.loadMarkCalendarPreference(), true);
  app.context.calConfig = { mode: "all" };
  const times = app.context.markCalendarDayTimes([
    { testId: "natacion", time: "1:23" }, { testId: "cuerda", time: "8" }, { testId: "m60", time: "9.5" }
  ]);
  assert.match(times, /swim">1:23/);
  assert.match(times, /rope">8 s</);
  assert.match(times, />\+1</);
  assert.doesNotMatch(times, /style=/);
  app.context.getGradeInfo = (id, time) => ({ color: time === "1:23" ? "#22c55e" : "#facc15" });
  app.context.calConfig = { mode: "single" };
  const graded = app.context.markCalendarDayTimes([{ testId: "natacion", time: "1:23" }, { testId: "natacion", time: "1:40" }]);
  assert.match(graded, /style="color:#22c55e">1:23/);
  assert.match(graded, /style="color:#facc15">1:40/);
});

test("recuerda la vista del calendario y avisa si no puede guardarla", () => {
  const app = setup();
  const code = html.slice(html.indexOf("  function loadWorkoutCalendarPreference("), html.indexOf("  function getActiveTestIds("));
  const storage = {};
  app.context.localStorage = {
    getItem: key => storage[key] ?? null,
    setItem: (key, value) => { storage[key] = value; }
  };
  app.context.console.warn = () => {};
  app.context.calConfig = { mode: "workout", sport: "natacion" };
  app.context.calWorkoutSummaries = false;
  app.context.renderCalendar = () => {};
  vm.runInContext(code, app.context);
  assert.equal(app.context.loadWorkoutCalendarPreference(), false);
  app.context.toggleWorkoutCalendarSummaries();
  assert.equal(app.context.loadWorkoutCalendarPreference(), true);
  app.context.calConfig.sport = "carrera";
  app.context.toggleWorkoutCalendarSummaries();
  assert.equal(app.context.loadWorkoutCalendarPreference(), false);
  app.context.calConfig.sport = "cuerda";
  app.context.toggleWorkoutCalendarSummaries();
  assert.equal(app.context.loadWorkoutCalendarPreference(), true);
  app.context.toggleWorkoutCalendarSummaries();
  assert.equal(app.context.loadWorkoutCalendarPreference(), false);

  app.context.calConfig.sport = "all";
  app.context.localStorage.setItem = () => { throw Error("blocked"); };
  app.context.toggleWorkoutCalendarSummaries();
  assert.equal(app.context.calWorkoutSummaries, true);
  assert.match(app.alerts[0], /No se pudo recordar/);
  app.context.localStorage.getItem = () => { throw Error("blocked"); };
  assert.equal(app.context.loadWorkoutCalendarPreference(), false);
});
