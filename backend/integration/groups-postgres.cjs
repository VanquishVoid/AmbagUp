const test = require("node:test");
const assert = require("node:assert/strict");
const { Client, Pool } = require("pg");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const sql = (path) => readFileSync(join(__dirname, path), "utf8");

test("creating a group is atomic and concurrent invite retries preserve roles", async (t) => {
  assert.equal(process.env.PGHOST, "127.0.0.1");
  const database = "ambag_rooms_" + Date.now();
  const admin = new Client({ database: "postgres" });
  await admin.connect();
  await admin.query("create database " + database);
  const pool = new Pool({ database });
  t.after(async () => {
    await pool.end();
    try {
      await admin.query("drop database " + database);
    } finally {
      await admin.end();
    }
  });
  await pool.query(sql("local-schema.sql"));
  await pool.query(sql("../../supabase/migrations/20261230000200_group_membership.sql"));
  await pool.query(sql("../../supabase/migrations/20261230000300_room_activity.sql"));
  await pool.query(sql("../../supabase/migrations/20261230000600_room_tools.sql"));
  await pool.query(sql("../../supabase/migrations/20261230000700_room_stream.sql"));
  await pool.query(sql("../../supabase/migrations/20261230000800_liquidation.sql"));
  await pool.query(sql("../../supabase/migrations/20261230000900_corrections_and_proofs.sql"));
  await pool.query(sql("../../supabase/migrations/20261230001000_proof_retries.sql"));
  await pool.query("insert into users(id,name,email) values ('a','A','a'), ('b','B','b')");
  await pool.query("alter table room_members add constraint force_failure check (user_id <> 'a')");
  const rpc = async (statement, args) => {
    const client = await pool.connect();
    try {
      await client.query("set role service_role");
      return (await client.query(statement, args)).rows[0].result;
    } finally {
      client.release(true);
    }
  };
  const create = () => rpc("select create_group('a','Trip','beach','pool',100) result");
  await assert.rejects(create(), { code: "23514" });
  assert.equal((await pool.query("select * from rooms")).rowCount, 0);
  await pool.query("alter table room_members drop constraint force_failure");
  const room = await create();
  const enter = (user, code = room.invite_code) => rpc("select join_group($1,$2) result", [user, code]);
  assert.equal(await enter("b", "INVALID"), null);
  assert.equal((await enter("a")).alreadyMember, true);
  assert.deepEqual((await Promise.all([enter("b"), enter("b")])).map((v) => v.alreadyMember).sort(), [
    false,
    true,
  ]);
  assert.deepEqual((await pool.query("select role from room_members order by user_id")).rows, [
    { role: "owner" },
    { role: "member" },
  ]);

  await pool.query(
    "insert into expenses(id,room_id,created_by,paid_by,total_amount,splits) values ('e',$1,'a','a',20,$2)",
    [room.id, { a: 10, b: 10 }],
  );
  const change = {
    revision: 0,
    title: "Fare",
    total: 30,
    mode: "equal",
    date: "2026-12-30",
    splits: { a: 15, b: 15 },
  };
  const correct = () => rpc("select correct_expense($1,'a','e',$2) result", [room.id, change]);
  const edits = await Promise.all([correct(), correct()]);
  assert.equal(edits.filter((r) => r.success).length, 1);
  assert.equal(edits.filter((r) => r.error === "stale").length, 1);
  assert.equal((await pool.query("select total_amount from expense_revisions")).rows[0].total_amount, "20");
  for (const status of ["rejected", "verified"]) {
    await pool.query(
      "insert into payments(id,room_id,expense_id,user_id,amount,status,extracted_metadata) values ($1,$2,'e','b',5,'pending',$3)",
      [status, room.id, { privateImage: "data:image/jpeg;base64,/9j/test" }],
    );
    assert.equal((await pool.query("select count(*) from pending_proofs")).rows[0].count, "1");
    assert.deepEqual(
      (await pool.query("select extracted_metadata from payments where id=$1", [status])).rows[0]
        .extracted_metadata,
      {},
    );
    await pool.query("update payments set status=$1 where id=$1", [status]);
    assert.equal((await pool.query("select count(*) from pending_proofs")).rows[0].count, "0");
  }
  const typing = (user, active) => rpc("select room_typing($1,$2,$3) result", [room.id, user, active]);
  await typing("b", true);
  assert.deepEqual((await typing("a", null)).typing, ["B"]);
  await pool.query("update typing_status set expires_at=now()-interval '1 second'");
  assert.deepEqual((await typing("a", null)).typing, []);
  const record = (requestId) =>
    rpc("select room_update($1,'a',$2) result", [
      room.id,
      {
        kind: "contribution",
        member: "b",
        requestId,
        amount: 70,
      },
    ]);
  const attempts = await Promise.all([record(crypto.randomUUID()), record(crypto.randomUUID())]);
  assert.equal(attempts.filter((r) => r.conflict).length, 1);
  assert.equal(attempts.find((r) => !r.conflict).pot, 70);
  assert.equal((await pool.query("select count(*) from room_events")).rows[0].count, "1");
  for (const role of ["anon", "authenticated"]) {
    const client = await pool.connect();
    try {
      await client.query("set role " + role);
      await assert.rejects(client.query("select room_stream($1,'a','{}')", [room.id]), { code: "42501" });
      await assert.rejects(client.query("select * from pending_proofs"), { code: "42501" });
      await assert.rejects(client.query("select * from expense_revisions"), { code: "42501" });
      await assert.rejects(client.query("select read_payment_proof('e','b')"), { code: "42501" });
      await assert.rejects(client.query("select * from payment_details"), { code: "42501" });
      await assert.rejects(client.query("select liquidation($1,'a')", [room.id]), { code: "42501" });
      await assert.rejects(client.query("select * from typing_status"), { code: "42501" });
      await assert.rejects(client.query("select * from room_events"), { code: "42501" });
      await assert.rejects(client.query("select room_update($1,'a','{}')", [room.id]), { code: "42501" });
    } finally {
      client.release(true);
    }
  }
});
