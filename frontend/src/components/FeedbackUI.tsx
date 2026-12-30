"use client";

import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, Info, Loader2, X } from "lucide-react";
import {
  EASE_STANDARD,
  modalBackdropVariants,
  modalPanelVariants,
  toastVariants,
} from "@/lib/motion";

export interface ToastMessage {
  id: string;
  tone: "success" | "error" | "info";
  message: string;
}

export function AnimatedCheckmark({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flex: "none" }}
    >
      <motion.circle
        cx="12"
        cy="12"
        r="10"
        stroke="#16a34a"
        strokeWidth="2"
        initial={{ pathLength: 0, opacity: 0 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 0.25, ease: EASE_STANDARD }}
      />
      <motion.path
        d="M7.5 12.5L10.5 15.5L16.5 9.5"
        stroke="#16a34a"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.22, delay: 0.08, ease: EASE_STANDARD }}
      />
    </svg>
  );
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div className="dash-toast-viewport" aria-live="polite" aria-atomic="false">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            variants={toastVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            role={t.tone === "error" ? "alert" : "status"}
            className={`dash-toast ${t.tone}`}
          >
            {t.tone === "success" ? (
              <AnimatedCheckmark size={19} />
            ) : t.tone === "error" ? (
              <AlertCircle size={18} style={{ color: "#dc2626", flex: "none" }} />
            ) : (
              <Info size={18} style={{ color: "var(--muted)", flex: "none" }} />
            )}
            <span>{t.message}</span>
            <button
              type="button"
              className="dash-toast-close"
              aria-label="Dismiss notification"
              onClick={() => onDismiss(t.id)}
            >
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onCancel]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="dash-confirm-backdrop"
          variants={modalBackdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          onClick={() => {
            if (!busy) onCancel();
          }}
        >
          <motion.div
            className="dash-confirm-panel"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="dash-confirm-title"
            aria-describedby="dash-confirm-desc"
            variants={modalPanelVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="dash-confirm-title">{title}</h3>
            <p id="dash-confirm-desc">{description}</p>
            <div className="dash-confirm-actions">
              <button
                type="button"
                className="dash-confirm-cancel"
                disabled={busy}
                onClick={onCancel}
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                className={`dash-confirm-ok${danger ? " danger" : ""}`}
                disabled={busy}
                onClick={onConfirm}
              >
                {busy && <Loader2 size={14} className="dash-btn-spin" />}
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function GroupsListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            padding: "12px 6px",
            borderBottom: "1px solid var(--line)",
          }}
        >
          <div className="dash-skel" style={{ width: 88, height: 60, borderRadius: 10, flex: "none" }} />
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="dash-skel" style={{ width: "48%", height: 18 }} />
            <div className="dash-skel" style={{ width: "30%", height: 12 }} />
          </div>
          <div className="dash-skel" style={{ width: 74, height: 26, borderRadius: 8 }} />
        </div>
      ))}
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="wrap board" aria-label="Loading dashboard" role="status">
      <div className="hello">
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="dash-skel" style={{ width: 150, height: 12 }} />
          <div className="dash-skel" style={{ width: 240, height: 52 }} />
        </div>
        <div className="dash-skel" style={{ width: 146, height: 48, borderRadius: 32 }} />
      </div>
      <div className="dash-skel" style={{ width: "100%", height: 210, borderRadius: 22 }} />
      <div className="panels">
        <section>
          <div className="dash-skel" style={{ width: 180, height: 28, marginBottom: 16 }} />
          <GroupsListSkeleton rows={3} />
        </section>
        <section>
          <div className="dash-skel" style={{ width: 160, height: 28, marginBottom: 16 }} />
          <GroupsListSkeleton rows={3} />
        </section>
      </div>
    </div>
  );
}
