const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const backupCode = html.slice(html.indexOf("  function csvCell("), html.indexOf('  backupButton.addEventListener("click", downloadBackup);'));

function setup(documents, error, workouts = []) {
  const alerts = [];
  const button = { disabled: false };
  const link = { clicked: false, removed: false, click() { this.clicked = true; }, remove() { this.removed = true; } };
  let blob;
  let source;
  const context = {
    currentUser: { uid: "user" },
    backupButton: button,
    tests: { natacion: { name: "Natación 100 m" }, m2000: { name: "Carrera 2.000 m" } },
    db: { collection: name => ({ get: async options => {
      source = options.source;
      if (error) throw new Error(error);
      const list = name === "workouts" ? workouts : documents;
      return { forEach: callback => list.forEach(doc => callback({ id: doc.id, data: () => doc.mark })) };
    } }) },
    alert: message => alerts.push(message),
    Blob,
    URL: { createObjectURL: value => { blob = value; return "blob:test"; }, revokeObjectURL() {} },
    document: { createElement: () => link, body: { appendChild() {} } },
    setTimeout() {}
  };
  vm.createContext(context);
  vm.runInContext(backupCode, context);
  return { context, alerts, button, link, blob: () => blob, source: () => source };
}

test("exporta todas las marcas con precisión y CSV seguro", async () => {
  const app = setup([
    { id: "1", mark: { testId: "natacion", time: "1:23.45", date: "19/12/2026", createdAt: { toDate: () => new Date("2026-12-19T10:00:00Z") } } },
    { id: "2", mark: { testId: "m2000", time: "7:12.34", date: "18/12/2026" } },
    { id: "3", mark: { testId: '=nueva;"prueba"', time: "25.10", date: "17/12/2026" } }
  ], undefined, [
    { id: "w1", mark: { sport: "carrera", series: 4, distance: 300, date: "19/12/2026", times: "50;51;52;53" } },
    { id: "w2", mark: { sport: "cuerda", times: "12;13", rest: "", ballast: true, ballastKg: 5, date: "20/12/2026" } }
  ]);
  await app.context.downloadBackup();
  const csv = await app.blob().text();
  assert.equal(app.source(), "server");
  assert.deepEqual([...new Uint8Array(await app.blob().arrayBuffer()).slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(csv, /^"MARCAS"\r\n"Prueba";"Marca";"Fecha"/);
  assert.match(csv, /\r\n\r\n"ENTRENAMIENTOS"\r\n"Disciplina";"Fecha"/);
  assert.match(csv, /"Carrera";"19\/12\/2026";"4";"300";"";"";"50;51;52;53";"";"";"";"carrera";"w1"/);
  assert.match(csv, /"Cuerda";"20\/12\/2026";"";"";"";"";"12;13";"Sí";"5";"";"cuerda";"w2"/);
  assert.match(csv, /"Natación 100 m";"1:23\.45";"19\/12\/2026";"natacion";"1";"2026-12-19T10:00:00\.000Z"/);
  assert.match(csv, /"Carrera 2\.000 m";"7:12\.34"/);
  assert.match(csv, /"'=nueva;""prueba"""/);
  assert.equal(app.link.clicked, true);
  assert.equal(app.link.removed, true);
  assert.match(app.link.download, /^copia-seguridad-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.equal(app.button.disabled, false);
  assert.equal(app.alerts.length, 0);
});

test("errores o datos incompletos no producen una copia parcial", async () => {
  for (const app of [setup([], "Sin conexión"), setup([{ id: "1", mark: { testId: "natacion" } }])]) {
    await app.context.downloadBackup();
    assert.equal(app.link.clicked, false);
    assert.equal(app.button.disabled, false);
    assert.equal(app.alerts.length, 1);
    assert.match(app.alerts[0], /No se pudo descargar/);
  }
});

test("una colección vacía genera un CSV con cabeceras", async () => {
  const app = setup([]);
  await app.context.downloadBackup();
  const csv = await app.blob().text();
  assert.equal(csv.split("\r\n").length, 6);
  assert.equal(app.link.clicked, true);
});
