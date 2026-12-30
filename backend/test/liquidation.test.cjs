const { test } = require("node:test");
const assert = require("node:assert/strict");
const { liquidation } = require("../dist/services/liquidation");

const bill = {
  id: "1",
  paid_by: "owner",
  title: "Taxi",
  total_amount: 30.01,
  splits: { owner: 10, other: 20.01 },
};
const receipt = {
  expense_id: "1",
  user_id: "other",
  amount: 10.01,
  status: "verified",
  verified_by: "owner",
};
const report = (payments) => liquidation({ bills: [bill], members: [], payments, fund: [] });

test("liquidation separates rejected and pending amounts from partial verified credit", () => {
  const result = report([
    receipt,
    { ...receipt, status: "rejected" },
    { ...receipt, status: "pending", amount: 10 },
  ]);
  assert.deepEqual(result.totals, {
    expenses: 30.01,
    owed: 20.01,
    verified: 10.01,
    rejected: 10.01,
    pending: 10,
    outstanding: 10,
    contributions: 0,
  });
  assert(result.rows.every((row) => row.length === result.header.length));
});
test("inconsistent or oversized reports cannot produce partial totals", () => {
  assert.equal(report([receipt, receipt]), null);
  assert.equal(report([{ ...receipt, expense_id: "missing" }]), null);
  assert.equal(report([{ ...receipt, verified_by: "other" }]), null);
  assert.equal(report(Array(5001).fill(receipt)), "limit");
});
