import test from "node:test";
import assert from "node:assert/strict";
import { csvRows } from "../web/export.js";
test("CSV preserves Ukrainian text and quotes while preventing spreadsheet formulas", () => {
  const csv = csvRows([
    ["Синтетичний предмет", "12"],
    ['"цитата"', "=synthetic()"],
    ["+38000000000", "multi\nline"],
  ]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("Синтетичний предмет"));
  assert.ok(csv.includes('""цитата""'));
  assert.ok(csv.includes("'=synthetic()"));
  assert.ok(csv.includes("'+38000000000"));
  assert.ok(csv.includes("multi line"));
});
