// Run only against the isolated AmbagUp preview. Provider traffic requires --live or --live-proof.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { chromium } = require("playwright");
const sharp = require(require.resolve("sharp", { paths: [path.resolve(__dirname, "../../frontend")] }));
const proofOnly = process.argv.includes("--live-proof");
const live = proofOnly || process.argv.includes("--live");
const workerFirst = process.argv.includes("--worker");
const origin = process.env.CHECK_PRODUCTION === "1" ? "http://127.0.0.1:3013" : "http://127.0.0.1:3012";
const network = global.fetch;
const button = (p, name) => p.getByRole("button", { name, exact: true });
const drafts = {
  receipt: {
    isReceipt: true,
    merchant: "Orchid Test Cafe",
    date: "2026-12-20",
    receiptNumber: "TEST-123",
    currency: "PHP",
    items: [
      { name: "Noodles", quantity: 2, unitPrice: 240, subtotal: 480 },
      { name: "Tea", quantity: 2, unitPrice: 60, subtotal: 120 },
    ],
    subtotal: 600,
    tax: 30,
    discount: 30,
    serviceCharge: 0,
    additionalFees: 0,
    total: 603,
    confidence: "medium",
    uncertainFields: ["total"],
    warnings: ["Check the total."],
  },
  proof: {
    isPaymentProof: true,
    payerName: "Sam Test",
    recipientName: "Alex Test",
    amount: 300,
    currency: "PHP",
    paymentMethod: "Bank Transfer",
    date: "2026-12-20",
    time: "14:15",
    referenceNumber: "TEST9008",
    transactionStatus: "Successful",
    confidence: "medium",
    uncertainFields: ["referenceNumber"],
    warnings: [],
  },
};
async function image(lines) {
  const markup = lines
    .map(
      (line, i) =>
        '<text x="48" y="' +
        (70 + 56 * i) +
        '" font-family="Arial" font-size="32" fill="black">' +
        line +
        "</text>",
    )
    .join("");
  return sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="820" height="' +
        (lines.length * 56 + 60) +
        '"><rect width="100%" height="100%" fill="white"/>' +
        markup +
        "</svg>",
    ),
  )
    .png()
    .toBuffer();
}
async function main() {
  assert.equal(process.env.LOCAL_FIXTURE, "1");
  assert.equal(process.env.PGDATABASE, "ambag_mvp");
  assert.equal(process.env.PGHOST, "127.0.0.1");
  const health = await network(origin + "/api/health", { redirect: "error" });
  assert((await health.json()).localFixture, "Expected disposable local preview");
  const files = {
    receipt: await image([
      "ORCHID TEST CAFE",
      "SALES RECEIPT   TEST-123",
      "2026-12-20   14:00",
      "Noodles    2 x PHP 240.00    480.00",
      "Tea           2 x PHP 60.00      120.00",
      ...(workerFirst
        ? ["Personal pen   1 x PHP 20.00    20.00", "Subtotal  PHP 620.00"]
        : ["Subtotal  PHP 600.00"]),
      "Tax         PHP 30.00",
      "Discount PHP 30.00",
      workerFirst ? "TOTAL PHP 620.00" : "TOTAL PHP 600.00",
      "SYNTHETIC TEST ONLY",
    ]),
    proof: await image([
      "TEST BANK",
      "Bank Transfer",
      "Successful",
      "PHP 300.00",
      "From: Sam Test",
      "To: Alex Test",
      "2026-12-20   14:15",
      "Reference number: TEST9001",
      "SIMULATION ONLY - NO REAL TRANSFER",
    ]),
  };
  if (workerFirst) {
    drafts.receipt.items.push({ name: "Personal pen", quantity: 1, unitPrice: 20, subtotal: 20 });
    drafts.receipt.total = drafts.receipt.subtotal = 620;
  }
  const pool = require("./fixture.cjs");
  const local = global.fetch;
  const responses = new Map();
  let phase = "deny",
    calls = 0,
    providerAttempts = 0;
  global.fetch = async (input, init) => {
    const url = new URL(input.url || input);
    if (url.origin !== "https://generativelanguage.googleapis.com") return local(input, init);
    const req = new Request(input, init);
    if (url.searchParams.has("key") || !req.headers.has("x-goog-api-key"))
      throw Error("Unsafe provider credentials");
    providerAttempts++;
    assert(req.method === "POST" && /^\/v1beta\/models\/[\w.-]+:generateContent$/.test(url.pathname));
    const body = await req.clone().json();
    const parts = body.contents[0].parts;
    const kind = Object.keys(files).find((k) =>
      parts.some((p) => p.inlineData?.data === files[k].toString("base64")),
    );
    assert(
      kind &&
        parts.length === 2 &&
        body.contents.length === 1 &&
        parts.some((p) => typeof p.text === "string"),
      "Unexpected provider input",
    );
    if (phase === "deny") throw Error("Unexpected inference");
    if (!live && (phase === "invalid" || phase === "foreign")) {
      assert.equal(kind, "proof");
      const draft = phase === "invalid" ? { isPaymentProof: false } : { ...drafts.proof, currency: "USD" };
      return Response.json({
        candidates: [
          { content: { role: "model", parts: [{ text: JSON.stringify(draft) }] }, finishReason: "STOP" },
        ],
      });
    }
    if (phase === "replay") {
      assert(responses.has(kind));
      return Response.json(responses.get(kind));
    }
    assert.equal(phase, kind);
    assert(!responses.has(kind) && ++calls <= 4, "Inference limit");
    let result;
    if (live && (!proofOnly || kind === "proof")) {
      const response = await network(req, { redirect: "error", signal: AbortSignal.timeout(24000) });
      console.log(kind, url.pathname.split("/").pop().split(":")[0], response.status);
      if (!response.ok) return response;
      result = await response.json();
    } else {
      result = {
        candidates: [
          {
            content: { role: "model", parts: [{ text: JSON.stringify(drafts[kind]) }] },
            finishReason: "STOP",
          },
        ],
      };
    }
    responses.set(kind, result);
    return Response.json(result);
  };
  for (const suffix of ["", "?key=dummy"]) {
    await assert.rejects(
      global.fetch("https://generativelanguage.googleapis.com/v1beta/models/test:generateContent" + suffix, {
        method: "POST",
        headers: suffix ? { "x-goog-api-key": "dummy" } : {},
      }),
      /Unsafe provider credentials/,
    );
  }
  assert.equal(providerAttempts, 0);
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  let server;
  try {
    const config = live ? require("dotenv").parse(fs.readFileSync(path.join(__dirname, "../.env"))) : {};
    if (live) assert(config.GEMINI_API_KEY?.trim().length > 20, "Missing local Gemini key");
    process.env.GEMINI_API_KEY = live ? config.GEMINI_API_KEY.trim() : "synthetic-offline-only";
    for (const key of ["GEMINI_MODEL", "GEMINI_FALLBACK_MODEL"])
      if (config[key]) process.env[key] = config[key];
    const express = require("express");
    const app = express();
    app.use("/api/ai", require("../dist/routes/ai").default);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const api = "http://127.0.0.1:" + server.address().port;
    const worker = require("../dist/worker").default;
    const errors = [];
    async function account(name, width) {
      const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } });
      page.setDefaultTimeout(12000);
      page.on("pageerror", (e) => errors.push(e.name));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push("console error");
      });
      page.on("response", (r) => {
        if (r.status() >= 400) errors.push(new URL(r.url()).pathname + " " + r.status());
      });
      const data = { name, email: randomUUID() + "@example.invalid", password: randomUUID() };
      const auth = await (await page.request.post(origin + "/api/auth/register", { data })).json();
      assert(auth.token);
      const { token } = await (await page.request.post(origin + "/api/auth/login", { data })).json();
      assert(token);
      await page.addInitScript((t) => localStorage.setItem("ambagup_token", t), token);
      const headers = { Authorization: "Bearer " + token };
      async function call(route, data) {
        const response = await page.request.fetch(origin + "/api" + route, {
          method: data ? "POST" : "GET",
          data,
          headers,
        });
        assert(response.ok(), route + " " + response.status());
        return response.json();
      }
      await page.route("**/api/ai/scan-*", async (route) => {
        if (workerFirst) {
          const source = route.request();
          const request = new Request(api + new URL(source.url()).pathname, {
            method: "POST",
            headers: {
              "content-type": source.headers()["content-type"],
              Authorization: headers.Authorization,
            },
            body: source.postDataBuffer(),
          });
          const result = await worker.fetch(request, process.env);
          return route.fulfill({
            status: result.status,
            contentType: "application/json",
            body: await result.text(),
          });
        }
        const response = await route.fetch({
          url: api + new URL(route.request().url()).pathname,
          timeout: 65000,
          maxRedirects: 0,
        });
        await route.fulfill({ response });
      });
      return { page, headers, call };
    }
    const owner = await account("Alex Test", 1366),
      member = await account("Sam Test", 390),
      other = await account("Other Test", 1366);
    const { room } = await owner.call("/rooms", {
      name: "Synthetic dinner",
      mode: "splitter",
      biome: "foodtrip",
    });
    await member.call("/rooms/join", { inviteCode: room.inviteCode });
    const paths = { receipt: "/api/ai/scan-receipt", proof: "/api/ai/scan-payment-proof" };
    async function scan(kind, user, useWorker) {
      const data = new FormData();
      data.append("roomId", room.id);
      data.append(kind, new Blob([files[kind]], { type: "image/png" }), kind + ".png");
      const request = new Request(api + paths[kind], { method: "POST", body: data, headers: user.headers });
      return useWorker
        ? worker.fetch(request, { ...process.env, GEMINI_API_KEY: "replay-only" })
        : network(request);
    }
    for (const kind of Object.keys(paths))
      for (const w of [false, true]) {
        assert.equal((await scan(kind, other, w)).status, 403);
        assert.equal((await scan(kind, {}, w)).status, 401);
      }
    for (const route of Object.values(paths)) {
      const oversized = new Request(api + route, {
        method: "POST",
        headers: member.headers,
        body: new Uint8Array(9 * 1024 * 1024),
      });
      assert.equal((await worker.fetch(oversized, process.env)).status, 413);
    }
    assert.equal(providerAttempts, 0);
    console.log("Both APIs denied unauthenticated and cross-room scans");
    const o = owner.page,
      m = member.page;
    const open = async (p) => {
      await p.goto(origin + "/dashboard");
      await p.locator(".groupRow").first().click({ timeout: 30000 });
    };
    const upload = async (p, label, kind) => {
      const chooser = p.waitForEvent("filechooser");
      await button(p, label).click();
      await (await chooser).setFiles({ name: kind + ".png", mimeType: "image/png", buffer: files[kind] });
    };
    async function extract(p, label, kind) {
      phase = kind;
      const response = p.waitForResponse((r) => r.url().endsWith(paths[kind]), { timeout: 65000 });
      await button(p, label).last().click();
      const res = await response;
      phase = "deny";
      const result = await res.json();
      assert(res.ok() && result.success, kind + " " + res.status() + " " + result.error?.code);
      assert(result.meta.requiresReview);
      console.log(kind, "review draft received");
      return result.data;
    }
    await open(o);
    await button(o, "Scan Receipt").click();
    await upload(o, "Browse Files", "receipt");
    const receipt = await extract(o, "Scan Receipt", "receipt");
    assert.equal(receipt.total, workerFirst ? 620 : live && !proofOnly ? 600 : 603);
    assert.equal(receipt.items.length, workerFirst ? 3 : 2);
    assert.equal(receipt.currency, "PHP");
    assert.equal((await owner.call("/dashboard")).groups[0].expenses.length, 0);
    const title = o.getByPlaceholder("e.g. Jollibee Tagaytay");
    await title.waitFor();
    assert.match(await title.inputValue(), /orchid/i);
    assert.equal(Number(await o.getByLabel("Final Total").inputValue()), receipt.total);
    await title.fill("Corrected dinner");
    await o.getByLabel("Final Total").fill("600");
    await button(o, "Confirm Expense").click();
    await o.locator(".roomLine").filter({ hasText: "Corrected dinner" }).waitFor();
    const group = (await member.call("/dashboard")).groups[0];
    assert.equal(group.expenses.length, 1);
    assert.equal(group.expenses[0].amount, 600);
    assert.equal(group.balance, -300);
    console.log("Receipt confirmed once, balance -300");
    await open(m);
    await button(m, "Settle up").click();
    await m.getByLabel("Expense to repay").selectOption(group.expenses[0].id);
    await upload(m, "Upload Proof Screenshot", "proof");
    const proof = await extract(m, "Extract with AI", "proof");
    assert.equal(proof.amount, 300);
    assert.equal(proof.referenceNumber, live ? "TEST9001" : "TEST9008");
    const list = "/payments?roomId=" + room.id;
    assert.equal((await owner.call(list)).payments.length, 0);
    const reference = m.getByPlaceholder("Ref / Trace #");
    await reference.waitFor();
    assert.equal(await reference.inputValue(), proof.referenceNumber);
    await reference.fill("TEST9001");
    await button(m, "Submit for Treasurer Review").click();
    await m.getByText("Pending Review", { exact: true }).first().waitFor();
    await button(m, "Submit manually").click();
    for (const placeholder of [
      "Sender name",
      "Receiver name",
      "Ref / Trace #",
      "GCash, Maya, BPI...",
      "0.00",
    ]) {
      if (await m.getByPlaceholder(placeholder).inputValue()) errors.push("stale " + placeholder);
    }
    const pending = (await owner.call(list)).payments;
    assert.equal(pending.length, 1);
    assert.equal(pending[0].status, "pending");
    assert.equal(pending[0].referenceNumber, "TEST9001");
    assert.equal((await member.call("/dashboard")).groups[0].balance, -300);
    await button(o, "Settle up").click();
    await button(o, "View private proof").click();
    const preview = o.getByAltText("Private repayment proof");
    await preview.waitFor();
    await preview.evaluate((img) => img.decode());
    await button(o, "Approve").click();
    await o
      .getByText(/Repayment approved/)
      .first()
      .waitFor();
    await preview.waitFor({ state: "detached" });
    const deleted = await o.request.get(origin + "/api/payments/" + pending[0].id + "/proof", {
      headers: owner.headers,
    });
    assert.equal(deleted.status(), 404);
    const report = await owner.call("/rooms/" + room.id + "/liquidation");
    assert.equal(report.totals.outstanding, 0);
    assert.equal(report.totals.verified, 300);
    assert(!JSON.stringify(report).includes("TEST9001"));
    console.log("Private proof reviewed and deleted, verified 300, outstanding 0");
    const downloading = o.waitForEvent("download");
    await o.getByRole("tab", { name: "Expenses" }).click();
    await button(o, "Liquidation · CSV").click();
    const csv = fs.readFileSync(await (await downloading).path(), "utf8");
    assert(csv.includes("Corrected dinner") && csv.includes("300.00") && !csv.includes("TEST9001"));
    phase = "replay";
    for (const [kind, user] of [
      ["receipt", owner],
      ["proof", member],
    ]) {
      const result = await scan(kind, user, !workerFirst);
      assert.equal(result.status, 200);
      const { data } = await result.json();
      assert.equal(
        kind === "receipt" ? data.total : data.amount,
        kind === "receipt" ? receipt.total : proof.amount,
      );
    }
    assert.equal(responses.size, 2);
    if (!live) {
      phase = "invalid";
      for (const w of [false, true]) {
        const refused = await scan("proof", member, w);
        assert.equal(refused.status, 422);
        assert.equal((await refused.json()).error.canUseManualEntry, true);
      }
      phase = "foreign";
      await upload(m, "Upload Proof Screenshot", "proof");
      await button(m, "Extract with AI").click();
      await m.getByText(/Check the currency and enter/).waitFor();
      assert.equal(await m.getByPlaceholder("0.00").inputValue(), "");
      await button(m, "Remove proof").click();
      await button(m, "Submit manually").click();
      assert.equal(await m.getByPlaceholder("Ref / Trace #").inputValue(), "");
      assert.equal((await owner.call(list)).payments.length, 1);
      console.log("Invalid proofs refused. Foreign amount left blank. Removed draft cleared.");
    }
    if (errors.length) console.log("regressions", errors);
    assert.deepEqual(errors, []);
    console.log(
      proofOnly ? "LIVE proof, offline receipt" : live ? "LIVE" : "OFFLINE",
      workerFirst ? "Worker scans + Express replay passed" : "Express scans + Worker replay passed",
    );
  } finally {
    if (server) {
      server.closeAllConnections();
      server.close();
    }
    await browser.close();
    await pool.end();
  }
}
main().catch((e) => {
  console.error(
    "Scan check failed",
    e.name,
    String(e.message)
      .split("\n")[0]
      .replace(/AIza[\w-]+/g, "[redacted]")
      .slice(0, 135),
    e.stack?.match(/ai-journey.cjs:\d+/)?.[0],
  );
  process.exitCode = 1;
});
