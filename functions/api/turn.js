import { json, notFound } from "./_lib.js";

// GET /api/turn -> {urls, username, credential}
//
// Fornecedor por omissão: Metered Open Relay (20 GB/mês grátis, sem cartão).
//   METERED_API_KEY  chave da app em dashboard.metered.ca (Open Relay/TURN)
//   METERED_APP      subdomínio da app em metered.live (por omissão "balaperdida")
//
// Modo genérico, para qualquer outro fornecedor com credenciais fixas:
//   TURN_URLS       ex.: "turn:host:3478?transport=udp,turns:host:5349"
//   TURN_USERNAME / TURN_CREDENTIAL
//
// TURN_API_URL só existe para apontar a API a um servidor de teste local.
// As credenciais ficam em cache no KV 12 horas: evita pedir a cada arranque de
// partida e poupa chamadas ao fornecedor.
const CACHE_KEY = "turn:cred";
const CACHE_TTL = 60 * 60 * 12;

async function fromMetered(env) {
  const app = env.METERED_APP || "balaperdida";
  const base = env.TURN_API_URL || `https://${app}.metered.live`;
  const url = `${base}/api/v1/turn/credentials?apiKey=${encodeURIComponent(env.METERED_API_KEY)}`;
  const r = await fetch(url, { headers: { accept: "application/json" } });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  const list = Array.isArray(j) ? j : (j && j.iceServers) || [];
  // Junta TODAS as URLs TURN com credenciais (UDP, TCP, TLS): em 4G/CGNAT o
  // recurso a TCP/TLS é o que salva a ligação.
  const withCreds = list.filter((s) => s && s.username && s.credential);
  const pick = withCreds[0];
  if (!pick) return null;
  // Só as URLs que usam ESTAS credenciais: misturar utilizadores diferentes
  // faria o TURN recusar a alocação.
  const urls = [];
  withCreds.filter((s) => s.username === pick.username && s.credential === pick.credential).forEach((s) => {
    (Array.isArray(s.urls) ? s.urls : [s.urls]).forEach((u) => {
      if (typeof u === "string" && u && urls.indexOf(u) < 0) urls.push(u);
    });
  });
  return { urls, username: pick.username, credential: pick.credential };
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
  if (!env.METERED_API_KEY && !env.TURN_URLS) return json({ err: "turn não configurado" }, 503);

  let cached = null;
  try {
    cached = await env.DB.get(CACHE_KEY, "json");
  } catch (e) {}
  if (cached && cached.username && cached.credential) return json(cached);

  let out = null;
  if (env.METERED_API_KEY) {
    try {
      out = await fromMetered(env);
    } catch (e) {
      out = null;
    }
  }
  if (!out) out = fromStatic(env);
  if (!out) return json({ err: "turn indisponível" }, 502);

  try {
    await env.DB.put(CACHE_KEY, JSON.stringify(out), { expirationTtl: CACHE_TTL });
  } catch (e) {}
  return json(out);
}
