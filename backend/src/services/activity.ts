import { cents } from "./balance";

const uuid = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
export function activityParams(room: string, user: string, body?: unknown) {
  const args = (action: object) => ({ p_room: room, p_user: user, p_action: action });
  if (body === undefined) return args({});
  const {
    kind = "chat",
    requestId,
    text,
    question,
    member,
    amount,
    yes,
    poll,
    message,
    emoji,
    enabled,
  } = (body ?? {}) as Record<string, unknown>;
  if (
    kind === "reaction" &&
    typeof message === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(message) &&
    typeof emoji === "string" &&
    ["heart", "like", "laugh"].includes(emoji) &&
    typeof enabled === "boolean"
  )
    return args({ kind, message, emoji, enabled });
  if (kind === "vote" && uuid(poll) && typeof yes === "boolean") return args({ kind, poll, yes });
  if (!uuid(requestId)) return null;
  if (kind === "chat" && typeof text === "string" && text.trim() && text.length <= 1000)
    return args({ kind, text: text.trim(), requestId });
  if (kind === "poll" && typeof question === "string" && question.trim() && question.length <= 140)
    return args({ kind, question: question.trim(), requestId });
  if (kind === "reminder") return args({ kind, requestId });
  if (
    kind === "contribution" &&
    typeof member === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(member) &&
    typeof amount === "number" &&
    cents(amount) > 0 &&
    amount <= 999999999
  )
    return args({ kind, amount, member, requestId });
  return null;
}

export function roleParams(room: string, owner: string, body: unknown) {
  const { member, enabled } = (body ?? {}) as Record<string, unknown>;
  if (typeof member !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(member) || typeof enabled !== "boolean")
    return null;
  return { p_room: room, p_owner: owner, p_member: member, p_enabled: enabled };
}
