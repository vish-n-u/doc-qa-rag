"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { Logo } from "./Brand";

type Mode = "signup" | "login";

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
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
    router.push("/app");
    router.refresh();
  }

  const title = mode === "signup" ? "Create your account" : "Welcome back";
  const action = mode === "signup" ? "Create account" : "Log in";

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-brand-soft to-paper px-4 py-12">
      <Logo />
      <div className="card mt-8 w-full max-w-sm p-8">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {mode === "signup"
            ? "Ask questions about your documents and get quoted, checked answers."
            : "Log in to your documents."}
        </p>
        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
          {mode === "signup" && (
            <label className="label">
              Name
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={100}
                autoComplete="name"
              />
            </label>
          )}
          <label className="label">
            Email
            <input
              className="input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
          </label>
          <label className="label">
            Password
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              maxLength={128}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
            />
            {mode === "signup" && <span className="text-xs font-normal text-slate-500">At least 8 characters.</span>}
          </label>
          {error && (
            <p role="alert" className="notice-error">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="btn btn-primary mt-2 w-full py-2.5">
            {busy ? "Please wait..." : action}
          </button>
        </form>
      </div>
      <p className="mt-6 text-sm text-slate-600">
        {mode === "signup" ? (
          <>
            Already have an account?{" "}
            <Link className="link" href="/login">
              Log in
            </Link>
          </>
        ) : (
          <>
            New to Verbatim?{" "}
            <Link className="link" href="/signup">
              Create an account
            </Link>
          </>
        )}
      </p>
      {mode === "signup" && (
        <p className="mt-2 max-w-sm text-center text-xs text-slate-500">
          See{" "}
          <Link className="underline" href="/privacy">
            how we handle your data
          </Link>
          .
        </p>
      )}
    </main>
  );
}
