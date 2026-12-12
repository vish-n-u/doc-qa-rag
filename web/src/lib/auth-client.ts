// Talks to Better Auth on the API. With no baseURL it uses the page's own
// address (/api/auth/...), which Caddy forwards to the API.
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient();
