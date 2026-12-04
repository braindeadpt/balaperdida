// Integração mínima contra `wrangler dev`: sala WebSocket real, join/input/shoot.
const room = Array.from({ length: 4 }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(Math.random() * 26)]).join("");
const base = process.env.BP_SERVER || "http://127.0.0.1:8787";
const wsBase = base.replace(/^http/, "ws");
const ws = new WebSocket(`${wsBase}/room/${room}/websocket`);
const seen = [];
const timeout = setTimeout(() => {
  console.error("timeout à espera de eventos WebSocket", seen);
  process.exit(1);
}, 8000);

function finish(code, msg) {
  clearTimeout(timeout);
  if (msg) console.error(msg);
  try { ws.close(); } catch {}
  process.exit(code);
}

ws.onerror = () => finish(1, "erro na ligação WebSocket");
ws.onopen = () => ws.send(JSON.stringify({ type: "join", name: "CI" }));
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  seen.push(msg.type);
  if (msg.type === "welcome") {
    if (!msg.player?.id || !msg.snapshot?.players?.length) finish(1, "welcome inválido");
    ws.send(JSON.stringify({ type: "input", mx: 0, my: -1, a: 0 }));
    return;
  }
  if (msg.type === "snapshot") {
    ws.send(JSON.stringify({ type: "shoot", a: 0 }));
    return;
  }
  if (msg.type === "events" && msg.events?.some((e) => e.type === "shot")) {
    console.log(JSON.stringify({ ok: true, room, seen }));
    finish(0);
  }
};
