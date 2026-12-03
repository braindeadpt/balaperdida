// O endpoint TURN devolve credenciais de relay. Ao contrário dos endpoints de
// conta/ranking, não pode usar ACAO "*": só origens de desenvolvimento local
// recebem CORS; em produção o cliente é same-origin e não precisa dele.
function turnCorsHeaders(request) {
  const none = { vary: "origin" };
  const origin = request.headers.get("origin") || "";
  if (!origin) return none;
  try {
    const u = new URL(origin);
    const local = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]");
    if (!local) return none;
    return {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "86400",
      vary: "origin",
    };
  } catch (e) {
    return none;
  }
}

function turnJson(request, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...turnCorsHeaders(request) },
  });
}

function turnPreflight(request) {
  return new Response(null, { status: 204, headers: turnCorsHeaders(request) });
}

// GET /api/turn -> {urls, username, credential}
//
// Fornecedor: Turnix (turnix.io) — plano gratuito, sem cartão.
//   TURNIX_API_TOKEN  token do projeto (dashboard -> API Tokens). Fica só aqui.
//   TURN_TTL          validade da credencial em segundos (opcional, 3600).
//   TURN_REGION       região preferida (opcional; o plano free só tem trial).
//
// Modo genérico, para qualquer fornecedor com credenciais fixas de reserva:
//   TURN_URLS / TURN_USERNAME / TURN_CREDENTIAL
//
// TURN_API_URL só existe para apontar a API a um servidor de teste local.
//
// Cache: a credencial é criada para a região mais próxima do IP de cada jogador,
// por isso a chave é a zona desse IP — uma chave única servia a região de quem
// chegasse primeiro a todos os outros (foi o que aconteceu com us-west a
// jogadores portugueses). O Worker não tem base GeoIP, portanto a zona é o
// prefixo do IP (/16 em IPv4, /48 em IPv6) e a região de cada zona fica a ser a
// que o fornecedor escolher para ela. A credencial é guardada até pouco antes de
// expirar, e a região já conhecida da zona é pedida de novo como preferida, para
// não andar a saltar entre regiões.
const CACHE_PREFIX = "turn:cred:";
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

// IP público do jogador tal como a Cloudflare o vê.
function clientIp(request) {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf && cf.trim()) return cf.trim();
  return String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
}

// Zona estável do IP: o GeoIP não muda dentro do /16 (IPv4) nem do /48 (IPv6).
function ipBucket(ip) {
  const s = String(ip || "").trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return "v4:" + s.split(".").slice(0, 2).join(".");
  if (s.indexOf(":") >= 0) {
    const grupos = s.split(":").filter(Boolean);
    if (grupos.length) return "v6:" + grupos.slice(0, 3).join(":");
  }
  return "sem-ip";
}

// Região a partir do host das URLs TURN (ex.: turn:eu-central.turnix.io:3478).
function regionFromCred(cred) {
  const urls = (cred && cred.urls) || [];
  for (const u of urls) {
    const m = /^turns?:([a-z0-9][a-z0-9-]*)\./i.exec(String(u));
    if (m) return m[1].toLowerCase();
  }
  return null;
}

async function fromTurnix(env, ip, regiaoConhecida) {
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
  if (ip) headers["x-turn-client-ip"] = ip;

  const body = { ttl };
  const preferida = env.TURN_REGION || regiaoConhecida;
  if (preferida) body.preferred_region = preferida;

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
  if (request.method === "OPTIONS") return turnPreflight(request);
  if (request.method !== "GET") return turnJson(request, { err: "not found" }, 404);
  if (!env.TURNIX_API_TOKEN && !(env.TURN_URLS && env.TURN_USERNAME && env.TURN_CREDENTIAL)) {
    return turnJson(request, { err: "turn não configurado" }, 503);
  }

  const ip = clientIp(request);
  const zona = ipBucket(ip);
  const chave = CACHE_PREFIX + zona;

  let cached = null;
  try {
    cached = await env.DB.get(chave, "json");
  } catch (e) {}
  if (cached && cached.username && cached.credential) {
    if (!cached.exp || cached.exp > Date.now()) {
      return turnJson(request, { urls: cached.urls, username: cached.username, credential: cached.credential });
    }
  }

  let fresh = null;
  if (env.TURNIX_API_TOKEN) {
    try {
      fresh = await fromTurnix(env, ip, cached && cached.region);
    } catch (e) {
      fresh = null;
    }
  }
  if (fresh && fresh.limit) {
    const st = fromStatic(env);
    if (st) return turnJson(request, st);
    return turnJson(request, { err: "turn limite de tráfego atingido" }, 503);
  }
  if (fresh) {
    // Guarda só enquanto a credencial for válida (com 5 min de margem).
    const keep = Math.max(60, fresh.ttl - 300);
    const region = regionFromCred(fresh.cred);
    try {
      await env.DB.put(
        chave,
        JSON.stringify({ ...fresh.cred, region, exp: Date.now() + keep * 1000 }),
        { expirationTtl: keep }
      );
    } catch (e) {}
    return turnJson(request, fresh.cred);
  }

  const st = fromStatic(env);
  if (!st) return turnJson(request, { err: "turn indisponível" }, 502);
  return turnJson(request, st);
}
