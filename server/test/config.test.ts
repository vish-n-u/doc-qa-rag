// Settings: the local-only defaults from docker-compose.yml never work on a public address.
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const local = {
  DATABASE_URL: "postgres://app_user:local-only-user-password@db:5432/docqa",
  AUTH_DATABASE_URL: "postgres://app_auth:local-only-auth-password@db:5432/docqa",
  BETTER_AUTH_SECRET: "local-only-secret-for-your-own-computer",
};

describe("loadConfig", () => {
  it("accepts the local-only defaults at localhost", () => {
    expect(() => loadConfig({ ...local, BETTER_AUTH_URL: "http://localhost:8080" })).not.toThrow();
    expect(() => loadConfig({ ...local, BETTER_AUTH_URL: "http://127.0.0.1:8080" })).not.toThrow();
  });

  it("refuses them at a public address, naming the settings but not their values", () => {
    expect(() => loadConfig({ ...local, BETTER_AUTH_URL: "https://verbatim.example.com" })).toThrow(
      /BETTER_AUTH_SECRET, DATABASE_URL, AUTH_DATABASE_URL/,
    );
    expect(() => loadConfig({ ...local, BETTER_AUTH_URL: "https://verbatim.example.com" })).not.toThrow(/local-only-user-password/);
  });

  it("refuses even one default left in place", () => {
    const own = {
      DATABASE_URL: "postgres://app_user:Xk29fLq8@db:5432/docqa",
      AUTH_DATABASE_URL: "postgres://app_auth:Pw81mZr3@db:5432/docqa",
      BETTER_AUTH_SECRET: "local-only-secret-for-your-own-computer",
      BETTER_AUTH_URL: "https://verbatim.example.com",
    };
    expect(() => loadConfig(own)).toThrow(/BETTER_AUTH_SECRET/);
    expect(() => loadConfig({ ...own, BETTER_AUTH_SECRET: "a".repeat(40) })).not.toThrow();
  });
});

describe("a missing OpenAI key", () => {
  it("says where to put it", () => {
    expect(() => loadConfig({ ...local, OPENAI_API_KEY: "" })).toThrow(/OPENAI_API_KEY=your-key in a file named \.env/);
  });
});
