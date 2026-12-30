// Opt-in only. Requires the isolated local fixture and a running Express API.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");

test("three accounts join, split, settle and reload while a stranger is denied", async (t) => {
  const base = "http://127.0.0.1:4012/api";
  const worker = process.env.CHECK_WORKER === "1" ? require("../dist/worker").default : null;
  if (worker) {
    Object.assign(process.env, {
      LOCAL_FIXTURE: "1",
      BIND_HOST: "127.0.0.1",
      SUPABASE_URL: "http://127.0.0.1:55486",
      SUPABASE_SECRET_KEY: "test-only",
      AUTH_SECRET: randomUUID(),
    });
    const pool = require("./fixture.cjs");
    t.after(() => pool.end());
  } else {
    const health = await (await fetch(base + "/health")).json();
    assert.equal(health.localFixture, true, "refusing to create accounts outside the disposable fixture");
  }
  const run = randomUUID();
  async function api(token, path, body, expected = 200) {
    const request = new Request(base + path, {
      method: path.endsWith("/review") ? "PATCH" : body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const response = worker ? await worker.fetch(request, process.env) : await fetch(request);
    const data = await response.json();
    assert.equal(
      response.status,
      expected,
      path + " returned " + response.status + " " + (data.error?.code ?? ""),
    );
    return data;
  }
  const [owner, a, b, stranger] = await Promise.all(
    ["Owner", "Ari", "Bea", "Other"].map(async (name) => {
      const account = { name, email: name + run + "@example.invalid", password: randomUUID() };
      await api("", "/auth/register", account, 201);
      return (await api("", "/auth/login", account)).token;
    }),
  );
  const { room } = await api(
    owner,
    "/rooms",
    { name: "Class trip", biome: "class", mode: "pool", targetAmount: 500 },
    201,
  );
  const roomId = room.id;
  const join = (token) => api(token, "/rooms/join", { inviteCode: room.inviteCode });
  assert.deepEqual((await Promise.all([join(a), join(a)])).map((r) => r.alreadyMember).sort(), [false, true]);
  await join(b);
  const read = async (token) => (await api(token, "/dashboard")).groups[0];
  assert.equal((await read(a)).members, 3);
  assert.equal(await read(stranger), undefined);
  const feed = "/rooms/" + roomId + "/activity";
  await api(stranger, feed, undefined, 403);
  const message = { text: "Dinner tonight", requestId: randomUUID(), sender: "Owner" };
  await api(stranger, feed, message, 403);
  if (worker) {
    await api(a, feed, message);
  } else {
    const { io } = require("../../frontend/node_modules/socket.io-client");
    const { once } = require("node:events");
    const connect = (token) =>
      io("http://127.0.0.1:3012", {
        auth: { token, roomId },
        transports: ["polling"],
        addTrailingSlash: false,
        reconnection: false,
        timeout: 4000,
      });
    const denied = connect(stranger);
    const [failure] = await once(denied, "connect_error", { signal: AbortSignal.timeout(6000) });
    denied.disconnect();
    assert.equal(failure.message, "Access denied");
    const listener = connect(owner);
    t.after(() => listener.disconnect());
    await once(listener, "connect", { signal: AbortSignal.timeout(6000) });
    listener.disconnect().connect();
    await once(listener, "connect", { signal: AbortSignal.timeout(6000) });
    const updated = once(listener, "room_changed", { signal: AbortSignal.timeout(6000) });
    try {
      await api(a, feed, message);
      await updated;
    } finally {
      listener.disconnect();
    }
  }
  await api(a, feed, message);
  const activity = await api(owner, feed);
  assert.equal(activity.members.length, 3);
  assert.equal(activity.messages.length, 1);
  assert.equal(activity.messages[0].name, "Ari");
  const presence = feed.replace("/activity", "/typing");
  await api(stranger, presence, { active: true }, 403);
  await api(a, presence, { active: true, text: "not sent" });
  assert.deepEqual((await api(owner, presence)).typing, ["Ari"]);
  assert.deepEqual((await api(a, presence)).typing, []);
  await api(a, presence, { active: false });
  assert.deepEqual((await api(owner, presence)).typing, []);
  const reaction = { kind: "reaction", message: activity.messages[0].id, emoji: "like", enabled: true };
  await api(stranger, feed, reaction, 403);
  await api(b, feed, { ...reaction, message: randomUUID() }, 403);
  await api(b, feed, { ...reaction, emoji: "invalid" }, 400);
  await api(b, feed, reaction);
  await api(b, feed, reaction);
  assert.deepEqual((await api(owner, feed)).reactions[0], {
    message: reaction.message,
    emoji: "like",
    count: 1,
    mine: false,
  });
  await api(b, feed, { ...reaction, enabled: false });
  assert.deepEqual((await api(owner, feed)).reactions, []);
  const contribution = {
    kind: "contribution",
    requestId: randomUUID(),
    amount: 150.25,
    member: activity.members.find((m) => m.name === "Ari").id,
  };
  await api(stranger, feed, contribution, 403);
  await api(a, feed, contribution, 403);
  await api(owner, feed, { ...contribution, amount: 0.001 }, 400);
  await Promise.all([api(owner, feed, contribution), api(owner, feed, contribution)]);
  assert.equal((await api(a, feed)).pot, 150.25);
  await api(owner, feed, { ...contribution, amount: 350, requestId: randomUUID() }, 409);
  const poll = { kind: "poll", requestId: randomUUID(), question: "Saturday?" };
  await api(a, feed, poll);
  await api(a, feed, poll);
  const vote = { kind: "vote", poll: poll.requestId, yes: true };
  await api(stranger, feed, vote, 403);
  await api(b, feed, vote);
  await api(b, feed, { ...vote, yes: false });
  const polls = (await api(owner, feed)).polls;
  assert.equal(polls.length, 1);
  assert.equal(polls[0].yes, 0);
  assert.equal(polls[0].no, 1);
  const reminder = { kind: "reminder", requestId: randomUUID() };
  await api(a, feed, reminder, 403);
  await api(owner, feed, reminder);
  await api(owner, feed, { ...reminder, requestId: randomUUID() }, 409);
  assert.equal((await api(a, feed)).messages.length, 2);
  const draft = { roomId, title: "Dinner", totalAmount: 600, date: "2026-01-02" };
  await api(stranger, "/expenses", draft, 403);
  await api(stranger, "/payments?roomId=" + roomId, undefined, 403);
  await api(a, "/expenses", { ...draft, paidBy: "spoof" }, 403);
  await api(a, "/expenses", { ...draft, splitMode: "exact", shares: { other: 600 } }, 400);
  const { expense } = await api(owner, "/expenses", draft, 201);
  assert.equal((await read(owner)).expenses[0].date, "2026-01-02");
  assert.equal((await read(owner)).expenses[0].splits, undefined);
  const changeBill = "/expenses/" + expense.id + "/correction";
  const correction = {
    ...draft,
    title: "Updated dinner",
    totalAmount: 603,
    revision: 0,
    members: activity.members.map((m) => m.id),
  };
  await api("", changeBill, correction, 401);
  await api(stranger, changeBill, correction, 403);
  await api(a, changeBill, correction, 403);
  await api(owner, changeBill, { ...correction, splitMode: "exact", shares: {} }, 400);
  await api(owner, changeBill, correction);
  assert.equal((await read(a)).balance, -201);
  assert.equal((await read(a)).expenses[0].edit, undefined);
  await api(owner, changeBill, correction, 409);
  await api(owner, changeBill, { ...correction, ...draft, revision: 1 });
  assert.equal((await read(owner)).expenses[0].edit.revision, 2);
  const ledger = "/rooms/" + roomId + "/export";
  await api(stranger, ledger, undefined, 403);
  await api(b, ledger, undefined, 403);
  assert.equal((await api(owner, ledger))[0].date, "2026-01-02");
  const report = "/rooms/" + roomId + "/liquidation";
  const details = "/rooms/" + roomId + "/payment-details";
  const target = activity.members.find((m) => m.name === "Owner").id;
  const wallet = { method: "GCash", holder: "Test Owner", number: "09123456789", bank: "", qr: "" };
  await api("", details, undefined, 401);
  await api(stranger, details, wallet, 403);
  await api(owner, details, { ...wallet, qr: "data:image/svg+xml,invalid" }, 400);
  await api(owner, details, { ...wallet, number: "a" }, 400);
  if (worker) await api(owner, details, { ...wallet, qr: "x".repeat(110000) }, 413);
  await api(owner, details, wallet);
  await api(owner, details, wallet);
  await api(a, details, { ...wallet, user: target }, 400);
  const lookup = details + "?member=" + target;
  await api(stranger, lookup, undefined, 403);
  assert.deepEqual(await api(a, lookup), [wallet]);
  await api(a, report, undefined, 403);
  await api(stranger, report, undefined, 403);
  const first = await api(owner, report);
  assert.equal(first.totals.outstanding, 400);
  assert.equal(first.totals.contributions, 150.25);
  assert(!JSON.stringify(first).includes(wallet.number));
  await api(owner, details, { method: "GCash", remove: true });
  assert.deepEqual(await api(a, lookup), []);
  for (let i = 0; i < 12; i++) {
    const denied = await api(stranger, report, undefined, i < 9 ? 403 : 429);
    assert.equal(denied.totals, undefined);
  }
  const summary = await api(a, feed);
  assert.equal(summary.plan.transfers.length, 2);
  assert.equal(summary.cards[0].due, 200);
  assert.equal(summary.cards[0].splits, undefined);
  assert.equal(summary.bills, undefined);
  assert.equal(summary.rows, undefined);
  const sharp = require(
    require.resolve("sharp", { paths: [require("node:path").resolve(__dirname, "../../frontend")] }),
  );
  const jpeg = await sharp({ create: { width: 50, height: 80, channels: 3, background: "white" } })
    .jpeg()
    .toBuffer();
  const proofImage = "data:image/jpeg;base64," + jpeg.toString("base64");
  const scan = jpeg.indexOf(Buffer.from([255, 218]));
  const truncated = Buffer.concat([
    jpeg.subarray(0, scan + 2 + jpeg.readUInt16BE(scan + 2)),
    jpeg.subarray(-2),
  ]);
  const payment = { roomId, expenseId: expense.id, amount: 200, proofImage };
  await api(
    a,
    "/payments",
    { ...payment, proofImage: "data:image/jpeg;base64," + truncated.toString("base64") },
    400,
  );
  await api(a, "/payments", { ...payment, proofImage: "data:image/svg+xml,bad" }, 400);
  await api(a, "/payments", { ...payment, proofImage: "x".repeat(91000) }, 400);
  await api(a, "/payments", { ...payment, amount: 200.01 }, 400);
  for (const [index, member] of [a, b].entries()) {
    assert.equal((await read(member)).balance, -200);
    const pending = await api(
      member,
      "/payments",
      {
        ...payment,
        referenceNumber: "private-ref",
        recipientName: "private-recipient",
        payerName: "private-payer",
        transactionTime: "14:23",
      },
      201,
    );
    await api(member, "/payments", { ...payment, proofHash: "different" }, 409);
    const list = "/payments?roomId=" + roomId;
    const row = async (token) => (await api(token, list)).payments.find((p) => p.id === pending.payment.id);
    assert.equal((await row(owner)).referenceNumber, "private-ref");
    assert.equal((await row(member)).referenceNumber, "private-ref");
    const masked = await row(member === a ? b : a);
    assert(!JSON.stringify(masked).includes("private-"));
    assert.equal(masked.transactionTime, null);
    await api(owner, changeBill, { ...correction, revision: 2 }, 409);
    assert.equal((await read(owner)).balance, 400 - index * 200);
    const pendingTotals = (await api(owner, report)).totals;
    assert.equal(pendingTotals.pending, 200);
    assert.equal(pendingTotals.outstanding, 400 - index * 200);
    const proof = "/payments/" + pending.payment.id + "/proof";
    assert.equal((await row(owner)).hasProof, true);
    assert(!JSON.stringify(await row(member)).includes(proofImage));
    assert.equal((await api(owner, proof)).image, proofImage);
    assert.equal((await api(member, proof)).image, proofImage);
    await api("", proof, undefined, 401);
    await api(stranger, proof, undefined, 404);
    await api(member === a ? b : a, proof, undefined, 404);
    const url = "/payments/" + pending.payment.id + "/review";
    await api(member, url, { decision: "approve" }, 403);
    await api(owner, url, { decision: "approve" });
    await api(owner, url, { decision: "approve" }, 409);
    await api(owner, proof, undefined, 404);
    await api(member, proof, undefined, 404);
    assert.equal((await read(member)).balance, 0);
  }
  assert.equal((await read(owner)).balance, 0);
  const cleared = await api(a, feed);
  assert.equal(cleared.plan.transfers.length, 0);
  assert.equal(cleared.cards[0].remaining, 0);
  assert.deepEqual(cleared.badges[contribution.member], ["Early Bird Payer", "100% Settled"]);
  const promote = "/rooms/" + roomId + "/treasurer";
  const change = { member: activity.members.find((m) => m.name === "Bea").id, enabled: true };
  await api(b, promote, change, 403);
  await api(owner, promote, change);
  assert.equal((await api(b, ledger)).length, 1);
  const settled = await api(b, report);
  assert.equal(settled.totals.verified, 400);
  assert.equal(settled.totals.outstanding, 0);
  assert.equal(settled.totals.expenses, 600);
  assert(!JSON.stringify(settled).includes("proof"));
  const bill = await api(a, "/expenses", { ...draft, title: "Lunch" }, 201);
  const owed = await api(owner, "/payments", { ...payment, expenseId: bill.expense.id }, 201);
  const review = "/payments/" + owed.payment.id + "/review";
  await api(owner, review, { decision: "approve" }, 403);
  await api(b, review, { decision: "approve" });
  assert.equal((await read(owner)).balance, 0);
  const rejectable = await api(b, "/payments", { ...payment, expenseId: bill.expense.id }, 201);
  const ownProof = "/payments/" + rejectable.payment.id + "/proof";
  assert.equal((await api(b, ownProof)).image, proofImage);
  await api(owner, "/payments/" + rejectable.payment.id + "/review", {
    decision: "reject",
    rejectionReason: "private-note",
  });
  await api(b, ownProof, undefined, 404);
  assert(!JSON.stringify(await api(a, "/payments?roomId=" + roomId)).includes("private-note"));
  const another = await api(owner, "/expenses", { ...draft, title: "Fare" }, 201);
  const staged = await api(a, "/payments", { ...payment, expenseId: another.expense.id }, 201);
  const revoked = "/payments/" + staged.payment.id + "/proof";
  assert.equal((await api(b, revoked)).image, proofImage);
  await api(owner, promote, { ...change, enabled: false });
  await api(b, revoked, undefined, 404);
  await api(owner, "/payments/" + staged.payment.id + "/review", {
    decision: "reject",
    rejectionReason: "retry",
  });
  await api(b, ledger, undefined, 403);
  await api(b, report, undefined, 403);
  assert.equal((await api(b, "/payments?roomId=" + roomId)).permissions.canReviewRepayments, false);
});
