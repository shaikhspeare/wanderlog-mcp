import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { okRedirect, pkceOk, seal, unseal } from "../../lib/auth.js";
import { extractLoginToken } from "../../lib/wanderlog-login.js";

beforeAll(() => {
  process.env.TOKEN_SECRET = randomBytes(32).toString("base64url");
});

describe("sealed tokens", () => {
  it("round-trips a payload of the right type", () => {
    const t = seal("access", { sid: "connect.sid=s%3Aabc", uid: 7 }, 60);
    expect(unseal("access", t)).toMatchObject({ sid: "connect.sid=s%3Aabc", uid: 7, t: "access" });
  });

  it("rejects another type, expiry, tampering and a different key", () => {
    const t = seal("refresh", { uid: 1 }, 60);
    expect(unseal("access", t)).toBeNull();
    expect(unseal("refresh", seal("refresh", { uid: 1 }, -1))).toBeNull();
    const flipped = t.slice(0, -2) + (t.endsWith("AA") ? "BB" : "AA");
    expect(unseal("refresh", flipped)).toBeNull();
    process.env.TOKEN_SECRET = randomBytes(32).toString("base64url");
    expect(unseal("refresh", t)).toBeNull();
  });

  it("never exposes the session in the token text", () => {
    const t = seal("access", { sid: "connect.sid=s%3Asecret-session" }, 60);
    expect(t).not.toContain("secret-session");
  });
});

describe("pkceOk", () => {
  it("accepts only the matching S256 verifier", () => {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    expect(pkceOk(verifier, challenge)).toBe(true);
    expect(pkceOk(randomBytes(32).toString("base64url"), challenge)).toBe(false);
    expect(pkceOk(undefined, challenge)).toBe(false);
  });
});

describe("okRedirect", () => {
  it("allows https and loopback http only", () => {
    expect(okRedirect("https://chatgpt.com/connector_platform_oauth_redirect")).toBe(true);
    expect(okRedirect("http://localhost:6274/oauth/callback")).toBe(true);
    expect(okRedirect("http://example.com/cb")).toBe(false);
    expect(okRedirect("javascript:alert(1)")).toBe(false);
    expect(okRedirect("https://example.com/cb#frag")).toBe(false);
  });
});

describe("extractLoginToken", () => {
  const token = "AbCdEf0123456789AbCdEf0123456789";

  it("finds the token in an app link, however deeply it is URL-encoded", () => {
    const deep = "https://wanderlog.com/deepLink/plan/x?loginToken=" + token + "&deviceId=1";
    const branch = "https://wanderlog.app.link/abc?%24canonical_url=" + encodeURIComponent(deep);
    expect(extractLoginToken(branch)).toBe(token);
    expect(extractLoginToken(encodeURIComponent(branch))).toBe(token);
  });

  it("accepts a bare token and rejects anything else", () => {
    expect(extractLoginToken(`  ${token}  `)).toBe(token);
    expect(extractLoginToken("https://wanderlog.app.link/nothing-here")).toBeNull();
    expect(extractLoginToken("")).toBeNull();
  });
});
