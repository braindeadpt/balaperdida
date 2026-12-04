import { json, notFound, preflight, expired, nameKey, hashPass, newToken, readBody, rateLimit, tooMany } from "./_lib.js";

// POST /api/login {name, pass} -> {name, profile, token}
export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight();
  if (request.method !== "POST") return notFound();
  const body = await readBody(request);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const pass = typeof body.pass === "string" ? body.pass : "";

  const rlIp = await rateLimit(env, "login-ip", request, "all", 30, 600);
  if (!rlIp.ok) return tooMany(rlIp.retryAfter);
  const rlName = await rateLimit(env, "login-name", request, name || "sem-nome", 10, 600);
  if (!rlName.ok) return tooMany(rlName.retryAfter);

  const key = nameKey(name);
  const rec = name ? await env.DB.get(key, "json") : null;
  if (!rec || typeof rec !== "object" || !rec.salt || !rec.hash) return expiredErr();

  const hash = await hashPass(pass, rec.salt);
  if (hash !== rec.hash) return expiredErr();

  const token = await newToken(env, key);
  return json({ name: rec.name, profile: rec.profile, token });
}

// O login usa a mensagem de credenciais, não a de sessão.
function expiredErr() {
  return json({ err: "Nome ou palavra-passe errados" }, 401);
}
