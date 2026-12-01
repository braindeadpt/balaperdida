import { notFound } from "./_lib.js";

// Apanha-tudo: qualquer /api/* desconhecido, ou método errado, responde
// 404 {"err":"not found"} como o servidor antigo — nunca cai no HTML do SPA.
export async function onRequest() {
  return notFound();
}
