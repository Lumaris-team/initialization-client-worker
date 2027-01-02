// Installs a client account, one step per request so that each one keeps its
// own Cloudflare limits. Only admin-worker can call it (see link.ts).
//
//   POST /link      {code}    → {token}
//   POST /secrets   {values}  → creates the Secrets Store and its secrets
//   POST /prepare             → empty workers, so that bindings can be created
//   POST /updater             → deploys update-client-account with its token
//   POST /entry               → deploys admin-client-worker, which does the rest
//   POST /self                → updates this worker
import { isLinked, openLink } from "./link.js";
import { errMsg, logError } from "./log.js";
import { client, prepareWorkers, saveSecrets, setWorkerSecret } from "./setup.js";
import { updateWorker } from "./worker-updater.js";

const NAME = "initialization-client-worker";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

async function deploy(env: any, name: string) {
  await updateWorker(
    { name, owner: "Lumaris-team", repo: name, worker: name, assetsDirectory: "src/frontend", mainModule: "src/index.js" },
    { token: env.CLOUDFLARE_ACCOUNT_TOKEN, accountId: env.CLOUDFLARE_ACCOUNT_ID },
  );
  return json({ name, status: "deployed" });
}

async function handle(request: Request, env: any): Promise<Response> {
  const path = new URL(request.url).pathname;
  const account = String(env.ACCOUNT_USERNAME || "");
  if (request.method !== "POST" || !account) return json({ error: "not_found" }, 404);
  const text = await request.text();
  if (text.length > 8192) return json({ error: "too_large" }, 413);
  let body: any = {};
  try { body = JSON.parse(text || "{}"); } catch { return json({ error: "invalid_json" }, 400); }

  if (path === "/link") {
    const token = await openLink(env, NAME, account, body?.code);
    return token ? json({ token }) : json({ error: "forbidden" }, 403);
  }
  if (!await isLinked(request, env, NAME, account)) return json({ error: "forbidden" }, 403);

  const cloudflare = client(env.CLOUDFLARE_ACCOUNT_TOKEN, env.CLOUDFLARE_ACCOUNT_ID);
  switch (path) {
    case "/secrets": return json({ saved: await saveSecrets(cloudflare, body?.values || {}) });
    case "/prepare": return json({ created: await prepareWorkers(cloudflare) });
    case "/updater": {
      const result = await deploy(env, "update-client-account");
      await setWorkerSecret(cloudflare, "update-client-account", "CLOUDFLARE_ACCOUNT_TOKEN", env.CLOUDFLARE_ACCOUNT_TOKEN);
      await setWorkerSecret(cloudflare, "update-client-account", "CLOUDFLARE_ACCOUNT_ID", env.CLOUDFLARE_ACCOUNT_ID);
      return result;
    }
    case "/entry": return deploy(env, "admin-client-worker");
    case "/self": return deploy(env, NAME);
    default: return json({ error: "not_found" }, 404);
  }
}

export default {
  async fetch(request: Request, env: any) {
    try { return await handle(request, env); }
    catch (error) {
      // The message names the missing permission or repository, never a secret.
      logError("setup.request.failed", { path: new URL(request.url).pathname, error: errMsg(error) });
      return json({ error: "setup_failed", detail: errMsg(error).slice(0, 300) }, 502);
    }
  },
};
