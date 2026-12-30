/**
 * Renders a crisp, Messenger-ready PNG "Resibo" Summary Card for any AmbagUp group
 * using an offscreen HTML5 Canvas (zero external libraries required).
 */

export interface SummaryCardExpense {
  title: string;
  amount: number;
  date: string;
  category?: string;
}

export interface SummaryCardInput {
  groupName: string;
  memberCount: number;
  totalSpent: number;
  goalAmount?: number;
  inviteCode?: string | null;
  expenses: SummaryCardExpense[];
}

function formatPhp(amount: number): string {
  return (
    "PHP " +
    Number(amount || 0).toLocaleString("en-PH", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

export function renderReceiptSummaryPng(input: SummaryCardInput): string {
  const topItems = input.expenses.slice(0, 8);
  const width = 760;
  const headerH = 210;
  const itemsH = Math.max(1, topItems.length) * 44 + 48;
  const goalH = input.goalAmount && input.goalAmount > 0 ? 74 : 0;
  const footerH = 150;
  const height = headerH + itemsH + goalH + footerH;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");

  // Outer backdrop
  ctx.fillStyle = "#10110e";
  ctx.fillRect(0, 0, width, height);

  // Paper receipt card
  const pad = 32;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  ctx.fillStyle = "#faf9f3";
  ctx.fillRect(pad, pad, cardW, cardH);

  // Lime accent top stripe
  ctx.fillStyle = "#ceff00";
  ctx.fillRect(pad, pad, cardW, 12);

  // Header brand & date
  ctx.fillStyle = "#10110e";
  ctx.font = "900 28px system-ui, -apple-system, sans-serif";
  ctx.fillText("AMBAGUP", pad + 32, pad + 62);

  ctx.fillStyle = "#66675e";
  ctx.font = "600 14px ui-monospace, SFMono-Regular, monospace";
  const dateLabel = new Date().toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  ctx.fillText("GROUP SUMMARY RECEIPT  •  " + dateLabel.toUpperCase(), pad + 32, pad + 88);

  // Group title & members
  ctx.fillStyle = "#10110e";
  ctx.font = "800 32px system-ui, -apple-system, sans-serif";
  const safeTitle =
    input.groupName.length > 28
      ? input.groupName.slice(0, 27) + "…"
      : input.groupName;
  ctx.fillText(safeTitle, pad + 32, pad + 136);

  ctx.fillStyle = "#52534a";
  ctx.font = "600 15px system-ui, -apple-system, sans-serif";
  const metaParts = [
    `${input.memberCount} member${input.memberCount === 1 ? "" : "s"}`,
    `${input.expenses.length} expense${input.expenses.length === 1 ? "" : "s"}`,
  ];
  if (input.inviteCode) metaParts.push(`Code: ${input.inviteCode}`);
  ctx.fillText(metaParts.join("  •  "), pad + 32, pad + 164);

  // Dashed divider
  let y = pad + 188;
  ctx.strokeStyle = "#c8c7be";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(pad + 32, y);
  ctx.lineTo(width - pad - 32, y);
  ctx.stroke();
  ctx.setLineDash([]);

  // Items header
  y += 30;
  ctx.fillStyle = "#76776e";
  ctx.font = "700 12px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText("ITEM", pad + 32, y);
  ctx.textAlign = "right";
  ctx.fillText("AMOUNT", width - pad - 32, y);
  ctx.textAlign = "left";

  // Items list
  y += 26;
  if (topItems.length === 0) {
    ctx.fillStyle = "#76776e";
    ctx.font = "500 16px system-ui, -apple-system, sans-serif";
    ctx.fillText("No expenses recorded yet.", pad + 32, y + 12);
    y += 44;
  } else {
    topItems.forEach((item, idx) => {
      const label =
        item.title.length > 34 ? item.title.slice(0, 33) + "…" : item.title;
      ctx.fillStyle = "#10110e";
      ctx.font = "600 17px system-ui, -apple-system, sans-serif";
      ctx.fillText(`${String(idx + 1).padStart(2, "0")}. ${label}`, pad + 32, y + 8);

      ctx.textAlign = "right";
      ctx.font = "700 17px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(formatPhp(item.amount), width - pad - 32, y + 8);
      ctx.textAlign = "left";

      y += 44;
    });
    if (input.expenses.length > topItems.length) {
      ctx.fillStyle = "#66675e";
      ctx.font = "600 13px system-ui, -apple-system, sans-serif";
      ctx.fillText(
        `+ ${input.expenses.length - topItems.length} more item(s) in AmbagUp`,
        pad + 32,
        y - 6
      );
    }
  }

  // Optional Fund Goal bar
  if (input.goalAmount && input.goalAmount > 0) {
    y += 12;
    const pct = Math.min(100, Math.round((input.totalSpent / input.goalAmount) * 100));
    ctx.fillStyle = "#52534a";
    ctx.font = "700 13px ui-monospace, SFMono-Regular, monospace";
    ctx.fillText(`FUND GOAL PROGRESS (${pct}%)`, pad + 32, y);
    ctx.textAlign = "right";
    ctx.fillText(formatPhp(input.goalAmount), width - pad - 32, y);
    ctx.textAlign = "left";

    y += 12;
    const barW = cardW - 64;
    ctx.fillStyle = "#e4e3da";
    ctx.fillRect(pad + 32, y, barW, 14);
    ctx.fillStyle = pct >= 100 ? "#ef4444" : pct >= 80 ? "#f59e0b" : "#16a34a";
    ctx.fillRect(pad + 32, y, Math.round((barW * pct) / 100), 14);
    y += 38;
  }

  // Dashed divider before total
  y += 10;
  ctx.strokeStyle = "#10110e";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(pad + 32, y);
  ctx.lineTo(width - pad - 32, y);
  ctx.stroke();
  ctx.setLineDash([]);

  // Grand total
  y += 42;
  ctx.fillStyle = "#52534a";
  ctx.font = "700 16px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText("TOTAL GROUP SPEND", pad + 32, y);

  ctx.textAlign = "right";
  ctx.fillStyle = "#10110e";
  ctx.font = "900 28px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(formatPhp(input.totalSpent), width - pad - 32, y + 4);
  ctx.textAlign = "left";

  // Footer
  ctx.fillStyle = "#76776e";
  ctx.font = "600 13px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText("ambagup.devbased.workers.dev  •  Split fair, settle fast", pad + 32, height - pad - 24);

  return canvas.toDataURL("image/png");
}

export function downloadReceiptSummaryPng(input: SummaryCardInput): void {
  const dataUrl = renderReceiptSummaryPng(input);
  const link = document.createElement("a");
  const slug = input.groupName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "group";
  link.download = `ambagup-${slug}-summary.png`;
  link.href = dataUrl;
  link.click();
}
