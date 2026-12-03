import { json, notFound, preflight } from "./_lib.js";

// POST /api/logout -> {ok:true}. Sem token também responde 200 (idempotente).
export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight();
  if (request.method !== "POST") return notFound();
  const h = request.headers.get("authorization") || "";
  const m = h.match(/^Bearer\s+([0-9a-f]{64})$/i);
  if (m) await env.DB.delete("t:" + m[1].toLowerCase());
  return json({ ok: true });
}
