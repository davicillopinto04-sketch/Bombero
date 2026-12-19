const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const code = html.slice(html.indexOf("  function setAccountDetailsOpen("), html.indexOf("  function csvCell("));

test("el icono muestra y oculta los datos de cuenta y se cierra con el menú", () => {
  const details = { hidden: true };
  const toggle = {
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, callback) { this[name] = callback; }
  };
  const menu = {
    open: true,
    addEventListener(name, callback) { this[name] = callback; }
  };
  vm.runInNewContext(code, { accountUserDetails: details, accountUserToggle: toggle, accountMenu: menu });

  toggle.click();
  assert.equal(details.hidden, false);
  assert.equal(toggle["aria-expanded"], "true");
  assert.equal(toggle["aria-label"], "Ocultar cuenta");
  toggle.click();
  assert.equal(details.hidden, true);
  toggle.click();
  menu.open = false;
  menu.toggle();
  assert.equal(details.hidden, true);
  assert.equal(toggle["aria-expanded"], "false");
});
