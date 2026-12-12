// Sign-in, powered by Better Auth.
//
// Better Auth hashes passwords, creates sessions and sets the session cookie.
// We only configure it. It uses its own database connection (the app_auth role),
// which can reach the sign-in tables but none of the users' documents.
import { betterAuth } from "better-auth";
import type pg from "pg";

export function createAuth(options: { pool: pg.Pool; baseURL: string; secret: string }) {
  return betterAuth({
    database: options.pool,
    baseURL: options.baseURL,
    secret: options.secret,
    emailAndPassword: {
      enabled: true,
      // No email verification for now (see CLAUDE.md).
      requireEmailVerification: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    user: {
      // "Deleting an account deletes everything belonging to it." Better Auth
      // deletes the user row; the database cascades that, in that one statement, to every document,
      // version, chunk, chat, question and answer.
      // Our page always asks for the password first.
      deleteUser: { enabled: true },
    },
    rateLimit: {
      // On in every environment, not only production.
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        // Anyone can sign up and we pay for every question, so sign-ups are scarce.
        "/sign-up/email": { window: 60 * 60, max: 10 },
        // Slows down password guessing.
        "/sign-in/email": { window: 60, max: 10 },
      },
    },
    advanced: {
      // The Secure flag is added whenever the site runs on https. Locally we use
      // http://localhost, where browsers would not need it. Cookies are always HTTP-only.
      useSecureCookies: options.baseURL.startsWith("https://"),
      ipAddress: {
        // Caddy, in front of the API, writes the visitor's real address here and
        // ignores any value the visitor sends. Nothing else can reach the API.
        ipAddressHeaders: ["x-forwarded-for"],
      },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
