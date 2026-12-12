"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

// Deletes the account and everything in it. Better Auth checks the password and
// deletes the user; the database removes all their documents, chats and answers.
export function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { error: failed } = await authClient.deleteUser({ password });
    setBusy(false);
    if (failed) {
      setError(failed.status === 400 ? "That password isn't right." : "Couldn't delete the account. Please try again.");
      return;
    }
    onDeleted();
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-slate-600">Permanently delete your account and everything in it.</p>
        <button className="btn btn-danger btn-sm" onClick={() => setOpen(true)}>
          Delete my account
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="card max-w-lg border-red-200 p-5 text-sm">
      <p className="font-medium text-red-800">Delete your account?</p>
      <p className="mt-1 text-slate-600">
        This permanently deletes your account, every document and version, and all your chats and answers. It
        can&apos;t be undone.
      </p>
      <label className="label mt-4">
        Type your password to confirm
        <input
          className="input font-normal"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </label>
      {error && (
        <p role="alert" className="notice-error mt-3">
          {error}
        </p>
      )}
      <div className="mt-4 flex gap-2">
        <button
          type="submit"
          disabled={busy || password === ""}
          className="btn bg-red-700 text-white hover:bg-red-800"
        >
          {busy ? "Deleting..." : "Delete everything"}
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
