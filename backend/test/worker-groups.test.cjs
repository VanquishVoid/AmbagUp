const { test } = require("node:test");
const assert = require("node:assert/strict");
const worker = require("../dist/worker").default;
process.env.AUTH_SECRET = "isolated-worker-test";
const { signSessionToken } = require("../dist/utils/authCrypto");

test("Worker creates a group, reloads it and reports a failed transaction", async t => {
  const env = {
    AUTH_SECRET: process.env.AUTH_SECRET, SUPABASE_URL: "https://example.invalid",
    SUPABASE_SECRET_KEY: "test-only",
  };
  const user = { id: "alice", name: "Alice", email: "a@example.invalid", provider: "local" };
  const token = signSessionToken({ ...user, sub: user.id });
  const rows = { users: [user], rooms: [], room_members: [], expenses: [], payments: [] };
  let fail = false, partial = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.hostname, "example.invalid");
    const table = parsed.pathname.split("/").pop();
    if (options.method === "POST") {
      assert.equal(table, "create_group");
      if (fail) return new Response(null, { status: 503 });
      const args = JSON.parse(options.body);
      const room = { id:"one", created_by:args.p_user, name:args.p_name, target_amount:args.p_goal, invite_code:"ABCDEF" };
      rows.rooms.push(room);
      rows.room_members.push({ room_id:room.id, user_id:room.created_by, role:"owner" });
      return Response.json(room);
    }
    const found = rows[table].filter(row => [...parsed.searchParams].every(
      ([key, value]) => !value.startsWith("eq.") || "eq." + row[key] === value
    ));
    return Response.json(found,{ headers: { "Content-Range": "0-0/" + (found.length + Number(partial && table==="expenses")) } });
  });
  const submit = (authorized = true) => worker.fetch(new Request("https://app.invalid/api/groups", {
    method: "POST", headers: authorized ? { Authorization: "Bearer " + token } : {},
    body: JSON.stringify({ name: "Cebu", biome: "beach", target_amount: 750.50, created_by: "other" }),
  }), env);
  assert.equal((await submit(false)).status, 401);
  const response = await submit();
  assert.equal(response.status, 201);
  const { group } = await response.json();
  assert.equal(rows.rooms[0].created_by, user.id);
  assert.deepEqual(rows.room_members, [{ user_id: user.id, room_id: group.id, role: "owner" }]);
  const dashboard = await worker.fetch(new Request("https://app.invalid/api/dashboard", {
    headers: { Authorization: "Bearer " + token },
  }), env);
  const result = await dashboard.json();
  assert.equal(result.groups[0].id, group.id);
  assert.equal(result.groups[0].target_amount, 750.50);
  assert.equal(result.groups[0].members, 1);
  partial = true;
  const truncated = await worker.fetch(new Request("https://app.invalid/api/dashboard", {
    headers: { Authorization: "Bearer " + token },
  }), env);
  assert.equal(truncated.status,503);
  partial = false;
  fail = true;
  assert.equal((await submit()).status, 503);
  assert.deepEqual(rows.rooms.map(row => row.id), [group.id]);
});
