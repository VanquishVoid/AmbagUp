const { test } = require("node:test");
const assert = require("node:assert/strict");
const worker = require("../dist/worker").default;
process.env.AUTH_SECRET = "isolated-worker-test";
const { signSessionToken } = require("../dist/utils/authCrypto");

test("Worker creates a group, reloads it and compensates a failed membership", async t => {
  const env = {
    AUTH_SECRET: process.env.AUTH_SECRET, SUPABASE_URL: "https://example.invalid",
    SUPABASE_SECRET_KEY: "test-only",
  };
  const user = { id: "alice", name: "Alice", email: "a@example.invalid", provider: "local" };
  const token = signSessionToken({ ...user, sub: user.id });
  const rows = { users: [user], rooms: [], room_members: [], expenses: [], payments: [] };
  let fail = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.hostname, "example.invalid");
    const table = parsed.pathname.split("/").pop();
    if (options.method === "POST") {
      if (table === "room_members" && fail) return new Response(null, { status: 503 });
      rows[table].push(JSON.parse(options.body));
      return new Response(null, { status: 201 });
    }
    if (options.method === "DELETE") {
      const id = parsed.searchParams.get("id");
      rows.rooms = rows.rooms.filter(room => "eq." + room.id !== id);
      return new Response(null, { status: 204 });
    }
    return Response.json(rows[table].filter(row => [...parsed.searchParams].every(
      ([key, value]) => !value.startsWith("eq.") || "eq." + row[key] === value
    )));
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
  fail = true;
  assert.equal((await submit()).status, 503);
  assert.deepEqual(rows.rooms.map(row => row.id), [group.id]);
});
