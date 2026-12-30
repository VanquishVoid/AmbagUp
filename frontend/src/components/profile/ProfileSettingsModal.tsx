"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Monitor,
  Moon,
  QrCode,
  ReceiptText,
  Shield,
  Sun,
  Trash2,
  Upload,
  User,
  Users,
  X,
  AlertCircle,
} from "lucide-react";
import { ThemeMode, useTheme } from "../ui/ThemeProvider";
import "./profile-settings.css";

export interface PrivacySettings {
  profileVisibility: "members" | "restricted";
  hideEmail: boolean;
  showAvatar: boolean;
  showActivityStats: boolean;
}

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  profileVisibility: "members",
  hideEmail: true,
  showAvatar: true,
  showActivityStats: true,
};

export interface GcashQrData {
  qrUrl: string | null;
  accountName: string | null;
  number: string | null;
  updatedAt?: string | null;
}

export interface ProfileData {
  id: string;
  name: string;
  email: string;
  avatarColor?: string;
  avatarUrl?: string | null;
  privacySettings?: PrivacySettings;
  themePreference?: ThemeMode;
  gcashQr?: GcashQrData;
  hasPassword?: boolean;
  provider: string;
  createdAt?: string;
}

interface ProfileSettingsModalProps {
  open: boolean;
  onClose: () => void;
  profile: ProfileData;
  groupsCount: number;
  expensesCount: number;
  initialSection?: "profile" | "gcash" | "privacy";
  demo?: boolean;
  onSaved: (updated: ProfileData, newToken?: string) => void;
  onSignOut: () => void;
}

const ACCEPTED_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function normalizePrivacy(input?: Partial<PrivacySettings>): PrivacySettings {
  return {
    profileVisibility: input?.profileVisibility === "restricted" ? "restricted" : "members",
    hideEmail: typeof input?.hideEmail === "boolean" ? input.hideEmail : true,
    showAvatar: typeof input?.showAvatar === "boolean" ? input.showAvatar : true,
    showActivityStats: typeof input?.showActivityStats === "boolean" ? input.showActivityStats : true,
  };
}

/**
 * Center-crops and compresses an uploaded image to a crisp 256x256 avatar data URI
 * so previewing, saving, and loading stay fast on both local and Cloudflare deployments.
 */
async function processAvatarFile(file: File): Promise<string> {
  if (!ACCEPTED_TYPES.includes(file.type.toLowerCase())) {
    throw new Error("Please upload a JPG, PNG, or WebP image.");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("Image must be 5 MB or smaller.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read that image. Try another file."));
      el.src = objectUrl;
    });

    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image processing is unavailable in this browser.");

    const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
    const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

    const webp = canvas.toDataURL("image/webp", 0.85);
    if (webp.startsWith("data:image/webp") && webp.length < 300_000) {
      return webp;
    }
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Preserves full aspect ratio (no cropping!) so QR finder patterns stay 100% scannable,
 * scaling down only if larger than 800px.
 */
