import { GameRoom } from "./game-room";

export { GameRoom };

function cors(headers: HeadersInit = {}) {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    ...headers,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors() });
    if (url.pathname === "/health") return Response.json({ ok: true }, { headers: cors() });

    const match = url.pathname.match(/^\/room\/([A-Z0-9]{4})\/websocket$/i);
    if (!match) return Response.json({ err: "not found" }, { status: 404, headers: cors() });
    if (request.headers.get("Upgrade") !== "websocket") {
      return Response.json({ err: "WebSocket obrigatório" }, { status: 426, headers: cors() });
    }
    const room = env.GAME_ROOM.getByName(match[1].toUpperCase());
    return room.fetch(request);
  },
} satisfies ExportedHandler<Env>;
