const test = require("node:test");
const assert = require("node:assert/strict");
const { simplify, roomSummary } = require("../dist/services/settlement");
test("minimum transfers handles a largest-first counterexample and zero balances", () => {
  const plan = simplify({ a: -800, b: -700, c: -500, d: 1200, e: 800, f: 0 });
  assert.equal(plan.transfers.length, 3);
  assert.equal(plan.minimum, true);
  const net = { a: -800, b: -700, c: -500, d: 1200, e: 800 };
  for (const { from, to, amount } of plan.transfers) {
    net[from] += Math.round(amount * 100);
    net[to] -= Math.round(amount * 100);
  }
  assert.deepEqual(Object.values(net), [0, 0, 0, 0, 0]);
  assert.equal(simplify({ a: 100, b: -90 }), null);
  assert.equal(
    simplify(Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, i % 2 ? 1 : -1]))).minimum,
    false,
  );
});
test("no badges for pending payments or empty rooms, verified evidence earns badges", () => {
  const bill = {
    id: "x",
    title: "Bus",
    paid_by: "a",
    total_amount: 10.02,
    splits: { a: 0, b: 10.02 },
    created_at: "2026-01-01T00:00:00Z",
  };
  const paid = {
    expense_id: "x",
    user_id: "b",
    amount: 10.02,
    created_at: "2026-01-01T01:00:00Z",
    verified_by: "a",
    status: "verified",
  };
  const members = [{ id: "a" }, { id: "b" }];
  const view = (bills, rows) => roomSummary({ members, bills, rows }, "b");
  assert.deepEqual(view([], []).badges.b, []);
  assert.deepEqual(view([bill], [{ ...paid, status: "pending" }]).badges.b, []);
  assert.deepEqual(view([bill], [paid]).badges.b, ["Early Bird Payer", "100% Settled"]);
  assert.deepEqual(view([bill], [{ ...paid, created_at: "2026-01-03T00:00:00Z" }]).badges.b, [
    "100% Settled",
  ]);
  assert.equal(view([bill], [paid, paid]).plan, null);
  assert.equal(view([bill], [{ ...paid, verified_by: null }]).plan, null);
  assert.equal(view([bill], []).cards[0].due, 10.02);
  assert.equal(view([bill], [paid]).cards[0].due, 0);
  const full = view(
    [1, 2, 3].map((id) => ({ ...bill, id: String(id) })),
    [1, 2, 3].map((id) => ({ ...paid, expense_id: String(id) })),
  );
  assert.deepEqual(full.badges.a, ["Treasurer MVP"]);
  assert.equal(full.bills, undefined);
  assert.equal(full.rows, undefined);
});

test("netting a chain does not replace the original payee", () => {
  const members = ["a", "b", "c"].map((id) => ({ id }));
  const bill = (id, payer, debtor) => ({
    id,
    title: id,
    paid_by: payer,
    total_amount: 100,
    splits: { [debtor]: 100 },
  });
  const result = roomSummary(
    { members, bills: [bill("first", "b", "a"), bill("second", "c", "b")], rows: [] },
    "a",
  );
  assert.deepEqual(result.plan.transfers, [{ from: "a", to: "c", amount: 100 }]);
  assert.deepEqual(result.dues, [{ id: "first", title: "first", payer: "b", due: 100 }]);
  assert.equal(result.cards[0].payer, "b");
  assert.equal(result.cards[0].due, 100);
  const reciprocal = roomSummary(
    { members, bills: [bill("one", "a", "b"), bill("two", "b", "a")], rows: [] },
    "a",
  );
  assert.deepEqual(reciprocal.plan.transfers, []);
  assert.equal(reciprocal.cards[1].due, 100);
  assert.deepEqual(reciprocal.badges.a, []);
});
