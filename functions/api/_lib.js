// Utilitários partilhados pelas Functions de /api/*.
// Este ficheiro não exporta onRequest*, portanto NÃO gera rota.

export const TOKEN_TTL = 60 * 60 * 24 * 365; // 365 dias, como os tokens atuais
export const MAX_COINS = 100000000; // teto observado no servidor em produção
export const MAX_LVL = 999; // tecto do nível: impede forjar o ranking por API
export const TOP_KEY = "top";
// 3 a 14 caracteres: letras latinas com acento, dígitos, espaço, - e _
export const NAME_RE = /^[A-Za-z0-9À-ÖØ-öø-ÿ _-]{3,14}$/;

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
  "access-control-max-age": "86400",
};

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS_HEADERS },
  });
}

// Desenvolvimento local: o cliente em localhost usa a API publicada, por isso
// os preflights OPTIONS têm de responder antes da validação do método real.
export function preflight() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function tooMany(retryAfter) {
  return new Response(JSON.stringify({ err: "Demasiadas tentativas. Tenta novamente dentro de alguns minutos." }), {
    status: 429,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": String(Math.max(1, retryAfter | 0)),
      ...CORS_HEADERS,
    },
  });
}

function clientIp(request) {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf && cf.trim()) return cf.trim();
  return String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "sem-ip";
}

// Rate limit simples em KV, por IP + ação + assunto. Não é transacional, mas
// chega para travar brute force comum sem depender de serviços externos.
export async function rateLimit(env, action, request, subject, limit, windowSec) {
  const enc = new TextEncoder();
  const ipHashBuf = await crypto.subtle.digest("SHA-256", enc.encode(clientIp(request)));
  const ipHash = hex(ipHashBuf).slice(0, 24);
  const subj = String(subject || "all").toLowerCase().slice(0, 60) || "all";
  const key = "rl:" + action + ":" + ipHash + ":" + subj;
  const now = Date.now(), windowMs = windowSec * 1000;
  let rec = null;
  try { rec = await env.DB.get(key, "json"); } catch (e) {}
  if (!rec || typeof rec !== "object" || !rec.reset || rec.reset <= now) {
    rec = { n: 1, reset: now + windowMs };
    try { await env.DB.put(key, JSON.stringify(rec), { expirationTtl: Math.max(60, windowSec) }); } catch (e) {}
    return { ok: true, retryAfter: 0 };
  }
  const retryAfter = Math.max(1, Math.ceil((rec.reset - now) / 1000));
  if ((rec.n | 0) >= limit) return { ok: false, retryAfter };
  rec.n = (rec.n | 0) + 1;
  try { await env.DB.put(key, JSON.stringify(rec), { expirationTtl: Math.max(60, retryAfter + 30) }); } catch (e) {}
  return { ok: true, retryAfter: 0 };
}

export function notFound() {
  return json({ err: "not found" }, 404);
}

export function expired() {
  return json({ err: "Sessão expirada" }, 401);
}

export function nameKey(name) {
  return "u:" + String(name).toLowerCase();
}

function hex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function randHex(bytes) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return hex(b);
}

// PBKDF2-SHA256, 100 000 iterações, 32 bytes, saída hex.
// O sal é usado como TEXTO (os 32 caracteres hex), não como os 16 bytes
// descodificados: é assim que os hashes em produção foram gerados.
export async function hashPass(pass, saltHex) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(saltHex), iterations: 100000, hash: "SHA-256" },
    key,
    256
  );
  return hex(bits);
}

function num(v, d) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : d;
}

function strList(v) {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => typeof x === "string" && x.length > 0 && x.length <= 40).slice(0, 64);
}

function str(v) {
  return typeof v === "string" ? v.slice(0, 40) : "";
}

// Normalização: lvl entre 1 e MAX_LVL, xp e stats >= 0, moedas com teto,
// campos desconhecidos descartados.
export function normalizeProfile(p) {
  p = p && typeof p === "object" && !Array.isArray(p) ? p : {};
  const st = p.stats && typeof p.stats === "object" && !Array.isArray(p.stats) ? p.stats : {};
  return {
    lvl: Math.min(MAX_LVL, Math.max(1, num(p.lvl, 1))),
    xp: num(p.xp, 0),
    coins: Math.min(MAX_COINS, num(p.coins, 0)),
    own: strList(p.own),
    eq: str(p.eq),
    banner: str(p.banner),
    bown: strList(p.bown),
    stats: {
      kills: num(st.kills, 0),
      deaths: num(st.deaths, 0),
      hs: num(st.hs, 0),
      wins: num(st.wins, 0),
      matches: num(st.matches, 0),
    },
  };
}

export function isValidProfile(p) {
  return !!p && typeof p === "object" && !Array.isArray(p);
}

export async function readTop(env) {
  const arr = await env.DB.get(TOP_KEY, "json");
  return Array.isArray(arr) ? arr : [];
}

// Recalcula a linha do jogador no ranking e mantém a ordem por nível desc.
export async function putTop(env, name, profile) {
  const top = await readTop(env);
  const row = {
    name,
    lvl: profile.lvl,
    kills: profile.stats.kills,
    deaths: profile.stats.deaths,
    hs: profile.stats.hs,
    wins: profile.stats.wins,
    matches: profile.stats.matches,
  };
  const i = top.findIndex((r) => r && String(r.name).toLowerCase() === String(name).toLowerCase());
  if (i >= 0) top[i] = row;
  else top.push(row);
  top.sort((a, b) => (b.lvl || 0) - (a.lvl || 0));
  await env.DB.put(TOP_KEY, JSON.stringify(top));
}

// Token -> { token, key, rec }. Sem sessão válida devolve null.
export async function session(request, env) {
  const h = request.headers.get("authorization") || "";
  const m = h.match(/^Bearer\s+([0-9a-f]{64})$/i);
  if (!m) return null;
  const token = m[1].toLowerCase();
  const key = await env.DB.get("t:" + token);
  if (!key || typeof key !== "string" || !key.startsWith("u:")) return null;
  const rec = await env.DB.get(key, "json");
  if (!rec || typeof rec !== "object") return null;
  return { token, key, rec };
}

export async function newToken(env, key) {
  const token = randHex(32);
  await env.DB.put("t:" + token, key, { expirationTtl: TOKEN_TTL });
  return token;
}

export async function readBody(request) {
  try {
    const b = await request.json();
    return b && typeof b === "object" && !Array.isArray(b) ? b : {};
  } catch (e) {
    return {};
  }
}
