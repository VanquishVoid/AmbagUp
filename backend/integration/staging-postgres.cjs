const test = require("node:test");
const assert = require("node:assert/strict");
const { Client } = require("pg");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");

test("all migrations support staging column types and server-only access", async (t) => {
  assert.equal(process.env.PGHOST, "127.0.0.1");
  const database = "ambag_stage_" + Date.now();
  const admin = new Client({ database: "postgres" });
  await admin.connect();
  const client = new Client({ database });
  let created = false;
  t.after(async () => {
    try {
      await client.end();
      if (created) await admin.query("drop database " + database);
    } finally {
      await admin.end();
    }
  });
  await admin.query("create database " + database);
  created = true;
  await client.connect();
  const query = (sql, args) => client.query(sql, args).then(result => result.rows);
  const schema = readFileSync(join(__dirname, "local-schema.sql"), "utf8")
    .replace(/(create table (?:room_members|expenses|payments|messages)\(id )text primary key default gen_random_uuid\(\)::text/g, "$1uuid primary key default gen_random_uuid()")
    .replace("expense_id text", "expense_id uuid")
    .replace("expense_date date", "expense_date text");
  await query(schema);
  await query("alter table messages alter column metadata set not null");
  const types = await query(`
    select table_name, column_name, data_type from information_schema.columns
    where table_schema='public' and (
      (table_name in ('messages','expenses','payments','room_members') and column_name='id')
      or (table_name='payments' and column_name='expense_id')
      or (table_name='expenses' and column_name='expense_date'))
  `);
  assert.equal(types.length, 6);
  for (const column of types) {
    assert.equal(column.data_type, column.column_name === "expense_date" ? "text" : "uuid");
  }
  await query("revoke all on all tables in schema public from service_role");
  await query("create table password_resets(id uuid primary key)");
  await query("create table polls(id uuid primary key)");
  await query("grant all on all tables in schema public to anon, authenticated");
  await query("grant select(email) on users to authenticated");
  await query("alter default privileges in schema public grant all on tables to anon, authenticated");
  await query("alter default privileges in schema public grant execute on functions to anon, authenticated");
  const dir = join(__dirname, "../../supabase/migrations");
  for (const file of readdirSync(dir).filter(name => name.endsWith(".sql")).sort()) {
    await query(readFileSync(join(dir, file), "utf8"));
  }
  const audit = readFileSync(join(dir, "../verify-staging.sql"), "utf8");
  assert.deepEqual(await query(audit), []);
  await query("begin");
  await query("grant select(email) on users to anon");
  await query("revoke execute on function liquidation(text,text) from service_role");
  await query("alter table payments disable trigger payment_evidence");
  assert.deepEqual((await query(audit)).map(row => row.object_name).sort(),
    ["liquidation(text,text)", "payment_evidence", "users"]);
  await query("rollback");
  await query("begin");
  await query("create or replace trigger payment_evidence before insert on payments for each row execute function payment_evidence()");
  assert.deepEqual((await query(audit)).map(row => row.object_name), ["payment_evidence"]);
  await query("rollback");
  for (const table of ["users","rooms","room_members","payments","expenses","messages","password_resets","polls"]) {
    const [{ read, write, edit, remove, rls }] = await query(`
      select has_table_privilege('service_role',oid,'SELECT') as read,
             has_table_privilege('service_role',oid,'INSERT') as write,
             has_table_privilege('service_role',oid,'UPDATE') as edit,
             has_table_privilege('service_role',oid,'DELETE') as remove,
             relrowsecurity as rls
      from pg_class where oid=$1::regclass
    `, [table]);
    assert.ok(read && write && edit && rls, table);
    assert.equal(remove, table === "password_resets", table);
  }
  await query("set role service_role");
  await query("delete from password_resets");
  await query("insert into users(id,name,email) values ('a','A','a'),('b','B','b')");
  const [{ room }] = await query("select create_group('a','Trip','beach','pool',100) room");
  await query("select join_group('b',$1)", [room.invite_code]);
  const send = "select room_activity($1,$2,'Hello','00000000-0000-4000-8000-000000000001') as feed";
  assert.deepEqual(await query(send, [room.id, "outsider"]), [{ feed: null }]);
  await query(send, [room.id, "b"]);
  await query(send, [room.id, "b"]);
  assert.deepEqual(await query("select metadata from messages"), [{ metadata: {} }]);
  for (const date of [null, "", "2026-10-01"]) {
    await query("insert into expenses(room_id,title,total_amount,paid_by,created_by,expense_date,created_at) values ($1,'Trip',600,'a','a',$2,'2026-11-01 18:00Z')", [room.id,date]);
  }
  const reports = "select ledger_export($1,$2) ledger, liquidation($1,$2) report";
  const [{ ledger, report }] = await query(reports, [room.id, "a"]);
  for (const rows of [ledger, report.bills]) {
    assert.deepEqual(rows.map(row => row.date).sort(), ["2026-10-01","2026-11-02","2026-11-02"]);
  }
  assert.deepEqual(await query(reports, [room.id, "b"]), [{ ledger: null, report: null }]);
  await query("reset role");
  for (const role of ["anon", "authenticated"]) {
    assert.deepEqual(await query("select tablename from pg_tables where schemaname='public' and (has_table_privilege($1,format('%I.%I',schemaname,tablename),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege($1,format('%I.%I',schemaname,tablename),'SELECT,INSERT,UPDATE,REFERENCES'))", [role]), []);
    assert.deepEqual(await query("select proname from pg_proc where pronamespace='public'::regnamespace and has_function_privilege($1,oid,'EXECUTE')", [role]), []);
    await query("set role " + role);
    await assert.rejects(query("select email from users limit 0"), { code: "42501" });
    await assert.rejects(query(reports, [room.id, "a"]), { code: "42501" });
    await query("reset role");
  }
});
