import { ACCESS_TTL, REFRESH_TTL, SCOPE, cors, pkceOk, seal, unseal } from "../lib/auth.js";

const fail = (res, error, description) =>
  res.status(400).json({ error, error_description: description });

export default function handler(req, res) {
  if (cors(req, res)) return;
  if (req.method !== "POST") return res.status(405).setHeader("Allow", "POST").end();
  res.setHeader("Cache-Control", "no-store");
  const b = req.body ?? {};
  let grant;
  if (b.grant_type === "authorization_code") {
    // ponytail: codes are stateless, so a replay inside their 5 minutes isn't detected; PKCE still binds them to the client that started the flow.
    grant = unseal("code", b.code);
    if (!grant) return fail(res, "invalid_grant", "The sign-in code is invalid or expired.");
    if (b.client_id && b.client_id !== grant.cid)
      return fail(res, "invalid_grant", "client_id doesn't match.");
    if (b.redirect_uri && b.redirect_uri !== grant.ru)
      return fail(res, "invalid_grant", "redirect_uri doesn't match.");
    if (!pkceOk(b.code_verifier, grant.cc)) return fail(res, "invalid_grant", "PKCE check failed.");
  } else if (b.grant_type === "refresh_token") {
    grant = unseal("refresh", b.refresh_token);
    if (!grant) return fail(res, "invalid_grant", "The refresh token is invalid or expired.");
    if (b.client_id && b.client_id !== grant.cid)
      return fail(res, "invalid_grant", "client_id doesn't match.");
  } else {
    return fail(res, "unsupported_grant_type", "Use authorization_code or refresh_token.");
  }
  const who = { sid: grant.sid, uid: grant.uid, cid: grant.cid };
  res.json({
    access_token: seal("access", who, ACCESS_TTL),
    token_type: "Bearer",
    expires_in: ACCESS_TTL,
    refresh_token: seal("refresh", who, REFRESH_TTL),
    scope: SCOPE,
  });
}
