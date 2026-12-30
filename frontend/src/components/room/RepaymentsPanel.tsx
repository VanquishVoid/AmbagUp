"use client";

import { PrivateProof } from "./PrivateProof";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  History,
  Loader2,
  QrCode,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Wallet,
  X,
  XCircle,
  ZoomIn,
} from "lucide-react";
import "./receipt-scan.css";
import "./group-ai.css";
import "./payment-system.css";

interface PaymentStatusHistoryEntry {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  actorId: string | null;
  source: string;
  note: string | null;
  createdAt: string;
}

interface PaymentItem {
  hasProof?: boolean;
  id: string;
  roomId?: string;
  expenseId?: string | null;
  userId: string | null;
  recipientUserId?: string | null;
  submittedByName: string;
  amount: number;
  proofUrl?: string | null;
  referenceNumber: string | null;
  paymentMethod: string | null;
  paymentChannel?: "paymongo" | "manual";
  gatewayMode?: "sandbox" | "live" | null;
  gatewayCheckoutUrl?: string | null;
  payerName: string | null;
  recipientName: string | null;
  transactionDate: string | null;
  transactionTime: string | null;
  status: string;
  statusLabel: string;
  verifiedByName: string | null;
  verifiedAt: string | null;
  rejectionReason: string | null;
  expiresAt?: string | null;
  createdAt: string;
  statusHistory?: PaymentStatusHistoryEntry[];
  canVerify?: boolean;
}

interface ExpenseObligationItem {
  expenseId: string;
  expenseTitle: string;
  expenseDate: string;
  totalExpenseAmount: number;
  shareAmount: number;
  paidAmount: number;
  pendingAmount: number;
  remainingAmount: number;
  availableToSubmitAmount: number;
  status: "unpaid" | "partial" | "pending" | "settled";
  recipient: {
    userId: string;
    name: string;
    gcashQrUrl: string | null;
    gcashAccountName: string | null;
    gcashNumber: string | null;
    hasGcashQr: boolean;
  };
}

interface PaymentMethodOption {
  code: string;
  name: string;
  channel: "paymongo" | "manual";
  description: string;
  provider: "paymongo" | "manual";
  badge?: string;
}

interface RoomPaymentInstructions {
  gcashName?: string;
  gcashNumber?: string;
  bankName?: string;
  bankAccountName?: string;
  bankAccountNumber?: string;
  cashNotes?: string;
  otherNotes?: string;
}

export interface RepaymentExpenseOption {
  id?: string;
  title: string;
  amount: number;
  date: string;
  mine?: boolean;
}

interface RepaymentsPanelProps {
  initialExpenseId?: string;
  roomId: string;
  roomName?: string;
  amountDue?: number | null;
  expenses?: RepaymentExpenseOption[];
  returnPaymentId?: string | null;
  returnStatusHint?: string | null;
  demo?: boolean;
  onOpenProfileQr?: () => void;
  onRepaymentUpdated: () => Promise<void>;
}

const DEMO_SAMPLE_QR_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180" width="180" height="180"><rect width="180" height="180" fill="#fff"/><rect x="14" y="14" width="44" height="44" fill="none" stroke="#10110e" stroke-width="6"/><rect x="26" y="26" width="20" height="20" fill="#10110e"/><rect x="122" y="14" width="44" height="44" fill="none" stroke="#10110e" stroke-width="6"/><rect x="134" y="26" width="20" height="20" fill="#10110e"/><rect x="14" y="122" width="44" height="44" fill="none" stroke="#10110e" stroke-width="6"/><rect x="26" y="134" width="20" height="20" fill="#10110e"/><rect x="74" y="18" width="12" height="12" fill="#007dfe"/><rect x="94" y="34" width="12" height="12" fill="#10110e"/><rect x="74" y="54" width="32" height="12" fill="#10110e"/><rect x="18" y="74" width="12" height="32" fill="#10110e"/><rect x="42" y="74" width="24" height="12" fill="#007dfe"/><rect x="74" y="74" width="32" height="32" rx="6" fill="#007dfe"/><text x="90" y="96" font-family="sans-serif" font-size="18" font-weight="900" fill="#fff" text-anchor="middle">G</text><rect x="118" y="74" width="16" height="16" fill="#10110e"/><rect x="146" y="74" width="16" height="32" fill="#10110e"/><rect x="74" y="120" width="16" height="16" fill="#10110e"/><rect x="102" y="120" width="28" height="12" fill="#10110e"/><rect x="142" y="120" width="20" height="20" fill="#007dfe"/><rect x="74" y="148" width="44" height="14" fill="#10110e"/><rect x="130" y="150" width="32" height="12" fill="#10110e"/></svg>`
  );

