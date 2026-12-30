const { Pool, types } = require("pg");
if (process.env.PGHOST !== "127.0.0.1" || process.env.PGDATABASE !== "ambag_mvp") throw Error("local only");
if (
  process.env.LOCAL_FIXTURE !== "1" ||
  process.env.BIND_HOST !== "127.0.0.1" ||
  process.env.SUPABASE_URL !== "http://127.0.0.1:55486"
)
  throw Error("isolated test configuration required");
types.setTypeParser(1700, Number);
types.setTypeParser(1082, (value) => value);
const pool = new Pool({ options: "-c role=service_role -c statement_timeout=4000" });
const name = (n) => {
  if (!/^[a-z_]+$/.test(n)) throw Error("column");
  return '"' + n + '"';
};

global.fetch = async (input, opts = {}) => {
  const url = new URL(input.url || input);
  if (url.origin !== process.env.SUPABASE_URL) throw Error("External calls disabled in fixture");
  try {
    const t = url.pathname.split("/").pop(),
      q = url.searchParams;
    const values = [],
      param = (v) => {
        values.push(v);
        return "$" + values.length;
      };
    const b = opts.body ? JSON.parse(opts.body) : {};
    if (
      [
        "correct_expense",
        "read_payment_proof",
        "ledger_export",
        "liquidation",
        "room_payment_details",
        "set_treasurer",
        "room_activity",
        "room_update",
        "room_stream",
        "room_typing",
        "create_group",
        "join_group",
        "review_repayment",
      ].includes(t)
    ) {
      const sql =
        "select public." +
        name(t) +
        "(" +
        Object.keys(b)
          .map((k) => name(k) + "=>" + param(b[k]))
          .join(",") +
        ") result";
      return Response.json((await pool.query(sql, values)).rows[0].result);
    }
    if (!["users", "rooms", "room_members", "expenses", "payments", "messages"].includes(t))
      throw Error("table");
    const fields = (q.get("select") || "id")
      .split(",")
      .map((c) => name(c.trim()))
      .join(",");
    const cond = [];
    for (const [k, v] of q) {
      if (["select", "order", "limit"].includes(k)) continue;
      if (v.startsWith("eq.")) cond.push(name(k) + "=" + param(v.slice(3)));
      else if (v.startsWith("ilike.")) cond.push(name(k) + " ilike " + param(v.slice(6)));
      else if (v.startsWith("in.("))
        cond.push(
          name(k) +
            "=any(" +
            param(
              v
                .slice(4, -1)
                .split(",")
                .map((i) => i.replaceAll('"', "")),
            ) +
            ")",
        );
      else throw Error("filter");
    }
    const where = cond.length ? " where " + cond.join(" and ") : "";
    let sql;
    if (opts.method === "POST")
      sql =
        "insert into " +
        name(t) +
        " (" +
        Object.keys(b).map(name) +
        ") values (" +
        Object.values(b).map(param) +
        ") returning " +
        fields;
    else if (opts.method === "PATCH" && where)
      sql =
        "update " +
        name(t) +
        " set " +
        Object.keys(b).map((k) => name(k) + "=" + param(b[k])) +
        where +
        " returning " +
        fields;
    else if (opts.method === "GET") {
      sql = "select " + fields + " from " + name(t) + where;
      if (q.has("order"))
        sql +=
          " order by " +
          name(q.get("order").split(".")[0]) +
          (q.get("order").includes(".desc") ? " desc" : " asc");
      sql += " limit " + param(Number(q.get("limit") || 1000));
    } else throw Error("method");
    const r = await pool.query(sql, values);
    const single = new Headers(opts.headers).get("accept")?.includes("pgrst.object");
    return Response.json(single ? r.rows[0] || null : r.rows, {
      headers: { "content-range": "0-0/" + r.rows.length },
    });
  } catch (e) {
    console.error(url.pathname, e.code || "unsupported");
    return Response.json(
      { code: e.code, message: "fixture error" },
      { status: e.code === "23505" ? 409 : 400 },
    );
  }
};

module.exports = pool;
