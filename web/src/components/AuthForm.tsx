"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { authClient } from "@/lib/auth-client";
import { Logo } from "./Brand";

type Mode = "signup" | "login";

export function AuthForm({ mode }: { mode: Mode }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const result =
      mode === "signup"
        ? await authClient.signUp.email({ name, email, password })
        : await authClient.signIn.email({ email, password });

    if (result.error) {
      // Shown as plain text; React escapes it.
      setError(result.error.message ?? "Something went wrong. Please try again.");
      setBusy(false);
      return;
    }
    // A full page load, not router.push: it starts the app fresh with the new
    // session cookie. Calling push and then refresh could leave the page stuck
    // on "Please wait..." after a successful sign-in.
    window.location.assign("/app");
  }

  const title = mode === "signup" ? "Create your account" : "Log in to your account";
  const action = mode === "signup" ? "Create account" : "Log in";

  return (
    <main className="grid min-h-screen lg:grid-cols-[3fr_2fr]">
      <div className="flex flex-col items-center justify-center bg-white px-4 py-12">
        <div className="w-full max-w-md text-center">
          <div className="flex justify-center">
            <Logo />
          </div>
          <h1 className="mt-8 font-sans text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 text-slate-600">
            {mode === "signup"
              ? "Ask questions about your documents and get quoted, checked answers."
              : "Ask your documents anything, and see the proof."}
          </p>

          <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-3 text-left">
            {mode === "signup" && (
              <IconField icon={<PersonIcon />} label="Your name">
                <input
                  className={fieldInput}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  required
                  maxLength={100}
                  autoComplete="name"
                />
              </IconField>
            )}
            <IconField icon={<MailIcon />} label="Email">
              <input
                className={fieldInput}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email"
                required
                autoComplete="email"
              />
            </IconField>
            <IconField icon={<LockIcon />} label="Password">
              <input
                className={fieldInput}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "signup" ? "Password (at least 8 characters)" : "Password"}
                required
                minLength={8}
                maxLength={128}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
              />
            </IconField>
            {error && (
              <p role="alert" className="notice-error">
                {error}
              </p>
            )}
            <div className="mt-4 flex justify-center">
              <button type="submit" disabled={busy} className="btn btn-primary px-8 py-3 text-base font-semibold">
                {busy ? "Please wait..." : action}
              </button>
            </div>
          </form>

          <p className="mt-6 text-slate-600">
            {mode === "signup" ? (
              <>
                Already have an account?{" "}
                <Link className="font-medium text-brand underline underline-offset-4" href="/login">
                  Log in
                </Link>
              </>
            ) : (
              <>
                Don&apos;t have an account?{" "}
                <Link className="font-medium text-brand underline underline-offset-4" href="/signup">
                  Create an account
                </Link>
              </>
            )}
          </p>
          {mode === "signup" && (
            <p className="mt-3 text-xs text-slate-500">
              See{" "}
              <Link className="underline" href="/privacy">
                how we handle your data
              </Link>
              .
            </p>
          )}
        </div>
      </div>
      <SidePanel mode={mode} />
    </main>
  );
}

// A text box with an icon inside on the left, like many sign-in pages. The
// label is kept for screen readers; sighted users see the placeholder.
const fieldInput =
  "h-12 w-full rounded-md border border-slate-300 bg-white pr-3 pl-11 text-[0.95rem] text-slate-900 placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none";

function IconField({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <label className="relative block">
      <span className="sr-only">{label}</span>
      <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-slate-400" aria-hidden>
        {icon}
      </span>
      {children}
    </label>
  );
}

const fieldIcon = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};
const MailIcon = () => (
  <svg {...fieldIcon}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 7l9 6 9-6" />
  </svg>
);
const LockIcon = () => (
  <svg {...fieldIcon}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);
const PersonIcon = () => (
  <svg {...fieldIcon}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </svg>
);

// The right half on wide screens: a small picture of what an answer looks
// like, and what Verbatim does. Hidden on phones, where the form comes first.
function SidePanel({ mode }: { mode: Mode }) {
  return (
    <aside className="hidden flex-col justify-center bg-slate-100 px-10 py-12 lg:flex xl:px-16">
      <div className="mx-auto w-full max-w-md">
        {/* An example answer, made of plain markup: no real document. */}
        <div className="relative" aria-hidden>
          <div className="absolute -top-4 -left-4 h-full w-full rotate-[-3deg] rounded-2xl border border-brand-line bg-white/60" />
          <div className="card relative p-5 shadow-lg">
            <div className="flex justify-end">
              <p className="rounded-2xl bg-slate-100 px-3 py-1.5 text-sm text-slate-800">How long is the notice period?</p>
            </div>
            <div className="mt-4 flex gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-brand font-serif text-lg leading-none text-white">
                <span className="mt-1">&ldquo;</span>
              </span>
              <div className="min-w-0 text-sm">
                <p className="text-slate-800">The notice period is 2 months.</p>
                <blockquote className="quote mt-2 text-[0.8rem]">
                  &ldquo;Either party may end this contract by giving 2 months&apos; written notice.&rdquo;
                </blockquote>
                <p className="mt-2 flex items-center gap-1 text-xs text-slate-500">
                  <span className="font-medium text-slate-700">Employment-Contract.pdf</span> · Page 4
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3 text-[0.7rem] font-medium">
              {["Quote found in the document", "Numbers match", "Meaning checked"].map((check) => (
                <span key={check} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12l5 5L20 7" />
                  </svg>
                  {check}
                </span>
              ))}
            </div>
          </div>
        </div>

        <h2 className="mt-14 font-sans text-3xl font-semibold tracking-tight">
          {mode === "signup" ? "Answers you can check" : "Log in to your documents"}
        </h2>
        <p className="mt-3 leading-relaxed text-slate-600">
          {mode === "signup"
            ? "Upload your contracts, policies and manuals, then ask in plain words. Every statement comes with the exact quote and page it came from."
            : "Your documents and chats are waiting. Every answer still comes with the exact quote and page it came from."}
        </p>
        <Link href="/#how-it-works" className="mt-6 inline-flex items-center gap-1 font-medium text-slate-900 hover:text-brand">
          See how it works
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </Link>
      </div>
    </aside>
  );
}
