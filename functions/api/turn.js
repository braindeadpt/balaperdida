import { json, notFound } from "./_lib.js";

// GET /api/turn -> {urls, username, credential}
// Gera credenciais TURN de curta duração na Cloudflare Realtime TURN.
// Segredos vivem em variáveis de ambiente do projeto Pages:
//   TURN_KEY_ID        (TURN Token ID, não é secreto)
//   TURN_KEY_API_TOKEN (segredo da TURN key)
// TURN_API_URL existe só para apontar a API para um servidor de teste local.
const DEFAULT_API = "https://rtc.live.cloudflare.com/v1/turn/keys";
const TTL = 3600; // 1 hora: suficiente para uma sessão de jogo

export async function onRequest({ request, env }) {
  if (request.method !== "GET") return notFound();

  const id = env.TURN_KEY_ID;
  const secret = env.TURN_KEY_API_TOKEN;
  if (!id || !secret) return json({ err: "turn não configurado" }, 503);

  const base = env.TURN_API_URL || DEFAULT_API;
  let r;
  try {
    r = await fetch(`${base}/${encodeURIComponent(id)}/credentials/generate`, {
      method: "POST",
      headers: { authorization: "Bearer " + secret, "content-type": "application/json" },
      body: JSON.stringify({ ttl: TTL }),
    });
  } catch (e) {
    return json({ err: "turn indisponível" }, 502);
  }
  if (!r.ok) return json({ err: "turn indisponível" }, 502);

  let j;
  try {
    j = await r.json();
  } catch (e) {
    return json({ err: "turn indisponível" }, 502);
  }

  // A Cloudflare devolve {"iceServers":{urls,username,credential}}; alguns
  // exemplos devolvem um array. O cliente aceita um único objeto achatado.
  const raw = j && j.iceServers !== undefined ? j.iceServers : j;
  const ice = Array.isArray(raw) ? raw.find((s) => s && s.username && s.credential) : raw;
  if (!ice || !ice.urls || !ice.username || !ice.credential) return json({ err: "turn indisponível" }, 502);

  return json({ urls: ice.urls, username: ice.username, credential: ice.credential, ttl: TTL });
}
