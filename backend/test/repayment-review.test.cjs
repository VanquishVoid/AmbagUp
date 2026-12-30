const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");

const env = {
  AUTH_SECRET: "test-only-review", SUPABASE_URL: "https://example.invalid",
  SUPABASE_SECRET_KEY: "test-only", DOTENV_CONFIG_QUIET: "true",
};
Object.assign(process.env, env);
const { signSessionToken } = require("../dist/utils/authCrypto");
const worker = require("../dist/worker").default;
const router = require("../dist/routes/payments").default;

for (const runtime of ["Express", "Worker"]) {
  test(runtime + " enforces the repayment review contract", async t => {
    const localFetch = globalThis.fetch;
    const user = { id: "t", email: "t@example.invalid", name: "Treasurer", provider: "local" };
    const payment = { id: "p", room_id: "r", expense_id: "e", user_id: "a", status: "pending", amount: 200 };
    let role = "treasurer";
    let result = { error: "INVALID_SHARE" };
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
      const parsed = new URL(url);
      assert.equal(parsed.hostname, "example.invalid");
      const table = parsed.pathname.split("/").pop();
      if (parsed.pathname === "/rest/v1/rpc/review_repayment") {
        calls.push(JSON.parse(options.body));
        return result ? Response.json(result) : new Response(null, { status: 404 });
      }
      if (table === "messages") return new Response(null, { status: 201 });
      assert.equal(options.method, "GET");
      return Response.json({
        users: [user], rooms: [{ id: "r", created_by: "owner" }],
        room_members: role ? [{ room_id: "r", role }] : [], payments: [payment],
        expenses: [{ paid_by: "owner", splits: { a: 200 } }],
      }[table]);
    });
    const server = express().use(express.json()).use("/api/payments", router).listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port + "/api/payments/p/review";
    async function check(status, code, body = { decision: "approve", reviewerId: "spoof" }, auth = true) {
      const headers = { "Content-Type": "application/json" };
      if (auth) headers.Authorization = "Bearer " + signSessionToken({ ...user, sub: user.id });
      const init = { method: "PATCH", headers, body: JSON.stringify(body) };
      const res = runtime === "Express" ? await localFetch(url, init) : await worker.fetch(new Request(url, init), env);
      const data = await res.json();
      assert.equal(res.status, status, JSON.stringify(data));
      if (code) {
        assert.equal(data.error.code, code);
        assert.equal(data.payment, undefined);
      } else {
        assert.equal(data.payment.id, "p");
        assert.equal(data.payment.status, result.payment.status);
      }
    }
    await check(401, "UNAUTHORIZED", {}, false);
    await check(400, "REJECTION_REASON_REQUIRED", { decision: "reject" });
    role = null;
    await check(403, "FORBIDDEN_ROOM_ACCESS");
    const list = "http://127.0.0.1:" + server.address().port + "/api/payments?roomId=r";
    const init = { headers: { Authorization: "Bearer " + signSessionToken({ ...user, sub: user.id }) } };
    const denied = runtime === "Express" ? await localFetch(list, init) : await worker.fetch(new Request(list, init), env);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).payments, undefined);
    role = "member";
    await check(403, "FORBIDDEN_TREASURER_ONLY");
    role = "treasurer";
    payment.user_id = "t";
    await check(403, "FORBIDDEN_SELF_APPROVAL");
    payment.user_id = "a";
    assert.equal(calls.length, 0);
    await check(409, "INVALID_SHARE");
    assert.deepEqual(calls[0], { p_payment_id: "p", p_reviewer_id: "t", p_decision: "approve", p_reason: null });
    result = { error: "ALREADY_REVIEWED" };
    await check(409, "ALREADY_REVIEWED");
    result = null;
    await check(503, "PAYMENT_REVIEW_FAILED");
    result = { payment: { ...payment, status: "verified", verified_by: "t" } };
    await check(200);
    result.payment.status = "rejected";
    await check(200, null, { decision: "reject", rejectionReason: " Duplicate " });
    assert.equal(calls.at(-1).p_reason, "Duplicate");
  });
}
