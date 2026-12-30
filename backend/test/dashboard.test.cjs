const { test } = require("node:test");
const assert = require("node:assert/strict");

// Run after npm run build. Keep the suite independent of local credentials.
process.env.SUPABASE_URL = "";
process.env.AUTH_SECRET = "dashboard-test-only";
const { balance, default: dashboard } = require("../dist/routes/dashboard");
const { userRepository } = require("../dist/repositories/userRepository");
const { signSessionToken } = require("../dist/utils/authCrypto");
const db = require("../dist/lib/supabase");
const { createGroup } = require("../dist/routes/dashboard");

test("group writes bind the signed-in owner and report a failed transaction", async t => {
  const account = { id: "creator", sub: "creator", email: "creator@example.invalid" };
  t.mock.method(userRepository, "findByEmail", async () => account);
  const original = db.supabaseAdmin;
  t.after(() => { db.supabaseAdmin = original; });
  const writes = [];
  let fail = false;
  db.supabaseAdmin = { rpc(name, params) {
    writes.push([name, params]);
    return fail ? { error: { code: "failed" } } : { data: { id:"one", name:params.p_name, invite_code:"ABCDEF" } };
  } };
  const req = { get: () => "Bearer " + signSessionToken(account),
    body: { name: "Lunch", biome: "foodtrip", target_amount: 0, created_by: "other" } };
  const res = { set() {}, status(code) { this.code = code; return this; }, json(value) { this.value = value; } };
  await createGroup(req, res);
  assert.equal(res.code, 201);
  assert.deepEqual(writes[0], ["create_group", { p_user: "creator", p_name: "Lunch", p_biome: "foodtrip", p_goal: 0, p_mode: "splitter" }]);
  assert.equal(res.value.group.inviteCode,"ABCDEF");
  fail = true;
  await createGroup(req, res);
  assert.equal(res.code, 503);
  assert.equal(writes.length,2);
});

const expense = { id: "1", paid_by: "a", total_amount: 12.3, splits: { a: 6.15, b: 6.15 } };
const payment = { user_id: "b", expense_id: "1", status: "verified", amount: 5 };

test("partial payments affect both sides only after verification", () => {
  assert.equal(balance("b", [expense], []), -6.15);
  assert.equal(balance("a", [expense], [payment]), 1.15);
  assert.equal(balance("b", [expense], [payment]), -1.15);
  assert.equal(balance("b", [expense], [{ ...payment, status: "pending" }]), -6.15);
});

test("unknown splits and unlinked payments never display a settled balance", () => {
  assert.equal(balance("a", [{ ...expense, splits: {} }], []), null);
  assert.equal(balance("a", [expense], [{ ...payment, expense_id: null }]), null);
});

test("unrelated or excessive repayments require review instead of reversing the balance", () => {
  assert.equal(balance("a", [expense], [payment, payment]), null);
  assert.equal(balance("a", [expense], [{ ...payment, user_id: "other" }]), null);
  assert.equal(balance("a", [expense], [payment, { ...payment, amount: 1.15 }]), 0);
});

test("only return groups belonging to the authenticated user", async t => {
  const account = { id: "b", sub: "b", email: "b@example.com", name: "Test", provider: "local" };
  t.mock.method(userRepository, "findByEmail", async () => account);
  const rows = {
    rooms: [{ id: "one", name: "Cebu" }, { id: "other", name: "Private" }],
    room_members: [{ user_id: "b", room_id: "one" }, { user_id: "a", room_id: "other" }],
    expenses: [{ ...expense, room_id: "one" }],
    payments: [],
  };
  const original = db.supabaseAdmin;
  t.after(() => { db.supabaseAdmin = original; });
  db.supabaseAdmin = { from(table) {
    let data = rows[table];
    return {
      select() { return this; },
      order() { return this; },
      eq(key, value) { return this.in(key, [value]); },
      in(key, values) { data = data.filter(row => values.includes(row[key])); return this; },
      then(resolve) { return Promise.resolve({ data, count: data.length }).then(resolve); },
    };
  } };
  let result;
  const res = { set() {}, status(code) { this.code = code; return this; }, json(value) { result = value; } };
  await dashboard({ get: () => "Bearer " + signSessionToken(account) }, res);
  assert.deepEqual(result.groups.map(g => g.name), ["Cebu"]);
  assert.equal(result.groups[0].balance, -6.15);
  assert.equal(result.groups[0].expenses[0].splits, undefined);
});
