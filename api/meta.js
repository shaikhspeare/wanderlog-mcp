import { baseUrl, cors, SCOPE } from "../lib/auth.js";

export default function handler(req, res) {
  if (cors(req, res)) return;
  const b = baseUrl(req);
  if (req.query.kind === "resource") {
    return res.json({
      resource: `${b}/mcp`,
      authorization_servers: [b],
      bearer_methods_supported: ["header"],
      scopes_supported: [SCOPE],
      resource_name: "Wanderlog",
    });
  }
  res.json({
    issuer: b,
    authorization_endpoint: `${b}/authorize`,
    token_endpoint: `${b}/token`,
    registration_endpoint: `${b}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
    client_id_metadata_document_supported: true,
  });
}
