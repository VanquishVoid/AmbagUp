import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy — AmbagUp",
  description:
    "How AmbagUp collects, uses, protects, and deletes account and group expense data.",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] transition-colors duration-200">
      <header className="bg-[var(--nav-bg)] text-[#F5F5EF] border-b border-white/10">
        <div className="mx-auto flex h-[72px] w-[min(92%,920px)] items-center justify-between gap-4">
          <Link
            href="/"
            className="text-2xl font-black tracking-tight text-[#F5F5EF] hover:text-[var(--lime)] transition-colors"
          >
            AmbagUp
          </Link>
          <Link
            href="/"
            className="rounded-full border border-[#353830] px-4 py-2 text-sm font-semibold text-[#F5F5EF] hover:bg-[#252720] transition-colors"
          >
            Back to AmbagUp
          </Link>
        </div>
      </header>

      <main className="mx-auto w-[min(92%,920px)] py-12 sm:py-16">
        <p className="font-mono text-xs font-bold uppercase tracking-[0.14em] text-[var(--muted)]">
          Legal &amp; Privacy
        </p>
        <h1 className="mt-2 text-4xl font-black tracking-tight sm:text-5xl">
          Privacy Policy
        </h1>
        <p className="mt-3 text-sm font-medium text-[var(--muted)]">
          Last updated: December 30, 2026
        </p>

        <div className="mt-8 space-y-6 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 sm:p-10">
          <section className="space-y-2">
            <h2 className="text-xl font-extrabold tracking-tight">
              1. Overview
            </h2>
            <p className="text-[15px] leading-relaxed text-[var(--muted)]">
              AmbagUp is a shared group expense management web application that
              helps friends and classmates record shared expenses, verify
              repayments, and track group balances. This Privacy Policy explains
              what data we collect, how we use it, and how you can request
              deletion of your data.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-xl font-extrabold tracking-tight">
              2. Information We Collect
            </h2>
            <ul className="list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed text-[var(--muted)]">
              <li>
                <strong className="text-[var(--ink)]">Account &amp; Profile Information:</strong> When you sign
                up with email or continue with Google or Discord, we
                receive your name, email address (when provided by the
                provider), optional profile picture URL, and optional personal GCash QR details.
              </li>
              <li>
                <strong className="text-[var(--ink)]">Group &amp; Expense Records:</strong> Group names,
                memberships, expense descriptions, amounts, repayment records,
                and group chat messages you create inside AmbagUp.
              </li>
              <li>
                <strong className="text-[var(--ink)]">Uploaded Receipt &amp; Payment Proof Images:</strong>{" "}
                Images you voluntarily upload for AI receipt scanning or
                repayment verification.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-xl font-extrabold tracking-tight">
              3. How We Use Your Information
            </h2>
            <ul className="list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed text-[var(--muted)]">
              <li>
                Authenticate your account and maintain your active session.
              </li>
              <li>
                Display shared expenses, balances, repayments, and messages only
                to members of your authorized groups.
              </li>
              <li>
                Extract draft receipt details or answer group ledger questions
                when you explicitly trigger AI features.
              </li>
              <li>
                Send one-time password recovery emails when you request a
                password reset.
              </li>
            </ul>
            <p className="text-[15px] leading-relaxed text-[var(--muted)]">
              We do <strong className="text-[var(--ink)]">not</strong> sell, rent, or trade your personal
              information to third parties.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-xl font-extrabold tracking-tight">
              4. Third-Party Services
            </h2>
            <p className="text-[15px] leading-relaxed text-[var(--muted)]">
              AmbagUp relies on trusted infrastructure providers to operate:
            </p>
            <ul className="list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed text-[var(--muted)]">
              <li>
                <strong className="text-[var(--ink)]">Supabase</strong> for authentication (including Google
                and Discord OAuth) and database storage.
              </li>
              <li>
                <strong className="text-[var(--ink)]">Google Gemini API</strong> for optional server-side
                receipt extraction, payment proof parsing, and group chat
                assistance.
              </li>
              <li>
                <strong className="text-[var(--ink)]">Brevo / Resend</strong> for transactional password
                recovery emails.
              </li>
              <li>
                <strong className="text-[var(--ink)]">Cloudflare Workers</strong> for hosting and secure HTTPS
                delivery.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-xl font-extrabold tracking-tight">
              5. Data Security &amp; Retention
            </h2>
            <p className="text-[15px] leading-relaxed text-[var(--muted)]">
              All traffic is encrypted over HTTPS. Passwords and one-time reset
              codes are stored only as cryptographic hashes, and OAuth provider
              secrets are kept strictly server-side. We retain your account and
              group data only for as long as your account remains active or as
              needed to operate your groups.
            </p>
          </section>

          <section
            id="data-deletion"
            className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-5"
          >
            <h2 className="text-xl font-extrabold tracking-tight">
              6. User Data Deletion Instructions
            </h2>
            <p className="text-[15px] leading-relaxed text-[var(--muted)]">
              You may request deletion of your AmbagUp account and associated
              personal data (including data obtained via Google or Discord
              login) at any time:
            </p>
            <ol className="list-decimal space-y-1.5 pl-5 text-[15px] leading-relaxed text-[var(--muted)]">
              <li>
                Email{" "}
                <a
                  href="mailto:tolo.marnoljay.2@gmail.com?subject=AmbagUp%20Data%20Deletion%20Request"
                  className="font-bold text-[var(--ink)] underline decoration-[var(--line)] underline-offset-2 hover:text-[var(--lime)]"
                >
                  tolo.marnoljay.2@gmail.com
                </a>{" "}
                with the subject <strong className="text-[var(--ink)]">AmbagUp Data Deletion Request</strong>{" "}
                and the email address linked to your account.
              </li>
              <li>
                You can also revoke connected provider access anytime in your{" "}
                <strong className="text-[var(--ink)]">Google Account → Security → Third-party apps</strong> or{" "}
                <strong className="text-[var(--ink)]">Discord User Settings → Authorized Apps</strong>.
              </li>
            </ol>
            <p className="text-sm text-[var(--muted)]">
              Verified deletion requests are processed within 7 business days.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-xl font-extrabold tracking-tight">
              7. Contact
            </h2>
            <p className="text-[15px] leading-relaxed text-[var(--muted)]">
              Questions about this Privacy Policy? Contact us at{" "}
              <a
                href="mailto:tolo.marnoljay.2@gmail.com"
                className="font-bold text-[var(--ink)] underline decoration-[var(--line)] underline-offset-2 hover:text-[var(--lime)]"
              >
                tolo.marnoljay.2@gmail.com
              </a>
              .
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
