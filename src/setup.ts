// First resources of a client account: Secrets Store and empty workers.
const API = "https://api.cloudflare.com/client/v4";

// Only these secrets can be written from the admin.
const ALLOWED = new Set(["MAIN_USERNAME", "MAIN_PASSWORD", "PARENTS_PASSWORD", "APP_LOGIN_KEY", "TURNSTILE_SECRET_KEY", "USER_FIRST_NAME"]);

// Same list as CONFIGURATION in update-client-account.
export const WORKERS = [
  "update-client-account", "ed-client-worker", "mega-client-worker", "authentication-client-worker", "crons-client-worker",
  "ai-client-worker", "luma-client-worker", "main-client-worker", "lumaquiz-client-worker", "notifications-client-worker",
  "admin-client-worker", "logs-client-worker",
];

type Call = (path: string, init?: { method?: string; body?: unknown; missing?: boolean }) => Promise<any>;

/** Cloudflare API limited to one account. `missing`: a 404 answers null. */
export function client(token: string, account: string, fetchImpl: typeof fetch = fetch): Call {
  return async (path, { method = "GET", body, missing = false } = {}) => {
    const form = body instanceof FormData;
    const response = await fetchImpl(`${API}/accounts/${account}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && !form ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: form ? body as FormData : JSON.stringify(body) } : {}),
    });
    if (missing && response.status === 404) { await response.body?.cancel(); return null; }
    const result: any = await response.json().catch(() => null);
    if (!response.ok || result?.success === false) {
      throw new Error(`${method} ${path.split("?")[0]} : ${response.status} ${result?.errors?.[0]?.message || ""}`.trim());
    }
    return result?.result;
  };
}

export async function saveSecrets(cloudflare: Call, values: Record<string, unknown>): Promise<string[]> {
  const wanted = Object.entries(values).filter(([name, value]) => ALLOWED.has(name) && typeof value === "string" && value);
  if (!wanted.length) return [];
  let store = (await cloudflare("/secrets_store/stores"))?.[0];
  if (!store?.id) store = [await cloudflare("/secrets_store/stores", { method: "POST", body: { name: "default_secrets_store" } })].flat()[0];
  const base = `/secrets_store/stores/${store.id}/secrets`;
  const existing = new Map<string, string>(((await cloudflare(`${base}?per_page=100`)) || []).map((secret: any) => [secret.name, secret.id]));
  for (const [name, value] of wanted) {
    const id = existing.get(name);
    await (id
      ? cloudflare(`${base}/${id}`, { method: "PATCH", body: { value } })
      : cloudflare(base, { method: "POST", body: [{ name, value, scopes: ["workers"], comment: "Lumaris" }] }));
  }
  return wanted.map(([name]) => name);
}

/**
 * Cloudflare refuses a binding to a worker that does not exist, and ours refer
 * to each other. Missing ones are created empty, closed, then replaced.
 */
export async function prepareWorkers(cloudflare: Call): Promise<string[]> {
  const present = new Set(((await cloudflare("/workers/scripts")) || []).map((script: any) => script.id));
  const created: string[] = [];
  for (const name of WORKERS) {
    if (present.has(name)) continue;
    const form = new FormData();
    form.append("metadata", new Blob([JSON.stringify({ main_module: "index.js", compatibility_date: "2026-07-19" })], { type: "application/json" }));
    form.append("index.js", new Blob(["export default { fetch: () => new Response(null, { status: 404 }) };"], { type: "application/javascript+module" }), "index.js");
    await cloudflare(`/workers/scripts/${name}`, { method: "PUT", body: form });
    created.push(name);
  }
  return created;
}

export const setWorkerSecret = (cloudflare: Call, worker: string, name: string, text: string) =>
  cloudflare(`/workers/scripts/${worker}/secrets`, { method: "PUT", body: { name, text, type: "secret_text" } });