function formatPhp(n: number): string {
  return `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

const DEFAULT_MANUAL_METHODS: PaymentMethodOption[] = [
  {
    code: "manual_gcash",
    name: "Manual GCash Transfer",
    channel: "manual",
    provider: "manual",
    description: "Send via GCash to the group recipient and upload your receipt for Treasurer verification.",
  },
  {
    code: "bank_transfer",
    name: "Bank Transfer",
    channel: "manual",
    provider: "manual",
    description: "Send via InstaPay / PESONet and submit your reference number and proof.",
  },
  {
    code: "cash",
    name: "Cash",
    channel: "manual",
    provider: "manual",
    description: "Pay in person and log the repayment for your group Treasurer to confirm.",
  },
  {
    code: "other",
    name: "Other",
    channel: "manual",
    provider: "manual",
    description: "Use another agreed method and submit proof for Treasurer review.",
  },
];

function MethodLogo({ code }: { code: string }) {
  switch (code) {
    case "gcash":
    case "manual_gcash":
      return (
        <span className="pay-logo-badge" style={{ background: "#007dfe", color: "#fff" }}>
          G
        </span>
      );
    case "paymaya":
      return (
        <span className="pay-logo-badge" style={{ background: "#00b464", color: "#081c11" }}>
          M
        </span>
      );
    case "qrph":
      return (
        <span className="pay-logo-badge" style={{ background: "#10110e", color: "#ceff00" }}>
          <QrCode size={17} />
        </span>
      );
    case "grab_pay":
      return (
        <span className="pay-logo-badge" style={{ background: "#00b14f", color: "#fff" }}>
          GP
        </span>
      );
    case "bank_transfer":
      return (
        <span className="pay-logo-badge" style={{ background: "#1f2937", color: "#fff" }}>
          <Building2 size={16} />
        </span>
      );
    case "cash":
      return (
        <span className="pay-logo-badge" style={{ background: "#ceff00", color: "#10110e" }}>
          <Wallet size={16} />
        </span>
      );
    default:
      return (
        <span className="pay-logo-badge" style={{ background: "#3f3f46", color: "#fff" }}>
          <CreditCard size={16} />
        </span>
      );
  }
}

function formatMethodLabel(code: string | null): string {
  switch (code) {
    case "p2p_gcash_qr":
      return "P2P GCash QR";
    case "gcash":
      return "GCash (PayMongo)";
    case "paymaya":
      return "Maya (PayMongo)";
    case "qrph":
      return "QR Ph (PayMongo)";
    case "grab_pay":
      return "GrabPay (PayMongo)";
    case "manual_gcash":
      return "Manual GCash Transfer";
    case "bank_transfer":
      return "Bank Transfer";
    case "cash":
      return "Cash";
    case "other":
      return "Other";
    default:
      return code || "Repayment";
  }
}

async function compressProofImage(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read proof image."));
      el.src = objectUrl;
    });
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable.");
    ctx.drawImage(img, 0, 0, w, h);
    const webp = canvas.toDataURL("image/webp", 0.78);
    if (webp.startsWith("data:image/webp") && webp.length < 750_000) return webp;
    return canvas.toDataURL("image/jpeg", 0.8);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export default function RepaymentsPanel({
  initialExpenseId = "",
  roomId,
  roomName = "Group",
  amountDue = null,
  expenses = [],
  returnPaymentId = null,
  returnStatusHint = null,
  demo = false,
  onOpenProfileQr,
  onRepaymentUpdated,
}: RepaymentsPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const [view, setView] = useState<"pay" | "history" | "treasurer">("pay");
  const [payFlowMode, setPayFlowMode] = useState<"p2p" | "other">("p2p");
  const [payments, setPayments] = useState<PaymentItem[]>([]);
  const [obligations, setObligations] = useState<ExpenseObligationItem[]>([]);
  const [selectedObligationId, setSelectedObligationId] = useState<string>(initialExpenseId);
  const [myGcashRegistered, setMyGcashRegistered] = useState<boolean>(true);
  const [qrBannerDismissed, setQrBannerDismissed] = useState(false);
  const [copiedGcashNum, setCopiedGcashNum] = useState(false);
  const [canReview, setCanReview] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);

  // Payment methods & group recipient instructions
  const [digitalMethods, setDigitalMethods] = useState<PaymentMethodOption[]>([]);
  const [manualMethods, setManualMethods] = useState<PaymentMethodOption[]>(DEFAULT_MANUAL_METHODS);
  const [gatewayConfigured, setGatewayConfigured] = useState(false);
  const [gatewayMode, setGatewayMode] = useState<"sandbox" | "live" | null>(null);
  const [instructions, setInstructions] = useState<RoomPaymentInstructions>({});
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodOption>(DEFAULT_MANUAL_METHODS[0]);

  // Checkout / manual form state
  const [selectedExpenseId, setSelectedExpenseId] = useState(initialExpenseId);
  const [amount, setAmount] = useState(() =>
    amountDue && amountDue < 0 ? String(Math.abs(amountDue)) : ""
  );
  const [referenceNumber, setReferenceNumber] = useState("");
  const [payerName, setPayerName] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [transactionDate, setTransactionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [transactionTime, setTransactionTime] = useState("");
  const [transactionStatus, setTransactionStatus] = useState("");
  const [proofHash, setProofHash] = useState<string | null>(null);
  const [compressedProofUrl, setCompressedProofUrl] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [uncertainFields, setUncertainFields] = useState<string[]>([]);
  const [confidence, setConfidence] = useState<"high" | "medium" | "low" | null>(null);
  const [possibleDuplicate, setPossibleDuplicate] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() => `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  // Treasurer verification & instructions editing
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [editingInstructions, setEditingInstructions] = useState(false);
  const [draftInstructions, setDraftInstructions] = useState<RoomPaymentInstructions>({});
  const [savingInstructions, setSavingInstructions] = useState(false);

  const latestLoad = useRef(0);

  const payableExpenses = useMemo(
    () => expenses.filter((e) => Boolean(e.id) && !e.mine),
    [expenses]
  );

  const selectedObligation = useMemo(
    () => obligations.find((o) => o.expenseId === selectedObligationId) ?? null,
    [obligations, selectedObligationId]
  );

  const pendingVerificationPayments = useMemo(
    () =>
      payments.filter(
        (p) => p.status === "pending" || p.status === "pending_verification"
      ),
    [payments]
  );

  const actionableVerificationPayments = useMemo(
    () =>
      pendingVerificationPayments.filter((p) => {
        if (typeof p.canVerify === "boolean") return p.canVerify;
        if (p.recipientUserId) return Boolean(currentUserId && p.recipientUserId === currentUserId);
        return canReview && Boolean(currentUserId && p.userId !== currentUserId);
      }),
    [pendingVerificationPayments, canReview, currentUserId]
  );

  function selectObligation(ob: ExpenseObligationItem) {
    setSelectedObligationId(ob.expenseId);
    setError("");
    if (ob.availableToSubmitAmount > 0) {
      setAmount(String(ob.availableToSubmitAmount));
    } else {
      setAmount("");
    }
  }

  async function loadAll(quiet = false) {
    const sequence = ++latestLoad.current;
    if (demo) {
      setLoadingList(false);
      setCanReview(true);
      setCurrentUserId("demo_current_user");
      setMyGcashRegistered(false);
      setGatewayConfigured(false);
      setGatewayMode(null);
      setDigitalMethods([]);
      setManualMethods(DEFAULT_MANUAL_METHODS);
      setInstructions({
        gcashName: "Jules (Group Treasurer)",
        gcashNumber: "0917 123 4567",
        bankName: "BPI",
        bankAccountName: "Jules Santos",
        bankAccountNumber: "1234-5678-90",
        cashNotes: "Hand cash directly during Friday meetup.",
      });
      const demoObs: ExpenseObligationItem[] = [
        {
          expenseId: "demo-exp-1",
          expenseTitle: "Samgyupsal Dinner",
          expenseDate: "2026-12-28",
          totalExpenseAmount: 2400,
          shareAmount: 600,
          paidAmount: 200,
          pendingAmount: 0,
          remainingAmount: 400,
          availableToSubmitAmount: 400,
          status: "partial",
          recipient: {
            userId: "demo_jules",
            name: "Jules",
            gcashQrUrl: DEMO_SAMPLE_QR_SVG,
            gcashAccountName: "Jules Santos",
            gcashNumber: "0917 123 4567",
            hasGcashQr: true,
          },
        },
        {
          expenseId: "demo-exp-2",
          expenseTitle: "Van Rental Deposit",
          expenseDate: "2026-12-29",
          totalExpenseAmount: 1800,
          shareAmount: 450,
          paidAmount: 0,
          pendingAmount: 0,
          remainingAmount: 450,
          availableToSubmitAmount: 450,
          status: "unpaid",
          recipient: {
            userId: "demo_mia",
            name: "Mia",
            gcashQrUrl: null,
            gcashAccountName: null,
            gcashNumber: null,
            hasGcashQr: false,
          },
        },
      ];
      setObligations(demoObs);
      setSelectedObligationId((prev) => prev || demoObs[0].expenseId);
      setAmount((prev) => prev || String(demoObs[0].availableToSubmitAmount));
      setPayments([
        {
          id: "demo-p1",
          expenseId: "demo-exp-own",
          userId: "demo_member_1",
          recipientUserId: "demo_current_user",
          submittedByName: "Sam",
          amount: 420,
          proofUrl: DEMO_SAMPLE_QR_SVG,
          referenceNumber: "GC-9084127",
          paymentMethod: "p2p_gcash_qr",
          paymentChannel: "manual",
          payerName: "Sam Santos",
          recipientName: "You",
          transactionDate: "2026-12-29",
          transactionTime: "15:20",
          status: "pending_verification",
          statusLabel: "Awaiting Verification",
          verifiedByName: null,
          verifiedAt: null,
          rejectionReason: null,
          createdAt: "2026-12-29T07:20:00Z",
          canVerify: true,
        },
      ]);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setPayments([]);setCanReview(false);setLoadingList(false);
      return;
    }
    if (!quiet) setLoadingList(true);
    try {
      const [payRes, methodsRes, obRes] = await Promise.all([
        fetch(`/api/payments?roomId=${encodeURIComponent(roomId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`/api/payments/methods?roomId=${encodeURIComponent(roomId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`/api/payments/obligations?roomId=${encodeURIComponent(roomId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      if (sequence !== latestLoad.current) return;

      const payBody = await payRes.json().catch(() => null);
      if (payRes.ok && payBody?.success) {
        setPayments(payBody.payments ?? []);
        setCanReview(Boolean(payBody.permissions?.canReviewRepayments));
        setCurrentUserId(payBody.permissions?.currentUserId ?? null);
      }

      const obBody = await obRes.json().catch(() => null);
      if (obRes.ok && obBody?.success) {
        const nextObs: ExpenseObligationItem[] = Array.isArray(obBody.obligations)
          ? obBody.obligations
          : [];
        setObligations(nextObs);
        setMyGcashRegistered(Boolean(obBody.myGcashRegistered));
        setSelectedObligationId((prev) => {
          const existing = nextObs.find((o) => o.expenseId === prev && o.availableToSubmitAmount > 0);
          if (existing) return existing.expenseId;
          const firstActionable = nextObs.find((o) => o.availableToSubmitAmount > 0);
          const chosen = firstActionable ?? nextObs[0];
          if (chosen && chosen.availableToSubmitAmount > 0 && !quiet) {
            setAmount(String(chosen.availableToSubmitAmount));
          }
          return chosen ? chosen.expenseId : "";
        });
      }

      const methodsBody = await methodsRes.json().catch(() => null);
      if (methodsRes.ok && methodsBody?.success) {
        const nextDigital: PaymentMethodOption[] = Array.isArray(methodsBody.digital)
          ? methodsBody.digital
          : [];
        const nextManual: PaymentMethodOption[] =
          Array.isArray(methodsBody.manual) && methodsBody.manual.length > 0
            ? methodsBody.manual
            : DEFAULT_MANUAL_METHODS;
        setDigitalMethods(nextDigital);
        setManualMethods(nextManual);
        setGatewayConfigured(Boolean(methodsBody.gatewayConfigured));
        setGatewayMode(methodsBody.gatewayMode ?? null);
        setInstructions(methodsBody.instructions ?? {});
        setDraftInstructions(methodsBody.instructions ?? {});

        setSelectedMethod((prev) => {
          const all = [...nextDigital, ...nextManual];
          return all.find((m) => m.code === prev.code) ?? nextDigital[0] ?? nextManual[0];
        });
      }
    } catch {
      // Keep current state resilient on transient background refresh failures.
    } finally {
      if (sequence === latestLoad.current) setLoadingList(false);
    }
  }

  useEffect(() => {
    void loadAll();
    if (demo) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadAll(true);
    }, 10000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, demo]);

  // Authoritative server-side check when returning from PayMongo checkout redirect
  useEffect(() => {
    if (!returnPaymentId || demo) return;
    setView("history");
    void checkServerPaymentStatus(returnPaymentId, returnStatusHint === "cancelled");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnPaymentId]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function checkServerPaymentStatus(paymentId: string, wasCancelRedirect = false) {
    const token = localStorage.getItem("ambagup_token");
    if (!token) return;
    setCheckingId(paymentId);
    setError("");
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || !body.payment) {
        setError(body?.error?.message || "Could not verify payment status with server.");
        return;
      }
      const st = body.payment.status;
      if (st === "paid" || st === "verified") {
        setNotice(`Payment ${body.payment.referenceNumber || ""} confirmed as Paid!`);
      } else if (wasCancelRedirect) {
        setNotice("Checkout was cancelled before payment completed. You can retry anytime.");
      } else if (st === "failed" || st === "expired") {
        setError(`Payment status: ${body.payment.statusLabel}. Please try again or pay manually.`);
      } else {
        setNotice(`Current server-verified status: ${body.payment.statusLabel}. Webhooks update automatically once settled.`);
      }
      await loadAll();
      await onRepaymentUpdated();
    } catch {
      setError("Network error while verifying payment status.");
    } finally {
      setCheckingId(null);
    }
  }

  async function onSelectFile(selected: File | null | undefined) {
    if (!selected) return;
    setError("");
    const extOk = /\.(jpe?g|png|webp)$/i.test(selected.name);
    if (!ALLOWED_MIME.has(selected.type.toLowerCase()) && !extOk) {
      setError("Unsupported file format. Please upload JPG, JPEG, PNG, or WebP.");
      return;
    }
    if (selected.size > MAX_BYTES) {
      setError("Payment proof image exceeds the 8 MB limit.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
    try {
      const compressed = await compressProofImage(selected);
      setCompressedProofUrl(compressed);
    } catch {
      setCompressedProofUrl(null);
    }
  }

  async function handleScanProof() {
    if (!file || scanning) return;
    setError("");
    setNotice("");
    if (demo) {
      setError("Sign in to a real group room to scan payment proofs with Gemini AI.");
      return;
    }
    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Please sign in to scan payment proofs.");
      return;
    }
    setScanning(true);
    try {
      const form = new FormData();
      form.append("roomId", roomId);
      form.append("proof", file);
      const res = await fetch("/api/ai/extract-payment-proof", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form, signal: AbortSignal.timeout(55000),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || !body.data) {
        setError(
          body?.error?.message ||
            "Could not scan proof with Gemini AI. You can still enter details manually below."
        );
        return;
      }
      const d = body.data;
      if (d.amount !== null && d.amount !== undefined) setAmount(String(d.amount));
      if (d.referenceNumber) setReferenceNumber(d.referenceNumber);
      if (d.payerName) setPayerName(d.payerName);
      if (d.recipientName) setRecipientName(d.recipientName);
      if (d.date) setTransactionDate(d.date);
      if (d.time) setTransactionTime(d.time);
      if (d.transactionStatus) setTransactionStatus(d.transactionStatus);
      setProofHash(d.proofHash ?? null);
      setWarnings(Array.isArray(d.warnings) ? d.warnings : []);
      setUncertainFields(Array.isArray(d.uncertainFields) ? d.uncertainFields : []);
      setConfidence(d.confidence ?? "medium");
      setPossibleDuplicate(Boolean(d.possibleDuplicate));
      setNotice("Details extracted by Gemini AI. Review everything before submitting for Treasurer verification.");
    } catch {
      setError("Network error while scanning payment proof. Your image is preserved — fill details manually.");
    } finally {
      setScanning(false);
    }
  }

  async function handleStartPayMongoCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setNotice("");

    const num = Number(amount);
    if (!Number.isFinite(num) || num < 1) {
      setError("Please enter a valid payment amount of at least ₱1.00.");
      return;
    }
    if (demo) {
      setError("PayMongo checkout requires a signed-in group room and configured sandbox/live keys.");
      return;
    }
    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Please sign in to proceed with digital payment.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/payments/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          roomId,
          expenseId: selectedExpenseId || null,
          amount: Math.round((num + Number.EPSILON) * 100) / 100,
          paymentMethod: selectedMethod.code,
          returnOrigin: window.location.origin,
          idempotencyKey,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || !body.checkoutUrl) {
        setError(body?.error?.message || "Could not create PayMongo checkout session.");
        return;
      }

      setIdempotencyKey(`pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
      window.location.assign(body.checkoutUrl);
    } catch {
      setError("Network error while connecting to PayMongo checkout.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitP2pPayment(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || !selectedObligation) return;
    setError("");
    setNotice("");

    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError("Please enter a valid payment amount greater than 0.");
      return;
    }
    const roundedAmt = Math.round((num + Number.EPSILON) * 100) / 100;
    if (roundedAmt > selectedObligation.availableToSubmitAmount + 0.0001) {
      setError(
        `Amount exceeds your available remaining balance (${formatPhp(selectedObligation.availableToSubmitAmount)}).`
      );
      return;
    }
    const cleanRef = referenceNumber.trim();
    if (cleanRef.length < 3) {
      setError("A GCash transaction reference number (at least 3 characters) is required.");
      return;
    }
    if (!compressedProofUrl) {
      setError("Please upload a screenshot of your GCash transaction receipt as proof.");
      return;
    }

    if (demo) {
      const demoItem: PaymentItem = {
        id: "demo-p2p-" + Date.now(),
        expenseId: selectedObligation.expenseId,
        userId: "demo_current_user",
        recipientUserId: selectedObligation.recipient.userId,
        submittedByName: "You",
        amount: roundedAmt,
        proofUrl: compressedProofUrl,
        referenceNumber: cleanRef,
        paymentMethod: "p2p_gcash_qr",
        paymentChannel: "manual",
        payerName: "You",
        recipientName: selectedObligation.recipient.name,
        transactionDate,
        transactionTime: transactionTime || null,
        status: "pending_verification",
        statusLabel: "Awaiting Verification",
        verifiedByName: null,
        verifiedAt: null,
        rejectionReason: null,
        createdAt: new Date().toISOString(),
        canVerify: false,
      };
      setPayments((prev) => [demoItem, ...prev]);
      setObligations((prev) =>
        prev.map((ob) => {
          if (ob.expenseId !== selectedObligation.expenseId) return ob;
          const nextPending = Math.round((ob.pendingAmount + roundedAmt) * 100) / 100;
          const nextAvail = Math.max(
            0,
            Math.round((ob.remainingAmount - nextPending) * 100) / 100
          );
          return {
            ...ob,
            pendingAmount: nextPending,
            availableToSubmitAmount: nextAvail,
            status: nextAvail === 0 ? "pending" : ob.paidAmount > 0 ? "partial" : "unpaid",
          };
        })
      );
      setNotice(
        `Submitted ${formatPhp(roundedAmt)} to ${selectedObligation.recipient.name} (demo). Only ${selectedObligation.recipient.name} can confirm receipt.`
      );
      setFile(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      setCompressedProofUrl(null);
      setReferenceNumber("");
      setView("history");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Please sign in to submit repayments.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/payments/p2p", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          roomId,
          expenseId: selectedObligation.expenseId,
          amount: roundedAmt,
          referenceNumber: cleanRef,
          proofUrl: compressedProofUrl,
          transactionDate: transactionDate || null,
          transactionTime: transactionTime || null,
          proofHash,
          extractedMetadata: {
            confidence,
            transactionStatus: transactionStatus || null,
            uncertainFields,
            warnings,
          },
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error?.message || "Could not submit P2P GCash payment.");
        return;
      }

      setNotice(
        `Submitted ${formatPhp(roundedAmt)} to ${selectedObligation.recipient.name}. Waiting for ${selectedObligation.recipient.name} to confirm receipt.`
      );
      setFile(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      setCompressedProofUrl(null);
      setReferenceNumber("");
      setWarnings([]);
      setUncertainFields([]);
      setPossibleDuplicate(false);
      await loadAll();
      await onRepaymentUpdated();
      setView("history");
    } catch {
      setError("Network error while submitting P2P GCash payment.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitManualPayment(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setNotice("");

    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError("Please enter a valid repayment amount greater than 0.");
      return;
    }
    const cleanRef = referenceNumber.trim();
    if (selectedMethod.code !== "cash" && !cleanRef && !compressedProofUrl) {
      setError("Please enter a transaction reference number or upload payment proof.");
      return;
    }

    if (demo) {
      const demoItem: PaymentItem = {
        id: "demo-p-" + Date.now(),
        userId: "demo_member_2",
        submittedByName: payerName.trim() || "Jules",
        amount: Math.round(num * 100) / 100,
        proofUrl: compressedProofUrl,
        referenceNumber: cleanRef || null,
        paymentMethod: selectedMethod.code,
        paymentChannel: "manual",
        payerName: payerName.trim() || "Jules",
        recipientName: recipientName.trim() || null,
        transactionDate,
        transactionTime: transactionTime || null,
        status: "pending_verification",
        statusLabel: "Awaiting Verification",
        verifiedByName: null,
        verifiedAt: null,
        rejectionReason: null,
        createdAt: new Date().toISOString(),
      };
      setPayments((prev) => [demoItem, ...prev]);
      setNotice("Manual repayment submitted as Awaiting Verification (demo mode).");
      setView("history");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Please sign in to submit repayments.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/payments", {
        signal: AbortSignal.timeout(12000),
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          roomId,
          expenseId: selectedExpenseId || null,
          amount: Math.round((num + Number.EPSILON) * 100) / 100,
          paymentMethod: selectedMethod.code,
          referenceNumber: cleanRef || null,
          proofUrl: compressedProofUrl,
          payerName: payerName.trim() || null,
          recipientName: recipientName.trim() || null,
          transactionDate: transactionDate || null,
          transactionTime: transactionTime || null,
          proofHash,
          extractedMetadata: {
            confidence,
            transactionStatus: transactionStatus || null,
            uncertainFields,
            warnings,
          },
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error?.message || "Could not submit manual repayment.");
        return;
      }

      setNotice(
        body.possibleDuplicate
          ? "Submitted as Awaiting Verification (flagged as possible duplicate for Treasurer review)."
          : "Manual payment submitted! Status is Awaiting Verification until your Treasurer approves it."
      );
      setFile(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      setCompressedProofUrl(null);
      setReferenceNumber("");
      setWarnings([]);
      setUncertainFields([]);
      setPossibleDuplicate(false);
      await loadAll();
      await onRepaymentUpdated();
      setView("history");
    } catch {
      setError("Network error while submitting manual repayment.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReview(paymentId: string, decision: "approve" | "reject") {
    if (reviewingId) return;
    setError("");
    setNotice("");
    if (decision === "reject" && !rejectReason.trim()) {
      setError("Please provide a reason when rejecting a payment.");
      return;
    }

    if (demo) {
      setPayments((prev) =>
        prev.map((p) =>
          p.id === paymentId
            ? {
                ...p,
                status: decision === "approve" ? "verified" : "rejected",
                statusLabel: decision === "approve" ? "Approved" : "Rejected",
                verifiedByName: "Treasurer (Demo)",
                verifiedAt: new Date().toISOString(),
                rejectionReason: decision === "reject" ? rejectReason.trim() : null,
              }
            : p
        )
      );
      setRejectingId(null);
      setRejectReason("");
      setNotice(decision === "approve" ? "Payment approved (demo)." : "Payment rejected (demo).");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) return;
    setReviewingId(paymentId);
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/review`, {
        method: "PATCH",signal:AbortSignal.timeout(12000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          decision,
          ...(decision === "reject" ? { rejectionReason: rejectReason.trim() } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error?.message || "Could not update payment status.");
        return;
      }
      setRejectingId(null);
      setRejectReason("");
      setNotice(
        decision === "approve"
          ? "Payment approved! Group balances have been updated."
          : "Payment rejected and member notified."
      );
      await loadAll();
      await onRepaymentUpdated();
    } catch {
      setError("Review not confirmed. Refresh before retrying.");
      await loadAll();
    } finally {
      setReviewingId(null);
    }
  }

  async function handleSaveInstructions(e: React.FormEvent) {
    e.preventDefault();
    if (savingInstructions) return;
    setError("");
    setNotice("");
    if (demo) {
      setInstructions(draftInstructions);
      setEditingInstructions(false);
      setNotice("Payment instructions saved (demo).");
      return;
    }
    const token = localStorage.getItem("ambagup_token");
    if (!token) return;
    setSavingInstructions(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/payment-instructions`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ instructions: draftInstructions }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error?.message || "Could not save payment instructions.");
        return;
      }
      setInstructions(body.instructions ?? draftInstructions);
      setEditingInstructions(false);
      setNotice("Group payment instructions updated.");
    } catch {
      setError("Network error while saving payment instructions.");
    } finally {
      setSavingInstructions(false);
    }
  }

  const renderInstructionsForMethod = () => {
    const code = selectedMethod.code;
    if (code === "manual_gcash") {
      if (!instructions.gcashName && !instructions.gcashNumber) {
        return (
          <div className="pay-instructions-box">
            <strong>Manual GCash Instructions</strong>
            <span>Ask your group Treasurer to add the recipient GCash number, or confirm the number directly before sending.</span>
          </div>
        );
      }
      return (
        <div className="pay-instructions-box">
          <strong>Send GCash to:</strong>
          {instructions.gcashName && (
            <div className="pay-instructions-row">
              <span>Account name</span>
              <strong>{instructions.gcashName}</strong>
            </div>
          )}
          {instructions.gcashNumber && (
            <div className="pay-instructions-row">
              <span>GCash number</span>
              <strong>{instructions.gcashNumber}</strong>
            </div>
          )}
        </div>
      );
    }
    if (code === "bank_transfer") {
      if (!instructions.bankName && !instructions.bankAccountNumber) {
        return (
          <div className="pay-instructions-box">
            <strong>Bank Transfer Instructions</strong>
            <span>Confirm your Treasurer’s bank account details, then enter your InstaPay / PESONet reference below.</span>
          </div>
        );
      }
      return (
        <div className="pay-instructions-box">
          <strong>Bank Transfer Details:</strong>
          {instructions.bankName && (
            <div className="pay-instructions-row">
              <span>Bank</span>
              <strong>{instructions.bankName}</strong>
            </div>
          )}
          {instructions.bankAccountName && (
            <div className="pay-instructions-row">
              <span>Account name</span>
              <strong>{instructions.bankAccountName}</strong>
            </div>
          )}
          {instructions.bankAccountNumber && (
            <div className="pay-instructions-row">
              <span>Account number</span>
              <strong>{instructions.bankAccountNumber}</strong>
            </div>
          )}
        </div>
      );
    }
    if (code === "cash") {
      return (
        <div className="pay-instructions-box">
          <strong>Cash Payment Notes</strong>
          <span>
            {instructions.cashNotes ||
              "Hand cash directly to the group Treasurer or payer, then submit this log for Treasurer confirmation."}
          </span>
        </div>
      );
    }
    if (code === "other") {
      return (
        <div className="pay-instructions-box">
          <strong>Payment Instructions</strong>
          <span>
            {instructions.otherNotes ||
              "Follow your group's agreed payment method and attach a reference or proof screenshot below."}
          </span>
        </div>
      );
    }
    return null;
  };

  const renderPaymentCard = (p: PaymentItem, showVerifyControls: boolean) => {
    const isPendingManual = p.status === "pending" || p.status === "pending_verification";
    const isOwn = Boolean(currentUserId && p.userId === currentUserId);
    const isP2p = Boolean(p.recipientUserId);
    const canActOnThisPayment =
      typeof p.canVerify === "boolean"
        ? p.canVerify
        : isP2p
          ? Boolean(currentUserId && p.recipientUserId === currentUserId && !isOwn)
          : canReview && !isOwn;
    const showHistory = expandedHistoryId === p.id;
    return (
      <div key={p.id} className="gai-payment-row">
        <div className="gai-payment-top">
          <div>
            <strong>
              ₱{p.amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </strong>
            <span className="gai-payment-sub">
              {" "}· {p.submittedByName} · {formatMethodLabel(p.paymentMethod)}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {p.gatewayMode === "sandbox" && (
              <span className="pay-mode-pill sandbox">Sandbox</span>
            )}
            <span className={`pay-status-pill ${p.status}`}>{p.statusLabel}</span>
          </div>
        </div>

        <div className="gai-payment-meta">
          <span>Group: {roomName}</span>
          {p.referenceNumber && <span>Ref: {p.referenceNumber}</span>}
          {p.recipientName && <span>To: {p.recipientName}</span>}
          <span>
            {p.transactionDate || new Date(p.createdAt).toLocaleDateString("en-PH")}
            {p.transactionTime ? ` ${p.transactionTime}` : ""}
          </span>
        </div>

        {p.proofUrl && (
          <div className="pay-proof-thumb">
            <img
              src={p.proofUrl}
              alt="Payment proof attachment"
              onClick={() => setLightboxUrl(p.proofUrl!)}
            />
            <button
              type="button"
              className="rscan-btn-secondary"
              onClick={() => setLightboxUrl(p.proofUrl!)}
            >
              View Proof
            </button>
          </div>
        )}
        {!p.proofUrl && p.hasProof && reviewingId !== p.id && isPendingManual && (canActOnThisPayment || isOwn) && (
          <PrivateProof id={p.id} />
        )}

        {p.status === "verified" && p.verifiedByName && (
          <p className="gai-payment-note">
            {isP2p ? `Confirmed received by ${p.verifiedByName}` : `Approved by Treasurer ${p.verifiedByName}`}
            {p.verifiedAt ? ` on ${new Date(p.verifiedAt).toLocaleDateString("en-PH")}` : ""}
          </p>
        )}
        {p.status === "paid" && (
          <p className="gai-payment-note">
            Confirmed via PayMongo{p.gatewayMode === "sandbox" ? " (Sandbox)" : ""}
            {p.verifiedAt ? ` on ${new Date(p.verifiedAt).toLocaleDateString("en-PH")}` : ""}
          </p>
        )}
        {p.status === "rejected" && p.rejectionReason && (
          <p className="gai-payment-note rejected">Rejection reason: {p.rejectionReason}</p>
        )}

        <div className="gai-review-actions" style={{ marginTop: 8 }}>
          {p.paymentChannel === "paymongo" &&
            (p.status === "pending" || p.status === "processing") && (
              <>
                {p.gatewayCheckoutUrl && (
                  <a
                    href={p.gatewayCheckoutUrl}
                    className="rscan-btn-secondary"
                    style={{ textDecoration: "none" }}
                  >
                    <ExternalLink size={13} /> Resume Checkout
                  </a>
                )}
                <button
                  type="button"
                  className="rscan-btn-secondary"
                  disabled={checkingId === p.id}
                  onClick={() => checkServerPaymentStatus(p.id)}
                >
                  {checkingId === p.id ? (
                    <Loader2 size={13} className="rscan-spin" />
                  ) : (
                    <RefreshCw size={13} />
                  )}{" "}
                  Check Status
                </button>
              </>
            )}

          {p.statusHistory && p.statusHistory.length > 0 && (
            <button
              type="button"
              className="rscan-btn-secondary"
              onClick={() => setExpandedHistoryId(showHistory ? null : p.id)}
            >
              <Clock size={13} /> {showHistory ? "Hide History" : `History (${p.statusHistory.length})`}
            </button>
          )}
        </div>

        {showHistory && p.statusHistory && (
          <div className="pay-history-timeline">
            {p.statusHistory.map((h) => (
              <div key={h.id}>
                <strong>{h.toStatus}</strong> ({h.source}) —{" "}
                {h.note || "Status updated"} ·{" "}
                {new Date(h.createdAt).toLocaleString("en-PH")}
              </div>
            ))}
          </div>
        )}

        {showVerifyControls &&
          isPendingManual &&
          p.paymentChannel !== "paymongo" &&
          canActOnThisPayment && (
            <div className="gai-review-box">
              {rejectingId === p.id ? (
                <div className="gai-reject-form">
                  <input
                    type="text"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Reason for rejection (required)..."
                  />
                  <div className="gai-review-actions">
                    <button
                      type="button"
                      className="gai-btn-reject"
                      disabled={reviewingId === p.id}
                      onClick={() => handleReview(p.id, "reject")}
                    >
                      Confirm Reject
                    </button>
                    <button
                      type="button"
                      className="rscan-btn-secondary"
                      onClick={() => {
                        setRejectingId(null);
                        setRejectReason("");
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="gai-review-actions">
                  <button
                    type="button"
                    className="gai-btn-approve"
                    disabled={reviewingId === p.id}
                    onClick={() => handleReview(p.id, "approve")}
                  >
                    <Check size={14} /> {isP2p ? "Confirm Received" : "Approve Payment"}
                  </button>
                  <button
                    type="button"
                    className="gai-btn-reject"
                    disabled={reviewingId === p.id}
                    onClick={() => {
                      setRejectingId(p.id);
                      setRejectReason("");
                    }}
                  >
                    <XCircle size={14} /> Reject
                  </button>
                </div>
              )}
            </div>
          )}

        {showVerifyControls &&
          isPendingManual &&
          p.paymentChannel !== "paymongo" &&
          !canActOnThisPayment && (
            <p className="gai-hint">
              {isP2p && isOwn
                ? `Waiting for ${p.recipientName || "the recipient"} to confirm receipt of your payment.`
                : isP2p
                  ? `Only the actual recipient (${p.recipientName || "expense payer"}) can confirm or reject this P2P payment.`
                  : isOwn
                    ? "Awaiting review from another group Treasurer (self-approval is blocked)."
                    : "Awaiting Treasurer verification."}
            </p>
          )}
      </div>
    );
  };

  return (
    <div className="gai-panel">
      {/* Sub-navigation: Make Payment | Payment History | Treasurer Verification */}
      <div className="pay-subtabs" role="tablist" aria-label="Payment sections">
        <button
          type="button"
          role="tab"
          aria-selected={view === "pay"}
          onClick={() => setView("pay")}
        >
          <CreditCard size={14} /> Pay Now
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "history"}
          onClick={() => setView("history")}
        >
          <History size={14} /> History ({payments.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "treasurer"}
          onClick={() => setView("treasurer")}
        >
          <ShieldCheck size={14} /> Verify ({actionableVerificationPayments.length})
        </button>
      </div>

      {error && (
        <div className="rscan-alert error" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rscan-alert ok" role="status">
          <CheckCircle2 size={16} />
          <span>{notice}</span>
        </div>
      )}

      {/* TAB 1: P2P GCASH QR + OTHER PAYMENT METHODS */}
      {view === "pay" && (
        <div className="gai-card">
          {!myGcashRegistered && !qrBannerDismissed && (
            <div className="p2p-qr-banner">
              <div className="p2p-qr-banner-copy">
                <QrCode size={18} style={{ color: "#007dfe", flex: "none", marginTop: 2 }} />
                <div>
                  <strong>Register your personal GCash QR</strong>
                  <span>
                    Upload your GCash QR in Profile Settings so groupmates can scan and pay you
                    directly whenever you cover an expense.
                  </span>
                </div>
              </div>
              <div className="p2p-qr-banner-actions">
                {onOpenProfileQr && (
                  <button
                    type="button"
                    className="rscan-btn-primary"
                    onClick={onOpenProfileQr}
                  >
                    <QrCode size={13} /> Register QR
                  </button>
                )}
                <button
                  type="button"
                  className="rscan-btn-secondary"
                  aria-label="Dismiss QR reminder"
                  onClick={() => setQrBannerDismissed(true)}
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          )}

          <div className="pay-summary-strip">
            <div>
              <small>{roomName}</small>
              <div style={{ fontWeight: 800, fontSize: 15 }}>
                {amountDue !== null && amountDue < 0
                  ? "Your current amount due"
                  : "Record a group repayment"}
              </div>
            </div>
            {amountDue !== null && amountDue < 0 && (
              <div className="pay-summary-amt">
                ₱{Math.abs(amountDue).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            )}
          </div>

          <div className="p2p-mode-switch" role="group" aria-label="Payment flow">
            <button
              type="button"
              aria-pressed={payFlowMode === "p2p"}
              onClick={() => {
                setPayFlowMode("p2p");
                setError("");
              }}
            >
              <QrCode size={14} /> Direct P2P GCash QR
            </button>
            <button
              type="button"
              aria-pressed={payFlowMode === "other"}
              onClick={() => {
                setPayFlowMode("other");
                setError("");
              }}
            >
              <CreditCard size={14} /> Other Methods / PayMongo
            </button>
          </div>

          {payFlowMode === "p2p" ? (
            <>
              <div className="pay-section-label">
                <span>1. Select an Expense You Owe</span>
                <span className="pay-mode-pill">Partial Payments Supported</span>
              </div>

              {loadingList ? (
                <p className="gai-hint">Loading your expense balances…</p>
              ) : obligations.length === 0 ? (
                <div className="pay-instructions-box">
                  <strong>All settled!</strong>
                  <span>
                    You have no unpaid expense shares owed to other members in {roomName}. You can
                    still use <strong>Other Methods / PayMongo</strong> for general repayments.
                  </span>
                </div>
              ) : (
                <div className="p2p-obligations-list">
                  {obligations.map((ob) => {
                    const isSelected = ob.expenseId === selectedObligationId;
                    const statusText =
                      ob.status === "settled"
                        ? "Settled"
                        : ob.status === "pending"
                          ? "Pending Confirmation"
                          : ob.status === "partial"
                            ? "Partially Paid"
                            : "Unpaid";
                    return (
                      <button
                        key={ob.expenseId}
                        type="button"
                        className="p2p-obligation-card"
                        aria-pressed={isSelected}
                        onClick={() => selectObligation(ob)}
                      >
                        <div className="p2p-obligation-top">
                          <div>
                            <div className="p2p-obligation-title">{ob.expenseTitle}</div>
                            <div className="p2p-obligation-recipient">
                              Pay directly to <strong>{ob.recipient.name}</strong> ·{" "}
                              {ob.expenseDate.slice(0, 10)}
                            </div>
                          </div>
                          <span className={`pay-status-pill ${ob.status}`}>{statusText}</span>
                        </div>
                        <div className="p2p-obligation-stats">
                          <div>
                            <span>Your Share</span>
                            <strong>{formatPhp(ob.shareAmount)}</strong>
                          </div>
                          <div>
                            <span>Paid</span>
                            <strong>{formatPhp(ob.paidAmount)}</strong>
                          </div>
                          <div>
                            <span>Pending</span>
                            <strong>{formatPhp(ob.pendingAmount)}</strong>
                          </div>
                          <div>
                            <span>Remaining</span>
                            <strong>{formatPhp(ob.remainingAmount)}</strong>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedObligation && (
                <>
                  <div className="pay-section-label" style={{ marginTop: 10 }}>
                    <span>2. Scan {selectedObligation.recipient.name}&apos;s Personal GCash QR</span>
                    <span className="pay-mode-pill live">
                      <UserCheck size={11} /> Auto-Identified Recipient
                    </span>
                  </div>

                  <div className="p2p-recipient-qr-box">
                    <div className="p2p-recipient-qr-head">
                      <strong>
                        Recipient: {selectedObligation.recipient.name} (paid{" "}
                        {selectedObligation.expenseTitle})
                      </strong>
                    </div>

                    {selectedObligation.recipient.hasGcashQr &&
                    selectedObligation.recipient.gcashQrUrl ? (
                      <div className="p2p-recipient-qr-body">
                        <div
                          className="p2p-qr-frame"
                          role="button"
                          tabIndex={0}
                          title="Click to enlarge QR code"
                          onClick={() =>
                            setLightboxUrl(selectedObligation.recipient.gcashQrUrl!)
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setLightboxUrl(selectedObligation.recipient.gcashQrUrl!);
                            }
                          }}
                        >
                          <img
                            src={selectedObligation.recipient.gcashQrUrl}
                            alt={`${selectedObligation.recipient.name}'s GCash QR code`}
                          />
                        </div>
                        <div className="p2p-recipient-details">
                          <div>
                            <small style={{ color: "var(--muted)" }}>GCash Account Name</small>
                            <div style={{ fontWeight: 800 }}>
                              {selectedObligation.recipient.gcashAccountName ||
                                selectedObligation.recipient.name}
                            </div>
                          </div>
                          {selectedObligation.recipient.gcashNumber && (
                            <div>
                              <small style={{ color: "var(--muted)" }}>GCash Mobile Number</small>
                              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <strong>{selectedObligation.recipient.gcashNumber}</strong>
                                <button
                                  type="button"
                                  className="rscan-btn-secondary"
                                  onClick={() => {
                                    navigator.clipboard
                                      ?.writeText(selectedObligation.recipient.gcashNumber || "")
                                      .catch(() => {});
                                    setCopiedGcashNum(true);
                                    window.setTimeout(() => setCopiedGcashNum(false), 1800);
                                  }}
                                >
                                  {copiedGcashNum ? <Check size={12} /> : <Copy size={12} />}
                                  {copiedGcashNum ? "Copied" : "Copy"}
                                </button>
                              </div>
                            </div>
                          )}
                          <button
                            type="button"
                            className="rscan-btn-secondary"
                            style={{ alignSelf: "flex-start" }}
                            onClick={() =>
                              setLightboxUrl(selectedObligation.recipient.gcashQrUrl!)
                            }
                          >
                            <ZoomIn size={13} /> Enlarge QR to Scan
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="p2p-qr-missing">
                        <AlertTriangle size={16} style={{ flex: "none", marginTop: 2 }} />
                        <div>
                          <strong>
                            {selectedObligation.recipient.name} hasn&apos;t uploaded a personal GCash
                            QR yet.
                          </strong>
                          <div>
                            Ask them to upload their QR under <strong>Profile → GCash QR</strong>
                            {selectedObligation.recipient.gcashNumber
                              ? `, or send to their registered GCash number: ${selectedObligation.recipient.gcashNumber}.`
                              : ". You can still submit proof below once you send directly to them."}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {selectedObligation.availableToSubmitAmount <= 0 ? (
                    <div className="pay-instructions-box" style={{ marginTop: 8 }}>
                      <strong>
                        {selectedObligation.status === "settled"
                          ? "This expense share is fully settled!"
                          : "Full remaining balance is pending recipient confirmation."}
                      </strong>
                      <span>
                        {selectedObligation.status === "settled"
                          ? "No further payment is needed for this expense."
                          : `${selectedObligation.recipient.name} needs to confirm or reject your pending submission before you can submit more.`}
                      </span>
                    </div>
                  ) : (
                    <form
                      className="gai-form"
                      style={{ marginTop: 10 }}
                      onSubmit={handleSubmitP2pPayment}
                    >
                      <div className="pay-section-label">
                        <span>3. Enter Amount (Full or Partial) &amp; Upload Proof</span>
                        <span className="pay-mode-pill">
                          Max: {formatPhp(selectedObligation.availableToSubmitAmount)}
                        </span>
                      </div>

                      <div className="p2p-quick-amounts">
                        <button
                          type="button"
                          className="p2p-quick-chip"
                          onClick={() =>
                            setAmount(String(selectedObligation.availableToSubmitAmount))
                          }
                        >
                          Pay Full ({formatPhp(selectedObligation.availableToSubmitAmount)})
                        </button>
                        {selectedObligation.availableToSubmitAmount >= 2 && (
                          <button
                            type="button"
                            className="p2p-quick-chip"
                            onClick={() =>
                              setAmount(
                                String(
                                  Math.round(
                                    (selectedObligation.availableToSubmitAmount / 2) * 100
                                  ) / 100
                                )
                              )
                            }
                          >
                            Pay 50% Partial (
                            {formatPhp(
                              Math.round(
                                (selectedObligation.availableToSubmitAmount / 2) * 100
                              ) / 100
                            )}
                            )
                          </button>
                        )}
                      </div>

                      <div className="rscan-grid">
                        <label className="rscan-field">
                          <span>Amount Sent (PHP) *</span>
                          <input
                            type="number"
                            min="0.01"
                            max={selectedObligation.availableToSubmitAmount}
                            step="0.01"
                            required
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            placeholder="0.00"
                          />
                        </label>
                        <label className="rscan-field">
                          <span>GCash Reference Number *</span>
                          <input
                            type="text"
                            required
                            minLength={3}
                            maxLength={120}
                            value={referenceNumber}
                            onChange={(e) => setReferenceNumber(e.target.value)}
                            placeholder="e.g. 9012 3456 78901"
                          />
                        </label>
                      </div>

                      {/* Mandatory Transaction Proof Screenshot */}
                      <div className="gai-proof-upload">
                        {!file ? (
                          <div className="gai-upload-bar">
                            <button
                              type="button"
                              className="rscan-btn-secondary"
                              onClick={() => fileRef.current?.click()}
                            >
                              <Upload size={14} /> Upload GCash Receipt Screenshot *
                            </button>
                            <button
                              type="button"
                              className="rscan-btn-secondary"
                              onClick={() => cameraRef.current?.click()}
                            >
                              <Camera size={14} /> Take Photo
                            </button>
                          </div>
                        ) : (
                          <div className="gai-proof-preview">
                            {previewUrl && <img src={previewUrl} alt="GCash proof preview" />}
                            <div className="gai-proof-actions">
                              <button
                                type="button"
                                className="rscan-btn-primary"
                                disabled={scanning}
                                onClick={handleScanProof}
                              >
                                {scanning ? (
                                  <>
                                    <Loader2 size={14} className="rscan-spin" /> Extracting with AI…
                                  </>
                                ) : (
                                  <>
                                    <Sparkles size={14} /> Auto-fill with Gemini AI
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                className="rscan-btn-secondary"
                                disabled={scanning}
                                onClick={() => {
                                  setFile(null);
                                  if (previewUrl) URL.revokeObjectURL(previewUrl);
                                  setPreviewUrl(null);
                                  setCompressedProofUrl(null);
                                }}
                              >
                                <Trash2 size={14} /> Remove
                              </button>
                            </div>
                          </div>
                        )}
                        <input
                          ref={fileRef}
                          type="file"
                          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                          hidden
                          onChange={(e) => onSelectFile(e.target.files?.[0])}
                        />
                        <input
                          ref={cameraRef}
                          type="file"
                          accept="image/*"
                          capture="environment"
                          hidden
                          onChange={(e) => onSelectFile(e.target.files?.[0])}
                        />
                      </div>

                      <label className="rscan-field">
                        <span>Transaction Date</span>
                        <input
                          type="date"
                          value={transactionDate}
                          onChange={(e) => setTransactionDate(e.target.value)}
                        />
                      </label>

                      <p className="gai-hint">
                        Status starts as <strong>Awaiting Verification</strong>. Only{" "}
                        <strong>{selectedObligation.recipient.name}</strong> (the actual recipient)
                        can confirm receipt and deduct this from your balance.
                      </p>

                      <button type="submit" className="rscan-btn-primary" disabled={submitting}>
                        {submitting ? (
                          <>
                            <Loader2 size={14} className="rscan-spin" /> Submitting…
                          </>
                        ) : (
                          <>
                            <Check size={14} /> Submit P2P Payment to{" "}
                            {selectedObligation.recipient.name}
                          </>
                        )}
                      </button>
                    </form>
                  )}
                </>
              )}
            </>
          ) : (
            <>
          {/* Digital Payment Methods (PayMongo — shown ONLY when configured) */}
          <div className="pay-section-label">
            <span>Digital Payments (PayMongo)</span>
            {gatewayConfigured && gatewayMode ? (
              <span className={`pay-mode-pill ${gatewayMode}`}>
                {gatewayMode === "sandbox" ? "Sandbox Mode" : "Live Mode"}
              </span>
            ) : (
              <span className="pay-mode-pill">Not Configured</span>
            )}
          </div>

          {gatewayConfigured && digitalMethods.length > 0 ? (
            <div className="pay-grid">
              {digitalMethods.map((m) => (
                <button
                  key={m.code}
                  type="button"
                  className="pay-method-card"
                  aria-pressed={selectedMethod.code === m.code}
                  onClick={() => {
                    setSelectedMethod(m);
                    setError("");
                  }}
                >
                  <div className="pay-method-top">
                    <span className="pay-logo-wrap">
                      <MethodLogo code={m.code} />
                      <span>{m.name}</span>
                    </span>
                    {m.badge && (
                      <span className={`pay-mode-pill ${gatewayMode === "sandbox" ? "sandbox" : "live"}`}>
                        {m.badge}
                      </span>
                    )}
                  </div>
                  <p className="pay-method-desc">{m.description}</p>
                </button>
              ))}
            </div>
          ) : (
            <p className="gai-hint" style={{ marginTop: 0 }}>
              Instant GCash, Maya, and QR Ph checkout will appear here automatically once{" "}
              <code>PAYMONGO_SECRET_KEY</code> (sandbox or live) is configured in{" "}
              <code>backend/.env</code>. Use any manual payment method below in the meantime.
            </p>
          )}

          {/* Manual Payment Methods */}
          <div className="pay-section-label" style={{ marginTop: 10 }}>
            <span>Manual Payments (Treasurer Verification)</span>
          </div>
          <div className="pay-grid">
            {manualMethods.map((m) => (
              <button
                key={m.code}
                type="button"
                className="pay-method-card"
                aria-pressed={selectedMethod.code === m.code}
                onClick={() => {
                  setSelectedMethod(m);
                  setError("");
                }}
              >
                <div className="pay-method-top">
                  <span className="pay-logo-wrap">
                    <MethodLogo code={m.code} />
                    <span>{m.name}</span>
                  </span>
                </div>
                <p className="pay-method-desc">{m.description}</p>
              </button>
            ))}
          </div>

          {/* CHECKOUT OR MANUAL SUBMISSION FORM */}
          <form
            className="gai-form"
            style={{ marginTop: 10 }}
            onSubmit={
              selectedMethod.channel === "paymongo"
                ? handleStartPayMongoCheckout
                : handleSubmitManualPayment
            }
          >
            {payableExpenses.length > 0 && (
              <label className="rscan-field">
                <span>Link to Expense (optional)</span>
                <select
                  className="pay-select"
                  value={selectedExpenseId}
                  onChange={(e) => setSelectedExpenseId(e.target.value)}
                >
                  <option value="">General group repayment</option>
                  {payableExpenses.map((exp) => (
                    <option key={exp.id} value={exp.id}>
                      {exp.title} — ₱{exp.amount.toLocaleString("en-PH")} ({exp.date.slice(0, 10)})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="rscan-grid">
              <label className="rscan-field">
                <span>Amount (PHP) *</span>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                />
              </label>
              <label className="rscan-field">
                <span>Selected Method</span>
                <input type="text" readOnly value={selectedMethod.name} />
              </label>
            </div>

            {selectedMethod.channel === "paymongo" ? (
              <>
                <div className="pay-instructions-box">
                  <strong>Secure PayMongo Checkout ({gatewayMode === "sandbox" ? "Sandbox" : "Live"})</strong>
                  <span>
                    You will be redirected to PayMongo to complete your{" "}
                    <strong>{selectedMethod.name}</strong> payment. Your balance updates only after
                    PayMongo confirms the transaction via verified webhook.
                  </span>
                </div>
                <button type="submit" className="rscan-btn-primary" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 size={15} className="rscan-spin" /> Creating Checkout…
                    </>
                  ) : (
                    <>
                      <ExternalLink size={15} /> Proceed to {selectedMethod.name} Payment
                    </>
                  )}
                </button>
              </>
            ) : (
              <>
                {renderInstructionsForMethod()}

                {/* Proof Upload + Optional Gemini AI Extraction */}
                <div className="gai-proof-upload">
                  {!file ? (
                    <div className="gai-upload-bar">
                      <button
                        type="button"
                        className="rscan-btn-secondary"
                        onClick={() => fileRef.current?.click()}
                      >
                        <Upload size={14} /> Upload Payment Proof
                      </button>
                      <button
                        type="button"
                        className="rscan-btn-secondary"
                        onClick={() => cameraRef.current?.click()}
                      >
                        <Camera size={14} /> Take Photo
                      </button>
                    </div>
                  ) : (
                    <div className="gai-proof-preview">
                      {previewUrl && <img src={previewUrl} alt="Payment proof preview" />}
                      <div className="gai-proof-actions">
                        <button
                          type="button"
                          className="rscan-btn-primary"
                          disabled={scanning}
                          onClick={handleScanProof}
                        >
                          {scanning ? (
                            <>
                              <Loader2 size={14} className="rscan-spin" /> Extracting with AI…
                            </>
                          ) : (
                            <>
                              <Sparkles size={14} /> Auto-fill with Gemini AI
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          className="rscan-btn-secondary"
                          disabled={scanning}
                          onClick={() => {
                            setFile(null);
                            if (previewUrl) URL.revokeObjectURL(previewUrl);
                            setPreviewUrl(null);
                            setCompressedProofUrl(null);
                          }}
                        >
                          <Trash2 size={14} /> Remove
                        </button>
                      </div>
                    </div>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    hidden
                    onChange={(e) => onSelectFile(e.target.files?.[0])}
                  />
                  <input
                    ref={cameraRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    hidden
                    onChange={(e) => onSelectFile(e.target.files?.[0])}
                  />
                </div>

                {(warnings.length > 0 || possibleDuplicate) && (
                  <div className="rscan-alert warn">
                    <AlertTriangle size={15} />
                    <ul>
                      {possibleDuplicate && (
                        <li>Possible duplicate payment proof or reference detected in this group.</li>
                      )}
                      {warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="rscan-grid">
                  <label className="rscan-field">
                    <span>Reference Number {selectedMethod.code === "cash" ? "(optional)" : "*"}</span>
                    <input
                      type="text"
                      value={referenceNumber}
                      onChange={(e) => setReferenceNumber(e.target.value)}
                      placeholder="e.g. GCASH-9084127"
                    />
                  </label>
                  <label className="rscan-field">
                    <span>Transaction Date</span>
                    <input
                      type="date"
                      value={transactionDate}
                      onChange={(e) => setTransactionDate(e.target.value)}
                    />
                  </label>
                  <label className="rscan-field">
                    <span>Sender Name</span>
                    <input
                      type="text"
                      value={payerName}
                      onChange={(e) => setPayerName(e.target.value)}
                      placeholder="Your name"
                    />
                  </label>
                  <label className="rscan-field">
                    <span>Recipient Name</span>
                    <input
                      type="text"
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                      placeholder="Treasurer or payer name"
                    />
                  </label>
                </div>

                <p className="gai-hint">
                  Manual submissions start as <strong>Awaiting Verification</strong> and never count as paid until a Treasurer approves them.
                </p>

                <button type="submit" className="rscan-btn-primary" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 size={14} className="rscan-spin" /> Submitting…
                    </>
                  ) : (
                    <>
                      <Check size={14} /> Submit for Treasurer Verification
                    </>
                  )}
                </button>
              </>
            )}
          </form>
            </>
          )}
        </div>
      )}

      {/* TAB 2: PAYMENT HISTORY */}
      {view === "history" && (
        <div className="gai-card">
          <div className="gai-card-head">
            <div className="gai-card-title">
              <History size={16} />
              <h3>Payment History</h3>
            </div>
            <button type="button" className="rscan-btn-secondary" onClick={() => loadAll()}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          {loadingList ? (
            <p className="gai-hint">Loading payment history…</p>
          ) : payments.length === 0 ? (
            <p className="gai-hint">No payments recorded for {roomName} yet.</p>
          ) : (
            <div className="gai-payment-list">
              {payments.map((p) => renderPaymentCard(p, true))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: INCOMING RECIPIENT & TREASURER VERIFICATION */}
      {view === "treasurer" && (
        <div className="gai-card">
          <div className="gai-card-head">
            <div className="gai-card-title">
              <ShieldCheck size={16} />
              <h3>Incoming Verification Queue</h3>
            </div>
            {canReview && (
              <button
                type="button"
                className="rscan-btn-secondary"
                onClick={() => {
                  setDraftInstructions(instructions);
                  setEditingInstructions((v) => !v);
                }}
              >
                <Settings2 size={13} /> {editingInstructions ? "Close Instructions" : "Payment Instructions"}
              </button>
            )}
          </div>

          <p className="gai-hint" style={{ marginTop: 0 }}>
            Incoming P2P GCash repayments can only be confirmed or rejected by the actual recipient.
            General manual payments are verified by group Treasurers.
          </p>

          {canReview && editingInstructions && (
            <form className="gai-form" onSubmit={handleSaveInstructions} style={{ marginBottom: 12 }}>
              <p className="gai-hint" style={{ marginTop: 0 }}>
                Configure where group members should send manual GCash, Bank Transfer, or Cash repayments.
              </p>
              <div className="rscan-grid">
                <label className="rscan-field">
                  <span>GCash Account Name</span>
                  <input
                    type="text"
                    value={draftInstructions.gcashName || ""}
                    onChange={(e) => setDraftInstructions((d) => ({ ...d, gcashName: e.target.value }))}
                    placeholder="e.g. Juan Dela Cruz"
                  />
                </label>
                <label className="rscan-field">
                  <span>GCash Number</span>
                  <input
                    type="text"
                    value={draftInstructions.gcashNumber || ""}
                    onChange={(e) => setDraftInstructions((d) => ({ ...d, gcashNumber: e.target.value }))}
                    placeholder="e.g. 0917 123 4567"
                  />
                </label>
                <label className="rscan-field">
                  <span>Bank Name</span>
                  <input
                    type="text"
                    value={draftInstructions.bankName || ""}
                    onChange={(e) => setDraftInstructions((d) => ({ ...d, bankName: e.target.value }))}
                    placeholder="e.g. BPI / BDO / UnionBank"
                  />
                </label>
                <label className="rscan-field">
                  <span>Bank Account Number</span>
                  <input
                    type="text"
                    value={draftInstructions.bankAccountNumber || ""}
                    onChange={(e) =>
                      setDraftInstructions((d) => ({ ...d, bankAccountNumber: e.target.value }))
                    }
                    placeholder="Account number"
                  />
                </label>
                <label className="rscan-field">
                  <span>Bank Account Name</span>
                  <input
                    type="text"
                    value={draftInstructions.bankAccountName || ""}
                    onChange={(e) =>
                      setDraftInstructions((d) => ({ ...d, bankAccountName: e.target.value }))
                    }
                    placeholder="Account holder name"
                  />
                </label>
                <label className="rscan-field">
                  <span>Cash Hand-off Notes</span>
                  <input
                    type="text"
                    value={draftInstructions.cashNotes || ""}
                    onChange={(e) => setDraftInstructions((d) => ({ ...d, cashNotes: e.target.value }))}
                    placeholder="e.g. Give cash at class"
                  />
                </label>
              </div>
              <button type="submit" className="rscan-btn-primary" disabled={savingInstructions}>
                {savingInstructions ? "Saving…" : "Save Payment Instructions"}
              </button>
            </form>
          )}

          {loadingList ? (
            <p className="gai-hint">Loading pending submissions…</p>
          ) : pendingVerificationPayments.length === 0 ? (
            <p className="gai-hint">All caught up — no payments awaiting verification.</p>
          ) : (
            <div className="gai-payment-list">
              {actionableVerificationPayments.length > 0 && (
                <>
                  <div className="pay-section-label">
                    <span>Action Needed by You ({actionableVerificationPayments.length})</span>
                  </div>
                  {actionableVerificationPayments.map((p) => renderPaymentCard(p, true))}
                </>
              )}
              {pendingVerificationPayments.filter(
                (p) => !actionableVerificationPayments.some((a) => a.id === p.id)
              ).length > 0 && (
                <>
                  <div className="pay-section-label" style={{ marginTop: 10 }}>
                    <span>Awaiting Other Recipients / Treasurers</span>
                  </div>
                  {pendingVerificationPayments
                    .filter((p) => !actionableVerificationPayments.some((a) => a.id === p.id))
                    .map((p) => renderPaymentCard(p, true))}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Proof Image Lightbox */}
      {lightboxUrl && (
        <div
          className="pay-proof-lightbox"
          role="dialog"
          aria-label="Payment proof full preview"
          onClick={() => setLightboxUrl(null)}
        >
          <div style={{ position: "relative" }} onClick={(e) => e.stopPropagation()}>
            <img src={lightboxUrl} alt="Uploaded payment proof" />
            <button
              type="button"
              className="rscan-btn-secondary"
              style={{ position: "absolute", top: 10, right: 10, background: "#10110e", color: "#fff" }}
              onClick={() => setLightboxUrl(null)}
            >
              <X size={15} /> Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
