// MCP over Streamable HTTP (stateless, JSON responses). Each request runs as the Wanderlog user in its bearer token.
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { baseUrl, cors, unseal } from "../lib/auth.js";
import { UA } from "../lib/wanderlog-login.js";
import { normalizeCookie } from "../dist/config.js";
import { RestClient } from "../dist/transport/rest.js";
import { ShareDBPool } from "../dist/transport/sharedb.js";
import { TripCache } from "../dist/cache/trip-cache.js";
import { buildServer } from "../dist/server.js";

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  const tok = bearer && unseal("access", bearer);
  const challenge = (error) => {
    res.setHeader(
      "WWW-Authenticate",
      `Bearer resource_metadata="${baseUrl(req)}/.well-known/oauth-protected-resource"${error ? `, error="${error}"` : ""}`,
    );
    return res.status(401).json({ error: error ?? "unauthorized" });
  };
  if (!tok) return challenge(bearer ? "invalid_token" : null);
  if (req.method !== "POST") return res.status(405).setHeader("Allow", "POST").end();

  // ponytail: fresh clients per request rather than sharing WebSockets across frozen serverless invocations.
  const config = {
    cookieHeader: normalizeCookie(tok.sid),
    baseUrl: "https://wanderlog.com",
    wsBaseUrl: "wss://wanderlog.com",
    userAgent: UA,
  };
  const rest = new RestClient(config);
  // A logged-out Wanderlog session reads as an empty anonymous account, so check it and send the app back to sign-in.
  const me = await rest.getUser().catch(() => null);
  if (me?.id !== tok.uid) return challenge("invalid_token");
  const pool = new ShareDBPool(config);
  const ctx = {
    config,
    rest,
    pool,
    tripCache: new TripCache(rest, pool),
    userId: tok.uid,
    authenticated: true,
  };

  const server = buildServer(ctx);
  // OpenAI rejects tool descriptions over 1024 characters, and a single long one makes ChatGPT drop the whole app.
  for (const tool of Object.values(server._registeredTools ?? {})) {
    if (tool.description?.length > 1024) {
      const cut = tool.description.slice(0, 1020);
      const end = cut.lastIndexOf("\n");
      tool.description = (end > 600 ? cut.slice(0, end) : cut).trimEnd() + " …";
    }
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("finish", () => {
    if (res.statusCode >= 400)
      console.log(
        `mcp ${res.statusCode} ${req.body?.method ?? "?"} proto=${req.headers["mcp-protocol-version"] ?? "-"} accept=${req.headers.accept ?? "-"}`,
      );
  });
  res.on("close", () => {
    transport.close();
    server.close();
    pool.closeAll();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
