type Report = { header: string[]; rows: string[][]; totals: Record<string, number>; asOf: string };
export function exportCsv(rows: string[][], filename: string) {
  const csv = rows
    .map((row) =>
      row
        .map((cell) => {
          const value = cell.replaceAll('"', '""');
          return '"' + (/^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'" : "") + value + '"';
        })
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function liquidationReport(room: string, report: Report, preview: Window | null) {
  const { header, rows, totals, asOf } = report;
  const labels: Record<string, string> = {
    expenses: "Expenses",
    owed: "Assigned to others",
    verified: "Verified",
    pending: "Pending",
    rejected: "Rejected",
    outstanding: "Outstanding",
    contributions: "Contributions (separate)",
  };
  const summary = Object.entries(labels).map(([key, label]) => [label, totals[key].toFixed(2)]);
  const title = "Liquidation · " + room;
  const note = "Only verified repayments reduce outstanding shares. Contributions are recorded separately.";
  if (!preview) {
    const line = (cells: string[]) => header.map((_, i) => cells[i] ?? "");
    exportCsv(
      [
        line([title, asOf]),
        line([note]),
        ...summary.map(([label, value]) => line(["Total", asOf, "", label, "", "", value])),
        header,
        ...rows,
      ],
      "ambagup-liquidation.csv",
    );
    return;
  }
  const doc = preview.document;
  doc.title = title;
  doc.body.replaceChildren();
  const add = (tag: string, text: string, parent: HTMLElement = doc.body) => {
    const el = doc.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  add(
    "style",
    "body{font:14px/1.45 system-ui;color:#141b14;margin:4%;overflow-wrap:anywhere}article{border-top:1px solid #999;break-inside:avoid;padding:8px 0}h2{font-size:15px;margin:0}button{padding:10px 16px}small{display:block;color:#444}@media print{button{display:none}body{margin:0;font-size:10pt}}",
    doc.head,
  );
  add("h1", title);
  add("p", "As of " + asOf + " · PHP");
  add("p", note);
  add("button", "Print or save as PDF").onclick = () => preview.print();
  for (const [label, value] of summary) add("div", label + " · PHP " + value);
  add("h2", "Ledger");
  if (!rows.length) add("p", "No entries.");
  for (const row of rows) {
    const entry = add("article", "");
    add("b", row[0] + " · " + row[1], entry);
    const fields = row.map((v, i) => (v ? header[i] + " · " + v : ""));
    add("div", fields.slice(3, 12).filter(Boolean).join(" | "), entry);
    add("small", [fields[2], fields[12]].filter(Boolean).join(" | "), entry);
  }
}
