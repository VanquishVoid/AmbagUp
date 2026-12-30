const { chromium } = require("playwright"),
  fs = require("fs"),
  assert = require("assert/strict");
const { randomUUID } = require("crypto"),
  url = process.env.CHECK_PRODUCTION === "1" ? "http://127.0.0.1:3013" : "http://127.0.0.1:3012";
const button = (p, name) => p.getByRole("button", { name, exact: true });
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const capture = async (p, name) => {
    if (process.env.PREVIEW_CAPTURE)
      await p.screenshot({ path: require("path").join(process.env.PREVIEW_CAPTURE, name + ".png") });
  };
  try {
    const health = await (await fetch(url + "/api/health")).json();
    assert(health.localFixture);
    const errors = [];
    const pages = [];
    for (const [i, name] of ["Alex", "Sam", "Mika"].entries()) {
      const p = await browser.newPage({
        viewport: i === 1 ? { width: 390, height: 844 } : { width: 1366, height: 900 },
      });
      p.setDefaultTimeout(10000);
      p.on("pageerror", (e) => errors.push(e.message.slice(0, 70)));
      p.on("response", (r) => {
        if (r.status() >= 400) errors.push(new URL(r.url()).pathname + " " + r.status());
      });
      p.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text().slice(0, 70));
      });
      const a = { name, email: name + randomUUID() + "@example.invalid", password: randomUUID() };
      const auth = await (await p.request.post(url + "/api/auth/register", { data: a })).json();
      assert(auth.token);
      const login = await (await p.request.post(url + "/api/auth/login", { data: a })).json();
      assert(login.token);
      await p.addInitScript((token) => localStorage.setItem("ambagup_token", token), login.token);
      pages.push(p);
    }
    const [o, a, b] = pages;

    await o.goto(url + "/dashboard");
    await button(o, "New group").click();
    await o.getByLabel("Group name").fill("Dinner trip");
    await o.getByPlaceholder("No target").fill("500");
    await button(o, "Create group").click();
    await o.getByText("Share invite link or QR").click();
    assert((await o.locator(".inviteTools svg").first().boundingBox()).width >= 144);
    const qrFixture = await o.locator(".inviteTools svg").first().screenshot();
    const link = await o.getByLabel("Invitation link").inputValue();
    for (const p of [a, b]) {
      await p.goto(link);
      await button(p, "Join group").click();
      await p.getByRole("heading", { name: "Dinner trip" }).waitFor();
    }
    // Lose a committed response and retry after a reload with the same request key.
    await o.route("**/activity", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const committed = await route.fetch();
      assert(committed.ok());
      await route.fulfill({ status: 200, contentType: "application/json", body: "" });
    });
    await o.getByText("Record contribution").click();
    await o.getByLabel("Contributor").selectOption({ label: "Sam" });
    await o.getByLabel("Contribution amount").fill("125.50");
    o.once("dialog", (d) => d.accept());
    await button(o, "Save contribution").click();
    await o.getByText(/Couldn’t confirm the save/).waitFor();
    await o.unroute("**/activity");
    await o.reload();
    await o.locator(".groupRow").first().click();
    await o.getByText("Record contribution").click();
    await o.getByLabel("Contributor").selectOption({ label: "Sam" });
    await o.getByLabel("Contribution amount").fill("125.50");
    o.once("dialog", (d) => d.accept());
    await button(o, "Save contribution").click();
    await o.getByText("Contribution recorded.").waitFor();
    await a.getByText("Sam · ₱125.5", { exact: true }).waitFor({ timeout: 18000 });
    assert.equal(await a.getByText("Record contribution").count(), 0);
    await o.getByText("₱125.5 of ₱500", { exact: true }).waitFor();
    await capture(a, "mobile");
    console.log("Created and joined from both viewports");

    await a.getByRole("tab", { name: "Chat" }).click();
    await o.getByRole("tab", { name: "Chat" }).click();
    await a.getByLabel("Message", { exact: true }).fill("Dinner tonight");
    await o.getByText(/Sam is typing/).waitFor();
    assert.equal(await o.getByRole("log").count(), 1);
    await button(a, "Send").click();
    await o.getByText(/Sam is typing/).waitFor({ state: "hidden" });

    await o.getByRole("tab", { name: "Chat" }).click();
    await o.getByRole("log").getByText("Dinner tonight").waitFor({ timeout: 16000 });
    await button(o, "heart reaction, 0").click();
    await button(a, "heart reaction, 1").waitFor({ timeout: 16000 });
    await o.getByLabel("Poll question").fill("Meet Saturday?");
    await button(o, "Post poll").click();
    await button(a, "Yes · 0").click();
    await button(o, "Yes · 1").waitFor({ timeout: 16000 });
    o.once("dialog", (d) => d.accept());
    await button(o, "Remind group to settle").click();
    await a
      .getByRole("log")
      .getByText(/Friendly reminder/)
      .waitFor({ timeout: 16000 });
    console.log("Chat, contribution, poll and reminder delivered");
    await o.getByRole("tab", { name: "Expenses" }).click();
    await button(o, "Add expense").click();
    await o.getByPlaceholder("e.g. Jollibee Tagaytay").fill("Dinner draft");
    await o.getByLabel("Final Total").fill("603");
    await button(o, "Confirm Expense").click();
    await button(o, "Correct Dinner draft").click();
    await o.getByRole("heading", { name: "Correct expense" }).waitFor();
    // The dialog title renders before the effect restores the saved shares.
    await o.getByLabel("Alex · PHP").waitFor();
    for (const name of ["Alex", "Sam", "Mika"]) {
      assert.equal(Number(await o.getByLabel(name + " · PHP").inputValue()), 201);
    }
    assert.equal(await o.getByLabel("Split bill").inputValue(), "exact");
    await o.getByPlaceholder("e.g. Jollibee Tagaytay").fill("Shared dinner");
    await o.getByLabel("Final Total").fill("600");
    await o.getByLabel("Split bill").selectOption("equal");
    await capture(o, "change-expense");
    await button(o, "Save correction").click();
    await o.locator(".roomLine").filter({ hasText: "Shared dinner" }).waitFor();
    assert.equal(await o.locator(".roomLine").filter({ hasText: "Dinner draft" }).count(), 0);
    console.log("Saved bill corrected in place");
    await capture(o, "desktop");
    const download = o.waitForEvent("download");
    await button(o, "Export expenses · CSV").click();
    const csv = fs.readFileSync(await (await download).path(), "utf8");
    assert(csv.includes("600.00") && csv.match(/200.00/g)?.length === 3);
    const popup = o.waitForEvent("popup");
    await button(o, "Print expenses · PDF").click();
    const report = await popup;
    await report.getByText("Shared dinner · PHP 600.00").waitFor();
    const pdf = await report.pdf({ format: "A4" });
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    await report.close();
    await button(o.getByRole("dialog"), "Hide amounts").click();
    assert.equal(await button(o, "Export expenses · CSV").count(), 0);
    await button(o.getByRole("dialog"), "Show amounts").click();
    await o.getByText("Manage treasurers").click();
    o.once("dialog", (d) => d.accept());
    await button(o, "Make treasurer · Mika").click();
    await button(o, "Remove treasurer · Mika").waitFor();
    console.log("Expense, CSV, privacy and treasurer assignment passed");
    await button(o, "Settle up").click();
    await o.locator(".payDetails summary").click();
    const form = o.locator(".payDetails");
    for (const method of ["GCash", "Maya", "Bank"]) {
      await form.getByLabel("Payment method").selectOption(method);
      await form.getByLabel("Account holder").fill("Test Recipient");
      if (method === "Bank") {
        await form.getByLabel("Bank name").fill("Sample");
        await form.getByLabel("Account number").fill("00123456");
        await form
          .locator("input[type=file]")
          .setInputFiles({ name: "fixture.png", mimeType: "image/png", buffer: qrFixture });
        await form.getByAltText("QR preview").waitFor();
      } else await form.getByLabel("Mobile number").fill("09123456789");
      await button(o, "Save payment details").click();
      await button(o, "Copy " + method + " number").waitFor();
    }
    await o.getByRole("tab", { name: "Expenses" }).click();
    console.log("All three payment methods saved");
    for (const p of [a, b]) {
      await p.reload();
      await p.locator(".groupRow").first().click();
      await p.getByRole("tab", { name: "Chat" }).click();
      await p.locator(".chatBill summary").click();
      await p.getByText("Your remaining share · ₱200.00").waitFor();
      if (p === a) await capture(p, "mobile-chat");
      await button(p, "Repay ₱200.00").click();
      assert.match(
        await p.locator('select[aria-label="Expense to repay"] option:checked').innerText(),
        /Shared dinner/,
      );
      await p.getByText(/Your unpaid bills/).waitFor();
      await p.getByText(/Minimum transfers/).waitFor();
      const panel = p.locator(".settlement");
      await panel.scrollIntoViewIfNeeded();
      assert(
        await panel.evaluate(
          (el) =>
            getComputedStyle(el).display === "block" &&
            el.scrollWidth <= el.clientWidth &&
            parseFloat(getComputedStyle(el.querySelector(".transfer strong")).fontSize) <= 24,
        ),
      );
      await capture(p, p === a ? "mobile-dues" : "desktop-dues");
      if (p === a) {
        await p.locator(".payDetails summary").click();
        await p.locator(".payDetails select").first().selectOption({ label: "Alex" });
        await button(p, "Copy Bank number").click();
        await p.getByText("Account number copied.").waitFor();
        const qrDownload = p.waitForEvent("download");
        await p.getByText("Save QR", { exact: true }).click();
        const downloaded = await qrDownload;
        assert.equal(downloaded.suggestedFilename(), "Bank-QR.png");
        if (process.env.CHECK_QR === "1") {
          const image = require("pngjs").PNG.sync.read(fs.readFileSync(await downloaded.path()));
          const decoded = require("jsqr")(new Uint8ClampedArray(image.data), image.width, image.height);
          assert(decoded?.data === link, "Downloaded QR must decode to the original test payload");
          console.log("QR payload survived upload and download");
        }
        assert.equal(await p.locator(".payDetails form").count(), 0);
        await capture(p, "payment-test");
        await p.locator(".payDetails summary").click();
      }
      if (p === a) {
        const chooser = p.waitForEvent("filechooser", { timeout: 8000 });
        await button(p, "Upload Proof Screenshot").click();
        const proofFile = await chooser;
        await proofFile.setFiles({ name: "test.png", mimeType: "image/png", buffer: qrFixture });
        await button(p, "Enter details without AI").click();
        assert(await p.locator(".proofAttachment").evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
        await capture(p, "proof-mobile");
      } else await button(p, "Submit manually").click();
      await p.getByPlaceholder("0.00").fill("200");
      const submitting = p.waitForResponse(
        (r) => r.url().endsWith("/api/payments") && r.request().method() === "POST",
      );
      await button(p, "Submit for Treasurer Review").click();
      const submission = await submitting;
      assert.equal(submission.status(), 201, (await submission.json()).error?.code);
      await p.getByText("Pending Review", { exact: true }).first().waitFor();

      await button(o, "Settle up").click();
      if (p === a) {
        await button(o, "View private proof").click();
        const proof = o.getByAltText("Private repayment proof");
        await proof.waitFor();
        assert(
          await proof.evaluate(async (img) => {
            await img.decode();
            return img.naturalWidth >= 144;
          }),
        );
        await capture(o, "proof-owner");
        await button(o, "Reject").click();
        await o.getByPlaceholder("Enter rejection reason (required)").fill("Check amount");
        await button(o, "Confirm Reject").click();
        await o.getByText("Repayment rejected with reason recorded.").waitFor();
        await proof.waitFor({ state: "detached" });
        await p.getByText("Rejection reason: Check amount").waitFor({ timeout: 18000 });
        const again = p.waitForEvent("filechooser");
        await button(p, "Upload Proof Screenshot").click();
        await (await again).setFiles({ name: "corrected.png", mimeType: "image/png", buffer: qrFixture });
        await button(p, "Enter details without AI").click();
        await p.getByPlaceholder("0.00").fill("200");
        await button(p, "Submit for Treasurer Review").click();
        await button(o, "View private proof").waitFor({ timeout: 18000 });
        await button(o, "View private proof").click();
        await proof.waitFor();
        console.log("Rejected proof removed and replacement opened");
      }
      await button(o, "Approve").click();
      await o
        .getByText(/Repayment approved/)
        .first()
        .waitFor();
      await o.getByAltText("Private repayment proof").waitFor({ state: "detached" });
      await o.getByText("Reliability badges").click();
      await o
        .getByText(/Early Bird Payer · 100% Settled/)
        .first()
        .waitFor();
      if (p === a) await capture(o, "plan");
      await o.getByRole("tab", { name: "Expenses" }).click();
    }
    await o.reload();
    await o.locator(".groupRow").first().click();
    await o
      .locator(".roomTape")
      .getByText("Settled", { exact: false })
      .waitFor({ timeout: 3000 })
      .catch(async () => assert((await o.locator(".roomTape").innerText()).includes("Settled")));
    await button(o, "Add expense").click();
    await o.getByPlaceholder("e.g. Jollibee Tagaytay").fill("=Bus tickets");
    await o.getByLabel("Final Total").fill("100.01");
    await o.getByLabel("Split bill").selectOption("percentage");
    for (const [person, percent] of [
      ["Alex", "50"],
      ["Sam", "25"],
      ["Mika", "25"],
    ])
      await o.getByLabel(person + " · %").fill(percent);
    await button(o, "Confirm Expense").click();
    await o.locator(".roomLine").filter({ hasText: "Bus tickets" }).waitFor();
    const liquidation = o.waitForEvent("download");
    await button(o, "Liquidation · CSV").click();
    const contents = fs.readFileSync(await (await liquidation).path(), "utf8");
    assert(contents.includes("'=Bus tickets") && !contents.includes("09123456789"));
    const printing = o.waitForEvent("popup");
    await button(o, "Liquidation · PDF").click();
    const ledger = await printing;
    for (const [label, value] of [
      ["Expenses", "700.01"],
      ["Verified", "400.00"],
      ["Outstanding", "50.00"],
      ["Contributions (separate)", "125.50"],
    ]) {
      assert(contents.includes('"' + label + '","","","' + value + '"'));
      await ledger.getByText(label + " · PHP " + value, { exact: true }).waitFor();
    }
    assert.equal((await ledger.pdf({ format: "A4" })).subarray(0, 5).toString(), "%PDF-");
    await ledger.close();
    assert.match(await o.locator(".roomTape").innerText(), /50/);
    await button(o, "Settle up").click();
    await o.locator(".payDetails summary").click();
    await form.getByLabel("Payment method").selectOption("Bank");
    await form.getByAltText("QR preview").waitFor();
    await form.getByLabel("Account number").fill("00123457");
    assert.equal(await form.getByAltText("QR preview").count(), 0);
    await button(o, "Save payment details").click();
    await form.getByText("Payment details saved.").waitFor();
    assert.equal(await form.getByText("Save QR").count(), 0);
    await o.keyboard.press("Escape");
    await o.getByRole("dialog").waitFor({ state: "hidden" });
    console.log("Both approvals settled after reload, percentage split passed", errors);
    assert.deepEqual(errors, []);
  } catch (e) {
    console.error(e.message.slice(0, 400));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
