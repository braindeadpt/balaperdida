import { json, notFound, preflight, expired, session, normalizeProfile, isValidProfile, putTop, readBody } from "./_lib.js";

// GET /api/me -> {name, profile}
// PUT /api/me {profile} -> {name, profile} normalizado
// Corpo inválido -> 400 (o servidor antigo respondia 200 e apagava o perfil)
export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight();
  const s = await session(request, env);
  if (!s) return expired();

  if (request.method === "GET") return json({ name: s.rec.name, profile: s.rec.profile });

  if (request.method === "PUT") {
    const body = await readBody(request);
    if (!isValidProfile(body.profile)) return json({ err: "Perfil inválido" }, 400);
    const profile = normalizeProfile(body.profile);
    const rec = { ...s.rec, profile, updated: Date.now() };
    await env.DB.put(s.key, JSON.stringify(rec));
    await putTop(env, rec.name, profile);
    return json({ name: rec.name, profile });
  }

  return notFound();
}
