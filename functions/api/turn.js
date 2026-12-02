import { json, notFound } from "./_lib.js";

// GET /api/turn -> {urls, username, credential}
//
// Fornecedor: Turnix (turnix.io) — plano gratuito, sem cartão.
//   TURNIX_API_TOKEN  token do projeto (dashboard -> API Tokens). Fica só aqui.
//   TURN_TTL          validade da credencial em segundos (opcional, 3600).
//   TURN_REGION       região preferida (opcional; o plano free só tem trial).
//
// Modo genérico, para qualquer fornecedor com credenciais fixas:
//   TURN_URLS       ex.: "turn:host:3478?transport=udp,turns:host:5349"
//   TURN_USERNAME / TURN_CREDENTIAL
//
// TURN_API_URL só existe para apontar a API a um servidor de teste local.
// As credenciais ficam em cache no KV até pouco antes de expirarem: evita criar
// uma credencial nova a cada arranque de partida e poupa chamadas ao fornecedor.
const CACHE_KEY = "turn:cred";
const DEFAULT_TTL = 3600;
const MAX_TTL = 86400;

// Junta as URLs TURN que partilham as mesmas credenciais. Em 4G/CGNAT o recurso
// a TCP/TLS é o que salva a ligação; misturar credenciais faria o TURN recusar
// a alocação.
function flatten(list) {
  const withCreds = (Array.isArray(list) ? list : []).filter((s) => s && s.username && s.credential);
  const pick = withCreds[0];
  if (!pick) return null;
  const urls = [];
  withCreds
    .filter((s) => s.username === pick.username && s.credential === pick.credential)
    .forEach((s) => {
      (Array.isArray(s.urls) ? s.urls : [s.urls]).forEach((u) => {
        if (typeof u === "string" && u && urls.indexOf(u) < 0) urls.push(u);
      });
    });
  if (!urls.length) return null;
  return { urls, username: pick.username, credential: pick.credential };
}

async function fromTurnix(env, request) {
  const base = env.TURN_API_URL || "https://turnix.io";
  const ttl = Math.max(
    60,
    Math.min(MAX_TTL, parseInt(env.TURN_TTL, 10) || DEFAULT_TTL)
  );
  const headers = {
    authorization: `Bearer ${env.TURNIX_API_TOKEN}`,
    "content-type": "application/json",
    accept: "application/json",
  };
  // Sem isto o Turnix escolhe a região pelo IP do servidor; com o IP do jogador
  // escolhe a mais próxima dele.
  const ip =
    request.headers.get("cf-connecting-ip") ||
    String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  if (ip) headers["x-turn-client-ip"] = ip;

  const body = { ttl };
  if (env.TURN_REGION) body.preferred_region = env.TURN_REGION;

  const r = await fetch(`${base}/api/v1/credentials/ice`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (r.status === 429) return { limit: true };
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  const out = flatten(j && (j.iceServers || j));
  if (!out) return null;
  return { cred: out, ttl };
}

function fromStatic(env) {
  const urls = String(env.TURN_URLS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!urls.length || !env.TURN_USERNAME || !env.TURN_CREDENTIAL) return null;
  return { urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL };
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") return notFound();
  if (!env.TURNIX_API_TOKEN && !(env.TURN_URLS && env.TURN_USERNAME && env.TURN_CREDENTIAL)) {
    return json({ err: "turn não configurado" }, 503);
  }

  let cached = null;
  try {
    cached = await env.DB.get(CACHE_KEY, "json");
  } catch (e) {}
  if (cached && cached.username && cached.credential) {
    if (!cached.exp || cached.exp > Date.now()) {
      return json({ urls: cached.urls, username: cached.username, credential: cached.credential });
    }
  }

  let fresh = null;
  if (env.TURNIX_API_TOKEN) {
    try {
      fresh = await fromTurnix(env, request);
    } catch (e) {
      fresh = null;
    }
  }
  if (fresh && fresh.limit) {
    const st = fromStatic(env);
    if (st) return json(st);
    return json({ err: "turn limite de tráfego atingido" }, 503);
  }
  if (fresh) {
    // Guarda só enquanto a credencial for válida (com 5 min de margem).
    const keep = Math.max(60, fresh.ttl - 300);
    try {
      await env.DB.put(
        CACHE_KEY,
        JSON.stringify({ ...fresh.cred, exp: Date.now() + keep * 1000 }),
        { expirationTtl: keep }
      );
    } catch (e) {}
    return json(fresh.cred);
  }

  const st = fromStatic(env);
  if (!st) return json({ err: "turn indisponível" }, 502);
  return json(st);
}
