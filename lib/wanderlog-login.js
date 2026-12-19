// Logs in to Wanderlog server-side and returns the connect.sid session cookie.
// Two ways in: email + password, or the "Open in free app" link from wanderlog.com on a phone,
// which carries a loginToken (that's how Wanderlog logs its own app in, so it works for Google/Apple accounts).
const WL = "https://wanderlog.com";
export const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36";

async function post(path, body) {
  const r = await fetch(WL + path, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": UA },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const sid = (r.headers.getSetCookie?.() ?? [])
    .map((c) => c.split(";")[0])
    .find((c) => c.startsWith("connect.sid="));
  const json = await r.json().catch(() => null);
  return {
    ok: r.ok && json?.success !== false,
    sid,
    message: json?.messages?.[0] ?? json?.message ?? null,
  };
}

async function whoAmI(sid) {
  const r = await fetch(WL + "/api/user", {
    headers: { cookie: sid, "user-agent": UA },
    signal: AbortSignal.timeout(15000),
  });
  const u = (await r.json().catch(() => null))?.user;
  return u ? { id: u.id, username: u.username } : null;
}

async function finish(res, fallbackError) {
  if (!res.ok || !res.sid) return { error: res.message || fallbackError };
  const user = await whoAmI(res.sid);
  return user ? { sid: res.sid, user } : { error: fallbackError };
}

export async function loginWithPassword(email, password) {
  if (!email || !password) return { error: "Enter your Wanderlog email and password." };
  return finish(
    await post("/api/user/login", { email: String(email).trim(), password: String(password) }),
    "Wanderlog didn't accept that email and password.",
  );
}

/** Finds the loginToken in a pasted app link (however many times it's URL-encoded) or a bare token. */
export function extractLoginToken(text) {
  let s = String(text ?? "").trim();
  for (let i = 0; i < 4; i++) {
    const m = s.match(/loginToken(?:=|%3D)([A-Za-z0-9_-]{16,128})/);
    if (m) return m[1];
    try {
      const d = decodeURIComponent(s);
      if (d === s) break;
      s = d;
    } catch {
      break;
    }
  }
  return /^[A-Za-z0-9_-]{24,128}$/.test(s) ? s : null;
}

export async function loginWithAppLink(text) {
  const loginToken = extractLoginToken(text);
  if (!loginToken)
    return {
      error:
        'That doesn\'t look like a Wanderlog app link. Copy the "Open in free app" link and try again.',
    };
  return finish(
    await post("/api/user/loginToken/login", { loginToken }),
    'That link didn\'t work. Copy a fresh "Open in free app" link and try again.',
  );
}
