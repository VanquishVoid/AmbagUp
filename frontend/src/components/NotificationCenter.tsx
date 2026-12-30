"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  ReceiptText,
  XCircle,
} from "lucide-react";
import { dropdownVariants } from "@/lib/motion";

export interface NotificationItem {
  id: string;
  roomId: string;
  roomName: string;
  title: string;
  subtitle: string;
  status: "pending" | "approved" | "rejected" | "completed";
  actionNeeded?: boolean;
  targetTab: "expenses" | "repayments";
  createdAt: string;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString("en-PH", { month: "short", day: "numeric" });
}

export default function NotificationCenter({
  notifications,
  readIds,
  onMarkRead,
  onMarkAllRead,
  onSelect,
}: {
  notifications: NotificationItem[];
  readIds: Set<string>;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onSelect: (item: NotificationItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "action">("all");
  const containerRef = useRef<HTMLDivElement>(null);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !readIds.has(n.id)).length,
    [notifications, readIds]
  );

  const actionCount = useMemo(
    () => notifications.filter((n) => n.actionNeeded).length,
    [notifications]
  );

  const visibleItems = useMemo(
    () => (filter === "action" ? notifications.filter((n) => n.actionNeeded) : notifications),
    [notifications, filter]
  );

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const statusLabel = (st: NotificationItem["status"]) => {
    if (st === "pending") return "Pending";
    if (st === "approved") return "Approved";
    if (st === "rejected") return "Rejected";
    return "Completed";
  };

  return (
    <div className="notif-wrap" ref={containerRef}>
      <button
        type="button"
        className="header-icon-btn"
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="menu"
        title="Notifications"
        onClick={() => setOpen((v) => !v)}
      >
        <Bell />
        <AnimatePresence>
          {unreadCount > 0 && (
            <motion.span
              className="notif-badge"
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.4, opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              {unreadCount > 9 ? "9+" : unreadCount}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            className="notif-dropdown"
            role="menu"
            aria-label="Notification center"
            variants={dropdownVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
          >
            <div className="notif-head">
              <div className="notif-head-title">
                <span>Notifications</span>
                {unreadCount > 0 && (
                  <span className="act-status-badge pending">{unreadCount} new</span>
                )}
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="notif-mark-btn"
                  onClick={onMarkAllRead}
                >
                  <CheckCheck size={13} /> Mark read
                </button>
              )}
            </div>

            <div className="notif-filters" role="group" aria-label="Filter notifications">
              <button
                type="button"
                aria-pressed={filter === "all"}
                onClick={() => setFilter("all")}
              >
                All ({notifications.length})
              </button>
              <button
                type="button"
                aria-pressed={filter === "action"}
                onClick={() => setFilter("action")}
              >
                Action Needed ({actionCount})
              </button>
            </div>

            <div className="notif-list">
              {visibleItems.length === 0 ? (
                <div className="notif-empty">
                  <Bell size={22} />
                  <span>
                    {filter === "action"
                      ? "No incoming payments waiting for your verification."
                      : "You're all caught up!"}
                  </span>
                </div>
              ) : (
                visibleItems.map((item) => {
                  const isUnread = !readIds.has(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      className={`notif-item${isUnread ? " unread" : ""}`}
                      onClick={() => {
                        onMarkRead(item.id);
                        setOpen(false);
                        onSelect(item);
                      }}
                    >
                      <span className={`act-node ${item.status}`} style={{ width: 30, height: 30 }}>
                        {item.status === "pending" ? (
                          <Clock size={14} />
                        ) : item.status === "approved" ? (
                          <CheckCircle2 size={14} />
                        ) : item.status === "rejected" ? (
                          <XCircle size={14} />
                        ) : (
                          <ReceiptText size={14} />
                        )}
                      </span>
                      <div className="notif-item-body">
                        <div className="notif-item-title">{item.title}</div>
                        <div className="notif-item-sub">{item.subtitle}</div>
                        <div className="notif-item-foot">
                          <span className={`act-status-badge ${item.status}`}>
                            {statusLabel(item.status)}
                          </span>
                          <span>
                            {item.roomName} · {formatRelativeTime(item.createdAt)}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
