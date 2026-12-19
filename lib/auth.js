// Stateless OAuth helpers. Every token, code and client id is an AES-256-GCM sealed JSON blob
// (type + expiry inside), so the server keeps no database. Rotating TOKEN_SECRET logs everyone out.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const ACCESS_TTL = 7 * 86400;
export const REFRESH_TTL = 365 * 86400;
export const SCOPE = "wanderlog";

function key() {
  const k = Buffer.from(process.env.TOKEN_SECRET ?? "", "base64url");
  if (k.length !== 32) throw new Error("TOKEN_SECRET must be 32 random bytes, base64url-encoded");
  return k;
}

export function seal(type, data, ttlSeconds) {
  const payload = JSON.stringify({
    ...data,
    t: type,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  return "v1." + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** Returns the payload, or null if the blob is forged, of another type, or expired. */
export function unseal(type, blob) {
  if (typeof blob !== "string" || !blob.startsWith("v1.")) return null;
  try {
    const raw = Buffer.from(blob.slice(3), "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const p = JSON.parse(
      Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"),
    );
    return p.t === type && p.exp > Date.now() / 1000 ? p : null;
  } catch {
    return null;
  }
}

export const pkceOk = (verifier, challenge) =>
  typeof verifier === "string" &&
  verifier.length >= 43 &&
  createHash("sha256").update(verifier).digest("base64url") === challenge;

export const baseUrl = (req) => `https://${req.headers["x-forwarded-host"] ?? req.headers.host}`;

export function cors(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "authorization, content-type, mcp-protocol-version, mcp-session-id",
  );
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return true;
  }
  return false;
}

export function okRedirect(uri) {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    return (
      u.protocol === "https:" ||
      (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))
    );
  } catch {
    return false;
  }
}

/** A client is either one we registered (sealed id) or a Client ID Metadata Document URL. */
export async function resolveClient(clientId) {
  if (typeof clientId !== "string") return null;
  if (clientId.startsWith("https://")) {
    try {
      const r = await fetch(clientId, {
        signal: AbortSignal.timeout(5000),
        headers: { accept: "application/json" },
      });
      const doc = await r.json();
      if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null;
      return {
        name: String(doc.client_name ?? new URL(clientId).host).slice(0, 80),
        redirectUris: doc.redirect_uris,
      };
    } catch {
      return null;
    }
  }
  const c = unseal("client", clientId);
  return c && { name: c.n, redirectUris: c.r };
}
