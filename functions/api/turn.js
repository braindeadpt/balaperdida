import { notFound } from "./_lib.js";

// GET /api/turn: não implementado. Devolve o mesmo 404 JSON do servidor antigo,
// para o cliente recuar para STUN (ele ignora respostas que não sejam JSON).
export async function onRequest() {
  return notFound();
}
