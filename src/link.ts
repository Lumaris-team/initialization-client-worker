// Temporary access of the Lumaris team to this account.
//   1. admin-worker sends a 10-digit code to POST /link.
//   2. This worker asks admin-worker whether it really created that code.
//   3. It answers with a token that works for ten minutes, here only.
// Same file in admin-client-worker and initialization-client-worker.
const LIFETIME = 10 * 60;

const encoder = new TextEncoder();
const text64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const bytes64 = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), char => char.charCodeAt(0));
const signingKey = (secret: string, usage: "sign" | "verify") =>
  crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);

/** Returns a token when the admin confirms the code, else null. */
export async function openLink(env: any, worker: string, account: string, code: unknown, now = Date.now()): Promise<string | null> {
  if (typeof code !== "string" || !/^\d{10}$/.test(code) || !env.ADMIN_SESSION_KEY) return null;
  const response = await fetch(`${env.ADMIN_URL}/api/link/confirm`, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account, worker, code }),
  });
  const result: any = await response.json().catch(() => null);
  if (!response.ok || result?.confirmed !== true) return null;
  const payload = text64(encoder.encode(JSON.stringify({ worker, account, exp: Math.floor(now / 1000) + LIFETIME })));
  const signature = await crypto.subtle.sign("HMAC", await signingKey(env.ADMIN_SESSION_KEY, "sign"), encoder.encode(payload));
  return `${payload}.${text64(new Uint8Array(signature))}`;
}

export async function isLinked(request: Request, env: any, worker: string, account: string, now = Date.now()): Promise<boolean> {
  const [, payload, signature] = request.headers.get("Authorization")?.match(/^Bearer ([\w-]{20,400})\.([\w-]{43})$/) || [];
  if (!payload || !env.ADMIN_SESSION_KEY) return false;
  if (!await crypto.subtle.verify("HMAC", await signingKey(env.ADMIN_SESSION_KEY, "verify"), bytes64(signature), encoder.encode(payload))) return false;
  const claims = JSON.parse(new TextDecoder().decode(bytes64(payload)));
  return claims.worker === worker && claims.account === account && claims.exp > now / 1000;
}
