import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "How we handle your data",
  description: "What Verbatim stores, who sees it, and how deleting works.",
};

// A plain-language summary of how the app handles data. It describes what the
// code does today. It is not a substitute for a legal privacy policy.
export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <p className="text-sm font-semibold tracking-wide text-brand uppercase">Privacy</p>
      <h1 className="mt-2 text-4xl font-semibold">How we handle your data</h1>
      <p className="mt-4 text-lg leading-relaxed text-slate-600">
        A plain-language summary of what Verbatim stores, who can see it, and how to remove it.
      </p>

      <div className="mt-12 space-y-10 leading-relaxed text-slate-700">
        <Block title="What we store">
          <ul className="list-disc space-y-2 pl-5">
            <li>Your name, email address and a securely hashed password. We never store your password itself.</li>
            <li>The files you upload, the text we extract from them, and search data made from that text.</li>
            <li>Your questions and the checked answers, so you can reopen past chats.</li>
          </ul>
        </Block>

        <Block title="Who can see it">
          <p>
            Only you. Every request is tied to your signed-in account, and the database itself refuses to return
            another account&apos;s rows, so a mistake in one place can&apos;t expose your files. Asking for someone
            else&apos;s document gives &ldquo;not found&rdquo;.
          </p>
        </Block>

        <Block title="Who processes it">
          <p>
            To read your files and answer your questions, document text and questions are sent to OpenAI. We turn off
            response storage on every request, and the model is given no tools, web access or secrets. No other
            outside service receives your document text.
          </p>
        </Block>

        <Block title="What we log">
          <p>
            Our logs record ids, counts, timings and error codes so we can keep the service running. They never
            contain document text, file names, questions, answers or quotes.
          </p>
        </Block>

        <Block title="Deleting">
          <p>
            Deleting a document removes its file, every version, its search data, and every question and answer that
            used it, all at once. Deleting your account (at the bottom of your documents page) removes everything that
            belongs to it.
          </p>
        </Block>

        <Block title="Cookies">
          <p>
            We use cookies only to keep you signed in. Scripts on the page can&apos;t read them, and on a hosted
            (HTTPS) site they are only sent over encrypted connections. There are no advertising or tracking cookies.
          </p>
        </Block>
      </div>

      <p className="mt-12 text-sm text-slate-500">
        Ready to try it?{" "}
        <Link className="link" href="/signup">
          Create your account
        </Link>
        .
      </p>
    </main>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-2xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}
