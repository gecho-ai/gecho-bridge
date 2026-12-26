const test = require("node:test");
const assert = require("node:assert/strict");
const { buildResultFileName } = require("../result-file-name");

const safe = (name) => String(name).replace(/[/:]/g, "_");

test("result files for different countries do not overwrite each other", () => {
  const name = (country) => buildResultFileName("falabella_search", { query: "licuadora", country }, safe);
  assert.equal(name("PE"), "falabella_search_licuadora_PE_results.json");
  assert.notEqual(name("PE"), name("CO"));
});

test("names without a country stay as they were", () => {
  assert.equal(buildResultFileName("tiki_search", { query: "a/b" }, safe), "tiki_search_a_b_results.json");
  assert.equal(buildResultFileName("list_tabs", {}, safe), "list_tabs_results.json");
});
