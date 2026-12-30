const errors = {
  PAYMENT_NOT_FOUND: [404, "Repayment not found."],
  FORBIDDEN_ROOM_ACCESS: [403, "Access denied."],
  FORBIDDEN_TREASURER_ONLY: [403, "Only a Treasurer or Owner can review repayments."],
  FORBIDDEN_SELF_APPROVAL: [403, "You cannot review your own repayment."],
  INVALID_DECISION: [400, "Choose approve or reject."],
  REJECTION_REASON_REQUIRED: [400, "Provide a reason for rejection."],
  ALREADY_REVIEWED: [409, "This repayment has already been reviewed."],
  INVALID_SHARE: [409, "Cannot confirm the outstanding share for this repayment."],
  PAYMENT_REVIEW_FAILED: [503, "Review unavailable. Reload repayments before retrying."],
} as const;

export class ReviewError extends Error {
  constructor(readonly code: keyof typeof errors = "PAYMENT_REVIEW_FAILED") {
    super(errors[code][1]);
  }
  get status() {
    return errors[this.code][0];
  }
}

export function reviewParams(
  paymentId: string,
  reviewerId: string,
  decision: "approve" | "reject",
  reason: string | null,
) {
  return {
    p_payment_id: paymentId,
    p_reviewer_id: reviewerId,
    p_decision: decision,
    p_reason: decision === "reject" ? reason : null,
  };
}

interface ReviewedRow {
  id: string;
  status: "verified" | "rejected";
  verified_by: string;
  verified_at: string;
  room_id: string;
  expense_id: string | null;
  user_id: string | null;
  amount: number;
  reference_number: string | null;
  payment_method: string | null;
  payer_name: string | null;
  recipient_name: string | null;
  transaction_date: string | null;
  transaction_time: string | null;
  rejection_reason: string | null;
  created_at: string;
}

export type ReviewResult = { error?: string; payment?: ReviewedRow };

export function reviewedPayment(
  result: ReviewResult | null,
  params: ReturnType<typeof reviewParams>,
): ReviewedRow {
  if (typeof result?.error === "string" && Object.prototype.hasOwnProperty.call(errors, result.error)) {
    throw new ReviewError(result.error as keyof typeof errors);
  }
  const row = result?.payment;
  if (
    !row ||
    row.id !== params.p_payment_id ||
    row.verified_by !== params.p_reviewer_id ||
    row.status !== (params.p_decision === "approve" ? "verified" : "rejected")
  ) {
    throw new ReviewError();
  }
  return row;
}
