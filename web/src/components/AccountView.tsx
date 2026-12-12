"use client";

import { DeleteAccount } from "@/components/DeleteAccount";
import { authClient } from "@/lib/auth-client";

// Your account: who you're signed in as, logging out, and deleting everything.
export function AccountView() {
  const { data: session } = authClient.useSession();

  async function logOut() {
    await authClient.signOut();
    window.location.assign("/");
  }

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-semibold">Account</h1>

      <section className="card mt-8 p-6">
        <h2 className="text-lg font-semibold">Profile</h2>
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-slate-500">Name</dt>
            <dd className="mt-0.5 font-medium text-slate-900">{session?.user.name}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Email</dt>
            <dd className="mt-0.5 font-medium break-all text-slate-900">{session?.user.email}</dd>
          </div>
        </dl>
        <button className="btn btn-secondary mt-6" onClick={() => void logOut()}>
          Log out
        </button>
      </section>

      <section className="card mt-6 p-6">
        <h2 className="text-lg font-semibold">Your data</h2>
        <p className="mt-2 text-sm text-slate-600">
          Only you can see your documents, chats and answers. Deleting a document removes it and every answer that
          quoted it.
        </p>
      </section>

      <section className="card mt-6 border-red-100 p-6">
        <h2 className="text-lg font-semibold text-red-800">Delete account</h2>
        <div className="mt-3">
          {/* A full page load, so nothing from the deleted account stays on screen. */}
          <DeleteAccount onDeleted={() => window.location.assign("/")} />
        </div>
      </section>
    </main>
  );
}
