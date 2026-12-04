import { json, notFound, preflight, readTop } from "./_lib.js";

// GET /api/top -> {top:[{name, lvl, kills, deaths, hs, wins, matches}]}
export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight();
  if (request.method !== "GET") return notFound();
  return json({ top: await readTop(env) });
}
