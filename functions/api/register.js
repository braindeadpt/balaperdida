import { json, notFound, preflight, nameKey, randHex, hashPass, normalizeProfile, NAME_RE, newToken, putTop, readBody, rateLimit, tooMany } from "./_lib.js";

// POST /api/register {name, pass, profile} -> {name, profile, token}
export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight();
  if (request.method !== "POST") return notFound();
  const body = await readBody(request);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const pass = typeof body.pass === "string" ? body.pass : "";

  const rl = await rateLimit(env, "register-ip", request, "all", 5, 3600);
  if (!rl.ok) return tooMany(rl.retryAfter);

  if (!NAME_RE.test(name)) return json({ err: "Nome com 3 a 14 letras ou números" }, 400);
  if (pass.length < 4 || pass.length > 64) return json({ err: "Palavra-passe com pelo menos 4 caracteres" }, 400);

  const key = nameKey(name);
  if (await env.DB.get(key)) return json({ err: "Esse nome já existe" }, 409);

  const salt = randHex(16);
  const now = Date.now();
  const profile = normalizeProfile(body.profile);
  const rec = { name, salt, hash: await hashPass(pass, salt), created: now, updated: now, profile };
  await env.DB.put(key, JSON.stringify(rec));

  const token = await newToken(env, key);
  await putTop(env, name, profile);
  return json({ name, profile, token });
}
