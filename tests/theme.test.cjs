const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const startup = html.match(/<script>\s*(try \{[\s\S]*?)<\/script>/)[1];
const toggle = html.slice(html.indexOf('  const themeToggle ='), html.indexOf("</script>", html.indexOf('  const themeToggle =')));

function setup(initial, blocked = false) {
  const icon = () => ({ toggleAttribute(name, value) { this[name] = value; } });
  const elements = {
    "theme-toggle": { setAttribute(name, value) { this[name] = value; }, addEventListener(name, callback) { this.click = callback; } },
    "theme-sun": icon(),
    "theme-moon": icon()
  };
  const storage = { value: initial, getItem() { if (blocked) throw Error("blocked"); return this.value; }, setItem(key, value) { if (blocked) throw Error("blocked"); this.value = value; } };
  const alerts = [];
  const context = vm.createContext({
    localStorage: storage,
    document: { documentElement: { dataset: {} }, getElementById: id => elements[id] },
    console: { warn() {} },
    alert: message => alerts.push(message)
  });
  vm.runInContext(startup, context);
  vm.runInContext(toggle, context);
  return { context, elements, storage, alerts };
}

test("alterna el modo y recuerda la elección", () => {
  const app = setup(null);
  assert.equal(app.elements["theme-toggle"]["aria-label"], "Activar modo claro");
  app.elements["theme-toggle"].click();
  assert.equal(app.context.document.documentElement.dataset.theme, "light");
  assert.equal(app.storage.value, "light");
  assert.equal(app.elements["theme-sun"].hidden, true);
  assert.equal(app.elements["theme-moon"].hidden, false);
  assert.equal(app.elements["theme-toggle"]["aria-label"], "Activar modo oscuro");
  const reopened = setup(app.storage.value);
  assert.equal(reopened.context.document.documentElement.dataset.theme, "light");
  reopened.elements["theme-toggle"].click();
  assert.equal(reopened.storage.value, "dark");
  assert.equal(reopened.elements["theme-sun"].hidden, false);
});

test("si no puede guardar la preferencia avisa sin impedir cambiar el modo", () => {
  const app = setup(null, true);
  app.elements["theme-toggle"].click();
  assert.equal(app.context.document.documentElement.dataset.theme, "light");
  assert.equal(app.alerts.length, 1);
});
