const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
process.env.SUPABASE_URL = "";
process.env.AUTH_SECRET = "test-only";
const auth = require("../dist/routes/auth").default;
const { googleFlow } = require("../dist/routes/google");
const dashboard = require("../dist/routes/dashboard").default;
const { createGroup } = require("../dist/routes/dashboard");
const { userRepository } = require("../dist/repositories/userRepository");

test("registration, duplicate, login, dashboard and storage outage", async t => {
  const server = express().use(express.json()).use("/auth", auth).get("/dashboard", dashboard)
    .post("/groups", createGroup).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const post = path => fetch(base + "/auth/" + path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({email:" test@example.invalid ", name:"Tester", password:"only-a-test"}),
  });
  const created = await post("register");
  assert.equal(created.status, 201);
  assert.equal((await created.json()).user.passwordHash, undefined);
  assert.equal((await post("register")).status, 409);
  const login = await post("login");
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const result = await fetch(base + "/dashboard", { headers: { Authorization: "Bearer " + token } });
  assert.deepEqual(await result.json(), {name:"Tester", groups:[]});
  const create = (goal, bearer = token) => fetch(base + "/groups", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + bearer },
    body: JSON.stringify({ name: " Trip ", biome: "beach", target_amount: goal, created_by: "other" }),
  });
  assert.equal((await create(500, "")).status, 401);
  assert.equal((await create(-1)).status, 400);
  assert.equal((await create(1.234)).status, 400);
  const saved = await create(500);
  assert.equal(saved.status, 201);
  const { group } = await saved.json();
  assert.equal(group.name, "Trip");
  assert.equal(group.members, 1);
  const reloaded = await fetch(base + "/dashboard", { headers: { Authorization: "Bearer " + token } });
  assert.deepEqual((await reloaded.json()).groups, [group]);
  t.mock.method(userRepository, "findByEmail", async () => { throw Error("database unavailable"); });
  assert.equal((await post("register")).status, 503);
});

test("Google PKCE challenge belongs to this browser flow only", async () => {
  const flow = googleFlow("https://example.supabase.co", "test");
  const { data } = await flow.auth.signInWithOAuth({provider:"google",options:{skipBrowserRedirect:true}});
  const challenge = new URL(data.url).searchParams.get("code_challenge");
  assert.match(flow.verifier(), /^[a-zA-Z0-9._~-]{43,128}$/);
  assert.equal(challenge, require("node:crypto").createHash("sha256").update(flow.verifier()).digest("base64url"));
  assert.equal(googleFlow("https://example.supabase.co", "test").verifier(), undefined);
});
