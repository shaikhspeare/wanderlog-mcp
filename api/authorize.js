// OAuth authorize: GET shows the sign-in page, POST logs in to Wanderlog and redirects back with a code.
import { okRedirect, resolveClient, seal, unseal } from "../lib/auth.js";
import { loginWithAppLink, loginWithPassword } from "../lib/wanderlog-login.js";

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

function page(res, status, { clientName, reqBlob, error, email, mode, fatal }) {
  const form = fatal
    ? ""
    : `
  <form method="post" class="card">
    <input type="hidden" name="req" value="${esc(reqBlob)}">
    <input type="hidden" name="mode" value="password">
    <h2>Wanderlog email and password</h2>
    <label>Email<input type="email" name="email" autocomplete="username" value="${esc(email)}" required></label>
    <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
    <button>Connect</button>
  </form>
  <form method="post" class="card"${mode === "link" ? ' id="link"' : ""}>
    <input type="hidden" name="req" value="${esc(reqBlob)}">
    <input type="hidden" name="mode" value="link">
    <h2>Signed in with Google or Apple?</h2>
    <ol>
      <li>On your phone, open <a href="https://wanderlog.com" target="_blank" rel="noopener">wanderlog.com</a> in Safari or Chrome, logged in.</li>
      <li>Open any trip, then press and hold <b>Open in free app</b> and choose <b>Copy Link</b>. A normal tap opens the app instead.</li>
      <li>Paste it here.</li>
    </ol>
    <label>App link<input type="text" name="link" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://wanderlog.app.link/…" required></label>
    <button>Connect</button>
    <p class="small">That link logs anyone into your Wanderlog for a while, so only paste it here.</p>
  </form>
  <p class="small">Your password or link is used once to log in to Wanderlog and isn't stored. ${esc(clientName)} gets a token that only works for your own trips.</p>`;
  res
    .status(status)
    .setHeader("Content-Type", "text/html; charset=utf-8")
    .setHeader("Cache-Control", "no-store").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect Wanderlog</title>
<style>
  :root { color-scheme: light dark; --fg:#1d1d1f; --muted:#6e6e73; --bg:#f5f5f7; --card:#fff; --line:#d2d2d7; --accent:#f75940; }
  @media (prefers-color-scheme: dark) { :root { --fg:#f5f5f7; --muted:#a1a1a6; --bg:#000; --card:#1c1c1e; --line:#3a3a3c; } }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color:var(--fg); background:var(--bg); }
  main { max-width:440px; margin:0 auto; padding:32px 20px 48px; }
  h1 { font-size:24px; margin:0 0 4px; } h2 { font-size:17px; margin:0 0 12px; }
  .lead { color:var(--muted); margin:0 0 20px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:18px; margin:0 0 14px; }
  label { display:block; font-size:14px; color:var(--muted); margin:0 0 12px; }
  input[type=email], input[type=password], input[type=text] { display:block; width:100%; margin-top:4px; padding:11px 12px; font:inherit; color:var(--fg); background:transparent; border:1px solid var(--line); border-radius:10px; }
  button { width:100%; padding:12px; font:600 16px/1 inherit; font-family:inherit; color:#fff; background:var(--accent); border:0; border-radius:10px; cursor:pointer; }
  ol { padding-left:20px; margin:0 0 14px; } li { margin-bottom:6px; }
  .error { background:#ffe5e0; color:#8a1c0b; border-radius:10px; padding:10px 12px; margin:0 0 14px; }
  .small { font-size:13px; color:var(--muted); margin:10px 0 0; }
  a { color:var(--accent); }
</style></head>
<body><main>
  <h1>Connect Wanderlog</h1>
  <p class="lead">${fatal ? "" : `${esc(clientName)} wants to view and edit your Wanderlog trips.`}</p>
  ${error ? `<p class="error">${esc(error)}</p>` : ""}
  ${form}
</main></body></html>`);
}

function redirectWith(res, redirectUri, params) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  res.status(302).setHeader("Location", u.toString()).end();
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    const q = req.query;
    const client = await resolveClient(q.client_id);
    if (!client)
      return page(res, 400, {
        fatal: true,
        error:
          "This connection request came from an unknown app. Start again from ChatGPT or Claude.",
      });
    if (!okRedirect(q.redirect_uri) || !client.redirectUris.includes(q.redirect_uri)) {
      return page(res, 400, {
        fatal: true,
        error: "This connection request has an unexpected return address, so it was stopped.",
      });
    }
    if (q.response_type !== "code")
      return redirectWith(res, q.redirect_uri, {
        error: "unsupported_response_type",
        state: q.state,
      });
    if (!q.code_challenge || q.code_challenge_method !== "S256") {
      return redirectWith(res, q.redirect_uri, {
        error: "invalid_request",
        error_description: "PKCE (S256) is required",
        state: q.state,
      });
    }
    const reqBlob = seal(
      "authreq",
      {
        cid: q.client_id,
        ru: q.redirect_uri,
        st: q.state ?? null,
        cc: q.code_challenge,
        n: client.name,
      },
      30 * 60,
    );
    return page(res, 200, { clientName: client.name, reqBlob });
  }

  if (req.method !== "POST") return res.status(405).setHeader("Allow", "GET, POST").end();
  const b = req.body ?? {};
  const ar = unseal("authreq", b.req);
  if (!ar)
    return page(res, 400, {
      fatal: true,
      error: "This sign-in page expired. Start the connection again from ChatGPT or Claude.",
    });

  const result =
    b.mode === "link"
      ? await loginWithAppLink(b.link)
      : await loginWithPassword(b.email, b.password);
  if (result.error)
    return page(res, 200, {
      clientName: ar.n,
      reqBlob: b.req,
      error: result.error,
      email: b.mode === "link" ? "" : b.email,
      mode: b.mode,
    });

  const code = seal(
    "code",
    { sid: result.sid, uid: result.user.id, cid: ar.cid, ru: ar.ru, cc: ar.cc },
    5 * 60,
  );
  redirectWith(res, ar.ru, {
    code,
    state: ar.st,
    iss: `https://${req.headers["x-forwarded-host"] ?? req.headers.host}`,
  });
}
