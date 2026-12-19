// Dynamic client registration (RFC 7591). The client id is the sealed registration itself.
import { cors, okRedirect, seal, SCOPE } from "../lib/auth.js";

export default function handler(req, res) {
  if (cors(req, res)) return;
  if (req.method !== "POST") return res.status(405).setHeader("Allow", "POST").end();
  const body = req.body ?? {};
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!uris.length || !uris.every(okRedirect)) {
    return res.status(400).json({
      error: "invalid_redirect_uri",
      error_description: "redirect_uris must be https URLs (or http on localhost).",
    });
  }
  const name = String(body.client_name ?? "An AI app").slice(0, 80);
  res.status(201).json({
    client_id: seal("client", { r: uris, n: name }, 10 * 365 * 86400),
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name,
    redirect_uris: uris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    scope: SCOPE,
  });
}
