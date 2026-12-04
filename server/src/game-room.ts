import { DurableObject } from "cloudflare:workers";
import { RoomEngine } from "./engine";

type Attachment = { playerId?: string };

function json(data: unknown) {
  return JSON.stringify(data);
}

export class GameRoom extends DurableObject<Env> {
  private engine = new RoomEngine();
  private lastSnapshotAt = 0;
  private rates = new Map<WebSocket, { start: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get("engine");
      this.engine = RoomEngine.restore(saved);
    });
  }

  async fetch(_request: Request): Promise<Response> {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(message) as Record<string, unknown>;
    } catch {
      ws.send(json({ type: "error", error: "JSON inválido" }));
      return;
    }
    const now = Date.now();
    const attachment = (ws.deserializeAttachment() || {}) as Attachment;

    // Proteção básica de custos/abuso: inputs legítimos ficam muito abaixo de 40 msg/s.
    const rate = this.rates.get(ws) || { start: now, count: 0 };
    if (now - rate.start >= 1000) { rate.start = now; rate.count = 0; }
    rate.count++;
    this.rates.set(ws, rate);
    if (rate.count > 40) {
      ws.send(json({ type: "error", error: "Demasiadas mensagens" }));
      return;
    }

    if (data.type === "join") {
      const playerId = crypto.randomUUID();
      const player = this.engine.addPlayer(playerId, String(data.name || ""), now);
      if ("error" in player) {
        ws.send(json({ type: "error", error: player.error }));
        return;
      }
      ws.serializeAttachment({ playerId } satisfies Attachment);
      ws.send(json({ type: "welcome", player, snapshot: this.engine.snapshot(now) }));
      this.broadcast({ type: "join", player });
      await this.persist();
      return;
    }

    if (!attachment.playerId) {
      ws.send(json({ type: "error", error: "Entra primeiro na sala" }));
      return;
    }

    let changed = false;
    if (data.type === "input") {
      changed = this.engine.input(attachment.playerId, data.mx, data.my, data.a, now);
    } else if (data.type === "reload") {
      changed = this.engine.reload(attachment.playerId, now);
    } else if (data.type === "shoot") {
      const events = this.engine.shoot(attachment.playerId, data.a, now);
      changed = events.length > 0;
      if (events.length) {
        this.broadcast({ type: "events", events });
        if (events.some((e) => e.type === "round")) await this.ctx.storage.setAlarm(this.engine.roundEndsAt);
        await this.persist();
      }
    } else if (data.type === "ping") {
      ws.send(json({ type: "pong", t: now }));
    }

    const tickEvents = this.engine.tick(now);
    if (tickEvents.length) {
      this.broadcast({ type: "events", events: tickEvents });
      if (tickEvents.some((e) => e.type === "round")) await this.ctx.storage.setAlarm(this.engine.roundEndsAt);
      await this.persist();
    }
    if (changed && now - this.lastSnapshotAt >= 100) {
      this.lastSnapshotAt = now;
      this.broadcast({ type: "snapshot", snapshot: this.engine.snapshot(now) });
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
    const attachment = (ws.deserializeAttachment() || {}) as Attachment;
    if (attachment.playerId) {
      this.rates.delete(ws);
      this.engine.removePlayer(attachment.playerId);
      this.broadcast({ type: "leave", id: attachment.playerId });
      await this.persist();
    }
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) ws.close(code, reason);
    else ws.close();
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const events = this.engine.tick(now);
    if (events.length) this.broadcast({ type: "events", events });
    this.broadcast({ type: "snapshot", snapshot: this.engine.snapshot(now) });
    await this.persist();
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    const attachment = (ws.deserializeAttachment() || {}) as Attachment;
    if (attachment.playerId) {
      this.rates.delete(ws);
      this.engine.removePlayer(attachment.playerId);
      this.broadcast({ type: "leave", id: attachment.playerId });
      await this.persist();
    }
  }

  private broadcast(data: unknown) {
    const msg = json(data);
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(msg); } catch { /* ligação já morta */ }
    }
  }

  private async persist() {
    await this.ctx.storage.put("engine", this.engine.serialize());
  }
}
