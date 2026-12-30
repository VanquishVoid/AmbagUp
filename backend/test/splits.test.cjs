const { test } = require("node:test");
const assert = require("node:assert/strict");
const { splitExpense } = require("../dist/services/splits");

test("split totals and rounding stay exact and independent of row order", () => {
  const split = (mode, shares) => splitExpense(["c", "a", "b"], 100.01, mode, shares)?.splits;
  assert.deepEqual(split("equal"), { a: 33.34, b: 33.34, c: 33.33 });
  assert.deepEqual(split("percentage", { a: 50, b: 25, c: 25 }), { a: 50.01, b: 25, c: 25 });
  assert.deepEqual(split("exact", { a: 0, b: 25, c: 75.01 }), { a: 0, b: 25, c: 75.01 });
  assert.deepEqual(
    split("itemized", [
      { member: "a", amount: 40 },
      { member: "c", amount: 60.01 },
    ]),
    { a: 40, b: 0, c: 60.01 },
  );
  assert.equal(split("percentage", { a: 50, b: 25, c: 24 }), undefined);
  assert.equal(split("itemized", [{ member: "other", amount: 100.01 }]), undefined);
  assert.equal(split("exact", { a: 0, b: 25, other: 75.01 }), undefined);
  assert.equal(split("exact", { a: -1, b: 26, c: 75.01 }), undefined);
  assert.equal(split("exact", { a: 1.001, b: 24, c: 75.009 }), undefined);
  assert.equal(split("unknown"), undefined);
});
