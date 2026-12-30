// Run only against a disposable local PostgreSQL cluster. See README.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { balance } = require("../dist/services/balance");
const { Client, Pool } = require("pg");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

test("concurrent reviews cannot overpay a share or credit it twice", async (t) => {
  assert.equal(process.env.PGHOST, "127.0.0.1");
  const db = "ambag_test_" + Date.now();
  const admin = new Client({ database: "postgres" });
  await admin.connect();

  await admin.query("CREATE DATABASE " + db);
  const pool = new Pool({ database: db });
  t.after(async () => {
    await pool.end();
    try {
      await admin.query("DROP DATABASE " + db);
    } finally {
      await admin.end();
    }
  });
  await pool.query(`
    create table rooms(id text primary key, created_by text);
    create table room_members(room_id text, user_id text, role text);
    create table expenses(id text primary key, room_id text, paid_by text, total_amount numeric, splits jsonb);
    create table payments(id text primary key, room_id text, expense_id text, user_id text,
      amount numeric, status text default 'pending', verified_by text, verified_at timestamptz, rejection_reason text);
    insert into rooms values ('r','owner');
    insert into room_members values ('r','a','member'), ('r','b','treasurer'), ('r','t','treasurer');
    insert into expenses values ('bill','r','owner',600,'{"owner":200,"a":200,"b":200}');
    insert into payments(id,room_id,expense_id,user_id,amount) values
      ('p1','r','bill','a',200),('p2','r','bill','a',200),('p3','r','bill','b',200);
    grant usage on schema public to service_role, anon, authenticated;
    grant insert, update, delete on payments to anon, authenticated;
    grant select, update on all tables in schema public to service_role;
  `);
  const migration = readFileSync(
    join(__dirname, "../../supabase/migrations/20261230000100_review_repayment.sql"),
    "utf8",
  );
  await pool.query(migration);
  for (const role of ["anon", "authenticated"]) {
    const client = await pool.connect();
    try {
      await client.query("set role " + role);
      await assert.rejects(client.query("select public.review_repayment('p1','t','approve',null)"), {
        code: "42501",
      });
      await assert.rejects(client.query("update payments set status='verified'"), { code: "42501" });
    } finally {
      client.release(true);
    }
  }
  const review = async (id, user = "t", decision = "approve", reason = null) => {
    const client = await pool.connect();
    try {
      await client.query("set role service_role");
      const result = await client.query("select public.review_repayment($1,$2,$3,$4) as result", [
        id,
        user,
        decision,
        reason,
      ]);
      return result.rows[0].result;
    } finally {
      client.release(true);
    }
  };
  const credit = async () => {
    // Re-read committed rows as JSON, like PostgREST, on a fresh connection.
    const reader = new Client({ database: db });
    await reader.connect();
    try {
      const { rows } = await reader.query(
        "select (select json_agg(e) from expenses e) expenses, (select json_agg(p) from payments p) payments",
      );
      return balance("owner", rows[0].expenses, rows[0].payments);
    } finally {
      await reader.end();
    }
  };
  assert.equal(await credit(), 400);
  assert.equal((await review("p1", "outsider")).error, "FORBIDDEN_ROOM_ACCESS");
  assert.equal((await review("p3", "a")).error, "FORBIDDEN_TREASURER_ONLY");
  assert.equal((await review("p3", "b")).error, "FORBIDDEN_SELF_APPROVAL");
  assert.equal((await review("p1", "t", "reject", " ")).error, "REJECTION_REASON_REQUIRED");
  assert.equal(await credit(), 400);
  await pool.query("delete from room_members where user_id='a'");
  assert.equal((await review("p1")).error, "FORBIDDEN_ROOM_ACCESS");
  await pool.query("insert into room_members values ('r','a','member')");
  // Force overlap: neither approval can finish until both are waiting for this expense.
  const gate = await pool.connect();
  await gate.query("begin");
  await gate.query("select id from expenses where id='bill' for update");
  const competing = Promise.all([review("p1"), review("p2")]);
  let waiting = 0;
  try {
    for (let i = 0; i < 100 && waiting < 2; i++) {
      const locks = await pool.query(
        "select count(*) from pg_stat_activity where datname=current_database() and cardinality(pg_blocking_pids(pid))>0",
      );
      waiting = Number(locks.rows[0].count);
      if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 20));
    }
  } finally {
    await gate.query("rollback");
    gate.release(true);
  }
  const results = await competing;
  assert.equal(waiting, 2, "both approvals must contend on the same expense");
  const winner = results.find((r) => r.payment)?.payment;
  assert.equal(winner?.status, "verified");
  assert.equal(results.find((r) => r.error)?.error, "INVALID_SHARE");
  assert.equal((await review(winner.id)).error, "ALREADY_REVIEWED");
  assert.equal(await credit(), 200);
  const loser = winner.id === "p1" ? "p2" : "p1";
  assert.equal((await review(loser, "t", "reject", "Duplicate")).payment.status, "rejected");
  assert.equal((await review("p3", "owner")).payment.status, "verified");
  assert.equal(await credit(), 0);
});
