import test from "node:test";
import assert from "node:assert/strict";
import { client, prepareWorkers, saveSecrets, WORKERS } from "../src/setup.ts";

const ok = (result) => Response.json({ success: true, result });

test("secrets are created once, then updated, and unknown names are ignored", async () => {
  const calls = [];
  const cloudflare = client("token", "acc", async (url, init) => {
    const path = url.split("/accounts/acc")[1];
    calls.push([init.method, path, init.body]);
    if (init.method === "GET") return ok(path.endsWith("/stores") ? [{ id: "s1" }] : [{ id: "old", name: "MAIN_PASSWORD" }]);
    return ok({});
  });
  const saved = await saveSecrets(cloudflare, { MAIN_USERNAME: "lea", MAIN_PASSWORD: "hash", OTHER: "x", PARENTS_PASSWORD: "" });
  assert.deepEqual(saved, ["MAIN_USERNAME", "MAIN_PASSWORD"]);
  assert.deepEqual(calls.slice(2).map(([method, path]) => `${method} ${path}`), [
    "POST /secrets_store/stores/s1/secrets", "PATCH /secrets_store/stores/s1/secrets/old",
  ]);
  assert.equal(calls.some(([, , body]) => String(body).includes("OTHER")), false);
});

test("only missing workers are created empty", async () => {
  const cloudflare = client("token", "acc", async (_url, init) => ok(init.method === "GET" ? [{ id: "main-client-worker" }] : {}));
  const created = await prepareWorkers(cloudflare);
  assert.equal(created.length, WORKERS.length - 1);
  assert.equal(created.includes("main-client-worker"), false);
});

test("a Cloudflare refusal is reported without the token", async () => {
  const cloudflare = client("very-secret", "acc", async () =>
    Response.json({ success: false, errors: [{ message: "Authentication error" }] }, { status: 403 }));
  await assert.rejects(cloudflare("/workers/scripts"), (error) => /403 Authentication error/.test(error.message) && !error.message.includes("very-secret"));
});