async function processGcashQrFile(file: File): Promise<string> {
  if (!ACCEPTED_TYPES.includes(file.type.toLowerCase())) {
    throw new Error("Please upload a JPG, PNG, or WebP QR code image.");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("QR image must be 5 MB or smaller.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read that QR image. Try another file."));
      el.src = objectUrl;
    });

    const maxDim = 800;
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(nw, nh, 1));
    const w = Math.max(1, Math.round(nw * scale));
    const h = Math.max(1, Math.round(nh * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image processing is unavailable in this browser.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const png = canvas.toDataURL("image/png");
    if (png.length < 750_000) return png;
    const webp = canvas.toDataURL("image/webp", 0.9);
    if (webp.startsWith("data:image/webp") && webp.length < 750_000) return webp;
    return canvas.toDataURL("image/jpeg", 0.9);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export default function ProfileSettingsModal({
  open,
  onClose,
  profile,
  groupsCount,
  expensesCount,
  initialSection = "profile",
  demo = false,
  onSaved,
  onSignOut,
}: ProfileSettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const qrInputRef = useRef<HTMLInputElement>(null);
  const { mode: themeMode, resolvedTheme, setMode: setThemeMode } = useTheme();

  const initialPrivacy = useMemo(
    () => normalizePrivacy(profile.privacySettings),
    [profile.privacySettings]
  );

  const [section, setSection] = useState<"profile" | "gcash" | "privacy">("profile");
  const [name, setName] = useState(profile.name || "");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile.avatarUrl ?? null);
  const [privacy, setPrivacy] = useState<PrivacySettings>(initialPrivacy);
  const [gcashQrUrl, setGcashQrUrl] = useState<string | null>(profile.gcashQr?.qrUrl ?? null);
  const [gcashAccountName, setGcashAccountName] = useState(profile.gcashQr?.accountName ?? "");
  const [gcashNumber, setGcashNumber] = useState(profile.gcashQr?.number ?? "");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  // Account Security inline state
  const [showChangePw, setShowChangePw] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPwText, setShowPwText] = useState(false);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [securityError, setSecurityError] = useState("");
  const [securitySuccess, setSecuritySuccess] = useState("");

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      setName(profile.name || "");
      setAvatarUrl(profile.avatarUrl ?? null);
      setPrivacy(normalizePrivacy(profile.privacySettings));
      setGcashQrUrl(profile.gcashQr?.qrUrl ?? null);
      setGcashAccountName(profile.gcashQr?.accountName ?? "");
      setGcashNumber(profile.gcashQr?.number ?? "");
      setSection(initialSection || "profile");
      setError("");
      setSuccessMsg("");
      setConfirmDiscard(false);
      setConfirmSignOut(false);
      setShowChangePw(false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSecurityError("");
      setSecuritySuccess("");
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open, profile, initialSection]);

  const isNameDirty = name.trim() !== (profile.name || "").trim();
  const isAvatarDirty = (avatarUrl ?? null) !== (profile.avatarUrl ?? null);
  const isPrivacyDirty =
    privacy.profileVisibility !== initialPrivacy.profileVisibility ||
    privacy.hideEmail !== initialPrivacy.hideEmail ||
    privacy.showAvatar !== initialPrivacy.showAvatar ||
    privacy.showActivityStats !== initialPrivacy.showActivityStats;
  const isGcashQrDirty = (gcashQrUrl ?? null) !== (profile.gcashQr?.qrUrl ?? null);
  const isGcashAccDirty =
    gcashAccountName.trim() !== (profile.gcashQr?.accountName ?? "").trim();
  const isGcashNumDirty =
    gcashNumber.trim() !== (profile.gcashQr?.number ?? "").trim();
  const isGcashDirty = isGcashQrDirty || isGcashAccDirty || isGcashNumDirty;

  const isDirty = isNameDirty || isAvatarDirty || isPrivacyDirty || isGcashDirty;

  const isRealEmail = Boolean(
    profile.email && !profile.email.endsWith("@oauth.ambagup.invalid")
  );
  const isGoogleConnected = profile.provider === "google";
  const providerLabel =
    profile.provider === "google"
      ? "Google Connected"
      : profile.provider === "discord"
        ? "Discord Connected"
        : "Email Account";

  const joinedLabel = profile.createdAt
    ? new Date(profile.createdAt).toLocaleDateString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : null;

  const previewInitial = (name.trim() || profile.name || "A").slice(0, 1).toUpperCase();

  function requestClose() {
    if (saving) return;
    if (isDirty) {
      setConfirmSignOut(false);
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    setSuccessMsg("");
    try {
      const processed = await processAvatarFile(file);
      setAvatarUrl(processed);
      setConfirmDiscard(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load selected image.");
    }
  }

  function handleRemoveAvatar() {
    setAvatarUrl(null);
    setError("");
    setSuccessMsg("");
    setConfirmDiscard(false);
  }

  async function handleGcashQrSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    setSuccessMsg("");
    try {
      const processed = await processGcashQrFile(file);
      setGcashQrUrl(processed);
      setConfirmDiscard(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load selected QR image.");
    }
  }

  async function handleSave() {
    if (saving || !isDirty) return;
    const cleanName = name.trim().slice(0, 40);
    if (!cleanName) {
      setError("Display name cannot be empty.");
      setSection("profile");
      return;
    }

    setError("");
    setSuccessMsg("");
    setConfirmDiscard(false);

    if (demo) {
      onSaved({
        ...profile,
        name: cleanName,
        avatarUrl,
        privacySettings: privacy,
        gcashQr: {
          qrUrl: gcashQrUrl,
          accountName: gcashAccountName.trim() || null,
          number: gcashNumber.trim() || null,
          updatedAt: gcashQrUrl ? new Date().toISOString() : null,
        },
      });
      setSuccessMsg("Changes saved (demo mode).");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Your session expired. Please sign in again.");
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {};
      if (isNameDirty) payload.name = cleanName;
      if (isAvatarDirty) payload.avatarUrl = avatarUrl;
      if (isPrivacyDirty) payload.privacySettings = privacy;
      if (isGcashQrDirty) payload.gcashQrUrl = gcashQrUrl;
      if (isGcashAccDirty) payload.gcashAccountName = gcashAccountName.trim() || null;
      if (isGcashNumDirty) payload.gcashNumber = gcashNumber.trim() || null;

      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.user) {
        setError(data?.error || "Could not save your changes. Please try again.");
        return;
      }

      const updated: ProfileData = {
        id: data.user.id,
        name: data.user.name,
        email: data.user.email,
        avatarColor: data.user.avatarColor,
        avatarUrl: data.user.avatarUrl ?? null,
        privacySettings: normalizePrivacy(data.user.privacySettings),
        gcashQr: data.user.gcashQr ?? {
          qrUrl: gcashQrUrl,
          accountName: gcashAccountName.trim() || null,
          number: gcashNumber.trim() || null,
          updatedAt: null,
        },
        hasPassword: Boolean(data.user.hasPassword),
        provider: data.user.provider,
        createdAt: data.user.createdAt,
      };
      onSaved(updated, data.token);
      setName(updated.name);
      setAvatarUrl(updated.avatarUrl ?? null);
      setPrivacy(normalizePrivacy(updated.privacySettings));
      setGcashQrUrl(updated.gcashQr?.qrUrl ?? null);
      setGcashAccountName(updated.gcashQr?.accountName ?? "");
      setGcashNumber(updated.gcashQr?.number ?? "");
      setSuccessMsg("Profile, GCash QR, and privacy settings saved.");
    } catch {
      setError("Network error while saving changes. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (securityBusy) return;
    setSecurityError("");
    setSecuritySuccess("");

    if (demo) {
      setSecuritySuccess("Password change is disabled in demo mode.");
      return;
    }
    if (!currentPassword || !newPassword || !confirmPassword) {
      setSecurityError("Please complete all password fields.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setSecurityError("New passwords do not match.");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setSecurityError("Session expired. Please sign in again.");
      return;
    }

    setSecurityBusy(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setSecurityError(data?.error || "Could not update password.");
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setShowChangePw(false);
      setSecuritySuccess(data?.message || "Password updated successfully.");
    } catch {
      setSecurityError("Network error while updating password.");
    } finally {
      setSecurityBusy(false);
    }
  }

  async function handleSendRecoveryEmail() {
    if (securityBusy || !isRealEmail) return;
    setSecurityError("");
    setSecuritySuccess("");

    if (demo) {
      setSecuritySuccess("Recovery emails are disabled in demo mode.");
      return;
    }

    setSecurityBusy(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: profile.email,
          redirectOrigin: window.location.origin,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setSecurityError(data?.error || "Could not send recovery email.");
        return;
      }
      setSecuritySuccess(
        "Password reset instructions have been sent to your registered email."
      );
    } catch {
      setSecurityError("Network error while requesting recovery email.");
    } finally {
      setSecurityBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="ps-dialog"
      aria-labelledby="ps-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) requestClose();
      }}
    >
      <div className="ps-shell">
        <div className="ps-header">
          <h2 id="ps-modal-title">Profile Settings</h2>
          <button
            type="button"
            className="ps-close"
            aria-label="Close profile settings"
            onClick={requestClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="ps-scroll">
          {/* Unsaved Changes Guard */}
          {confirmDiscard && (
            <div className="ps-confirm-box" role="alertdialog" aria-label="Unsaved changes">
              <p>You have unsaved changes. Discard them and close?</p>
              <div className="ps-confirm-actions">
                <button
                  type="button"
                  className="ps-btn-secondary"
                  onClick={() => setConfirmDiscard(false)}
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  className="ps-btn-danger-solid"
                  onClick={() => {
                    setConfirmDiscard(false);
                    onClose();
                  }}
                >
                  Discard changes
                </button>
              </div>
            </div>
          )}

          {/* Profile Identity Overview */}
          <div className="ps-identity">
            <div className="ps-avatar-wrap">
              <div className={`ps-avatar${isAvatarDirty ? " preview-changed" : ""}`}>
                {avatarUrl ? (
                  <img src={avatarUrl} alt={name.trim() || profile.name} />
                ) : (
                  <span>{previewInitial}</span>
                )}
              </div>
              <button
                type="button"
                className="ps-avatar-cam"
                aria-label="Upload profile picture"
                title="Change profile picture"
                onClick={() => {
                  setSection("profile");
                  fileInputRef.current?.click();
                }}
              >
                <Camera />
              </button>
            </div>
            <div className="ps-id-meta">
              <div className="ps-display-name">{name.trim() || profile.name}</div>
              {isRealEmail && <div className="ps-email">{profile.email}</div>}
              <div className="ps-badges">
                <span className={`ps-badge${isGoogleConnected ? " connected" : ""}`}>
                  <span className="ps-badge-dot" aria-hidden="true" />
                  {providerLabel}
                </span>
                {joinedLabel && <span className="ps-badge">Joined {joinedLabel}</span>}
              </div>
            </div>
          </div>

          {/* Account Statistics */}
          <div className="ps-stats" aria-label="Account statistics">
            <div className="ps-stat-card">
              <span className="ps-stat-label">
                <Users /> Groups joined
              </span>
              <span className="ps-stat-value">{groupsCount}</span>
            </div>
            <div className="ps-stat-card">
              <span className="ps-stat-label">
                <ReceiptText /> Expenses recorded
              </span>
              <span className="ps-stat-value">{expensesCount}</span>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="ps-tabs" role="tablist" aria-label="Profile sections">
            <button
              type="button"
              role="tab"
              aria-selected={section === "profile"}
              className="ps-tab"
              onClick={() => setSection("profile")}
            >
              <User /> Profile
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === "gcash"}
              className="ps-tab"
              onClick={() => setSection("gcash")}
            >
              <QrCode /> GCash QR
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === "privacy"}
              className="ps-tab"
              onClick={() => setSection("privacy")}
            >
              <Shield /> Settings
            </button>
          </div>

          {/* EDIT PROFILE SECTION */}
          {section === "profile" && (
            <div className="ps-section" role="tabpanel" aria-label="Edit Profile">
              <div className="ps-card">
                <div className="ps-card-head">
                  <span className="ps-card-title">
                    <Camera /> Profile picture
                  </span>
                </div>
                <p className="ps-card-desc">
                  Upload a JPG, PNG, or WebP photo (max 5 MB). Preview updates immediately before you save.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={handleFileSelect}
                />
                <div className="ps-photo-row">
                  <button
                    type="button"
                    className="ps-btn-secondary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload />
                    {avatarUrl ? "Replace photo" : "Upload photo"}
                  </button>
                  {avatarUrl && (
                    <button
                      type="button"
                      className="ps-btn-danger-ghost"
                      onClick={handleRemoveAvatar}
                    >
                      <Trash2 />
                      Remove photo
                    </button>
                  )}
                </div>
                {isAvatarDirty && (
                  <p className="ps-preview-note">
                    {avatarUrl
                      ? "Preview ready — click Save Changes below to update your profile picture."
                      : "Default avatar restored in preview — click Save Changes to confirm removal."}
                  </p>
                )}
              </div>

              <div className="ps-card">
                <div className="ps-field">
                  <label className="ps-field-label" htmlFor="ps-display-name">
                    <span>Display name</span>
                    <span>{name.trim().length}/40</span>
                  </label>
                  <input
                    id="ps-display-name"
                    type="text"
                    className="ps-input"
                    maxLength={40}
                    placeholder="Your name or nickname"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setError("");
                      setSuccessMsg("");
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* GCASH QR REGISTRATION SECTION */}
          {section === "gcash" && (
            <div className="ps-section" role="tabpanel" aria-label="Personal GCash QR">
              <div className="ps-card">
                <div className="ps-card-head">
                  <span className="ps-card-title">
                    <QrCode /> Your personal GCash QR
                  </span>
                </div>
                <p className="ps-card-desc">
                  Upload your GCash QR code so groupmates can scan and pay you directly whenever you cover a shared expense. Only you can verify incoming payments sent to you.
                </p>
                <div className="ps-qr-preview">
                  {gcashQrUrl ? (
                    <img src={gcashQrUrl} alt="Your registered GCash QR code" />
                  ) : (
                    <div className="ps-qr-empty">
                      <QrCode size={32} />
                      <span>No QR uploaded</span>
                    </div>
                  )}
                  <input
                    ref={qrInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    hidden
                    onChange={handleGcashQrSelect}
                  />
                  <div className="ps-photo-row">
                    <button
                      type="button"
                      className="ps-btn-secondary"
                      onClick={() => qrInputRef.current?.click()}
                    >
                      <Upload />
                      {gcashQrUrl ? "Replace QR image" : "Upload GCash QR"}
                    </button>
                    {gcashQrUrl && (
                      <button
                        type="button"
                        className="ps-btn-danger-ghost"
                        onClick={() => {
                          setGcashQrUrl(null);
                          setError("");
                          setSuccessMsg("");
                        }}
                      >
                        <Trash2 /> Remove QR
                      </button>
                    )}
                  </div>
                </div>
                {isGcashQrDirty && (
                  <p className="ps-preview-note">
                    {gcashQrUrl
                      ? "GCash QR preview ready — click Save Changes below to register it."
                      : "GCash QR removed in preview — click Save Changes to confirm."}
                  </p>
                )}
              </div>

              <div className="ps-card">
                <div className="ps-field">
                  <label className="ps-field-label" htmlFor="ps-gcash-name">
                    <span>GCash account name</span>
                  </label>
                  <input
                    id="ps-gcash-name"
                    type="text"
                    className="ps-input"
                    maxLength={80}
                    placeholder="e.g. Juan Dela Cruz"
                    value={gcashAccountName}
                    onChange={(e) => {
                      setGcashAccountName(e.target.value);
                      setError("");
                      setSuccessMsg("");
                    }}
                  />
                </div>
                <div className="ps-field">
                  <label className="ps-field-label" htmlFor="ps-gcash-num">
                    <span>GCash mobile number</span>
                  </label>
                  <input
                    id="ps-gcash-num"
                    type="tel"
                    className="ps-input"
                    maxLength={20}
                    placeholder="e.g. 0917 123 4567"
                    value={gcashNumber}
                    onChange={(e) => {
                      setGcashNumber(e.target.value);
                      setError("");
                      setSuccessMsg("");
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* APPEARANCE & PRIVACY SETTINGS SECTION */}
          {section === "privacy" && (
            <div className="ps-section" role="tabpanel" aria-label="Appearance and Privacy Settings">
              {/* Appearance (Light / Dark / System) */}
              <div className="ps-card">
                <span className="ps-card-title">
                  {resolvedTheme === "dark" ? <Moon /> : <Sun />} Appearance
                </span>
                <p className="ps-card-desc">
                  Choose Light, Dark, or follow your device&apos;s System appearance automatically.
                </p>
                <div className="ps-theme-grid" role="radiogroup" aria-label="Theme mode">
                  {(
                    [
                      { id: "light", label: "Light", icon: Sun },
                      { id: "dark", label: "Dark", icon: Moon },
                      { id: "system", label: "System", icon: Monitor },
                    ] as const
                  ).map(({ id, label, icon: ThemeIcon }) => {
                    const active = themeMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className="ps-theme-option"
                        onClick={() => {
                          setThemeMode(id, { syncAccount: !demo });
                          setSuccessMsg(
                            id === "system"
                              ? `Appearance set to System (${resolvedTheme === "dark" ? "Dark" : "Light"}).`
                              : `Appearance switched to ${label} mode.`
                          );
                        }}
                      >
                        <ThemeIcon size={18} />
                        <span>{label}</span>
                        {active && (
                          <CheckCircle2
                            size={15}
                            className="ps-theme-check"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Profile Visibility */}
              <div className="ps-card">
                <span className="ps-card-title">
                  <Eye /> Profile visibility
                </span>
                <p className="ps-card-desc">
                  Choose how your profile appears to other people in your shared groups.
                </p>
                <div className="ps-segment" role="group" aria-label="Profile visibility">
                  <button
                    type="button"
                    className="ps-segment-btn"
                    aria-pressed={privacy.profileVisibility === "members"}
                    onClick={() => {
                      setPrivacy((p) => ({ ...p, profileVisibility: "members" }));
                      setSuccessMsg("");
                    }}
                  >
                    <strong>Group members</strong>
                    <span>Visible to people in your shared groups.</span>
                  </button>
                  <button
                    type="button"
                    className="ps-segment-btn"
                    aria-pressed={privacy.profileVisibility === "restricted"}
                    onClick={() => {
                      setPrivacy((p) => ({ ...p, profileVisibility: "restricted" }));
                      setSuccessMsg("");
                    }}
                  >
                    <strong>Restricted</strong>
                    <span>Show only your display name on expenses.</span>
                  </button>
                </div>
              </div>

              {/* Email Privacy & Profile Information */}
              <div className="ps-card">
                <span className="ps-card-title">
                  <Mail /> Email &amp; profile information
                </span>

                <div className="ps-toggle-row">
                  <div className="ps-toggle-copy">
                    <span>Keep email address private</span>
                    <small>
                      Hide your registered email from other group members and shared summaries.
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={privacy.hideEmail}
                    aria-label="Keep email address private"
                    className="ps-switch"
                    onClick={() => {
                      setPrivacy((p) => ({ ...p, hideEmail: !p.hideEmail }));
                      setSuccessMsg("");
                    }}
                  >
                    <span className="ps-switch-thumb" />
                  </button>
                </div>

                <div className="ps-toggle-row">
                  <div className="ps-toggle-copy">
                    <span>Show profile picture to members</span>
                    <small>
                      Display your uploaded avatar beside expenses and chat messages.
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={privacy.showAvatar}
                    aria-label="Show profile picture to members"
                    className="ps-switch"
                    onClick={() => {
                      setPrivacy((p) => ({ ...p, showAvatar: !p.showAvatar }));
                      setSuccessMsg("");
                    }}
                  >
                    <span className="ps-switch-thumb" />
                  </button>
                </div>

                <div className="ps-toggle-row">
                  <div className="ps-toggle-copy">
                    <span>Show group &amp; expense stats</span>
                    <small>
                      Allow group treasurers to view your shared activity summary.
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={privacy.showActivityStats}
                    aria-label="Show group and expense stats"
                    className="ps-switch"
                    onClick={() => {
                      setPrivacy((p) => ({
                        ...p,
                        showActivityStats: !p.showActivityStats,
                      }));
                      setSuccessMsg("");
                    }}
                  >
                    <span className="ps-switch-thumb" />
                  </button>
                </div>
              </div>

              {/* Account Security */}
              <div className="ps-card">
                <span className="ps-card-title">
                  <Lock /> Account security
                </span>
                <p className="ps-card-desc">
                  {isGoogleConnected
                    ? "Your sign-in is protected by your connected Google account. You can also send a password recovery email to manage backup credentials."
                    : profile.hasPassword
                      ? "Update your password anytime or send a verification code to your registered email."
                      : `Signed in via ${providerLabel}. Send a recovery email if you want to set up password access.`}
                </p>

                <div className="ps-security-actions">
                  {profile.hasPassword && (
                    <button
                      type="button"
                      className="ps-btn-secondary"
                      onClick={() => {
                        setShowChangePw((v) => !v);
                        setSecurityError("");
                        setSecuritySuccess("");
                      }}
                    >
                      <KeyRound />
                      {showChangePw ? "Cancel password change" : "Change password"}
                    </button>
                  )}
                  {isRealEmail && (
                    <button
                      type="button"
                      className="ps-btn-secondary"
                      disabled={securityBusy}
                      onClick={handleSendRecoveryEmail}
                    >
                      <Mail />
                      {securityBusy ? "Sending…" : "Send reset code"}
                    </button>
                  )}
                </div>

                {showChangePw && profile.hasPassword && (
                  <form className="ps-security-form" onSubmit={handleChangePassword}>
                    <div className="ps-field">
                      <label className="ps-field-label" htmlFor="ps-cur-pw">
                        Current password
                      </label>
                      <div className="ps-input-pw-wrap">
                        <input
                          id="ps-cur-pw"
                          type={showPwText ? "text" : "password"}
                          className="ps-input"
                          autoComplete="current-password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          required
                        />
                        <button
                          type="button"
                          className="ps-pw-eye"
                          aria-label={showPwText ? "Hide passwords" : "Show passwords"}
                          onClick={() => setShowPwText((v) => !v)}
                        >
                          {showPwText ? <EyeOff /> : <Eye />}
                        </button>
                      </div>
                    </div>
                    <div className="ps-field">
                      <label className="ps-field-label" htmlFor="ps-new-pw">
                        New password (8+ chars, upper, lower, number)
                      </label>
                      <input
                        id="ps-new-pw"
                        type={showPwText ? "text" : "password"}
                        className="ps-input"
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        required
                      />
                    </div>
                    <div className="ps-field">
                      <label className="ps-field-label" htmlFor="ps-conf-pw">
                        Confirm new password
                      </label>
                      <input
                        id="ps-conf-pw"
                        type={showPwText ? "text" : "password"}
                        className="ps-input"
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        required
                      />
                    </div>
                    <button
                      type="submit"
                      className="ps-btn-secondary"
                      disabled={securityBusy}
                    >
                      {securityBusy ? "Updating password…" : "Update password"}
                    </button>
                  </form>
                )}

                {securityError && (
                  <div className="ps-banner error" role="alert">
                    <AlertCircle />
                    <span>{securityError}</span>
                  </div>
                )}
                {securitySuccess && (
                  <div className="ps-banner success" role="status">
                    <CheckCircle2 />
                    <span>{securitySuccess}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Status Feedback Banners */}
          {error && (
            <div className="ps-banner error" role="alert">
              <AlertCircle />
              <span>{error}</span>
            </div>
          )}
          {successMsg && (
            <div className="ps-banner success" role="status">
              <CheckCircle2 />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Sign Out Confirmation */}
          {confirmSignOut && (
            <div className="ps-confirm-box" role="alertdialog" aria-label="Confirm sign out">
              <p>
                {demo
                  ? "Exit demo mode and return to the landing page?"
                  : "Are you sure you want to sign out of your AmbagUp account?"}
              </p>
              <div className="ps-confirm-actions">
                <button
                  type="button"
                  className="ps-btn-secondary"
                  onClick={() => setConfirmSignOut(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="ps-btn-danger-solid"
                  onClick={onSignOut}
                >
                  {demo ? "Exit demo" : "Yes, sign out"}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer Actions */}
        <div className="ps-footer">
          <button
            type="button"
            className="ps-save-btn"
            disabled={!isDirty || saving}
            onClick={handleSave}
          >
            {saving ? "Saving changes…" : "Save Changes"}
          </button>
          <button
            type="button"
            className="ps-signout-btn"
            onClick={() => {
              setConfirmDiscard(false);
              setConfirmSignOut(true);
            }}
          >
            <LogOut size={16} />
            {demo ? "Exit demo" : "Sign Out"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
