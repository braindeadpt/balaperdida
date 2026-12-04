// Integração mínima contra `wrangler dev`: ticket autenticado, sala WebSocket real, join/input/shoot.
const room = Array.from({ length: 4 }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(Math.random() * 26)]).join("");
const base = process.env.BP_SERVER || "http://127.0.0.1:8787";
const wsBase = base.replace(/^http/, "ws");
const token = process.env.BP_TEST_TOKEN || "a".repeat(64);
const seen = [];
let ws;
const timeout = setTimeout(() => {
  console.error("timeout à espera de eventos WebSocket", seen);
  process.exit(1);
}, 8000);

function finish(code, msg) {
  clearTimeout(timeout);
  if (msg) console.error(msg);
  try { ws?.close(); } catch {}
  process.exit(code);
}

async function start() {
  const unauth = await fetch(`${base}/room/${room}/ticket`, { method: "POST" });
  if (unauth.status !== 401) finish(1, `ticket sem sessão devolveu ${unauth.status}`);

  async function issueTicket() {
    const response = await fetch(`${base}/room/${room}/ticket`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    if (!response.ok) finish(1, `ticket autenticado falhou: ${response.status}`);
    const { ticket } = await response.json();
    if (!/^[0-9a-f]{64}$/i.test(ticket || "")) finish(1, "ticket com formato inválido");
    return ticket;
  }

  function probeTicket(ticket) {
    return new Promise((resolve) => {
      const probe = new WebSocket(`${wsBase}/room/${room}/websocket?ticket=${encodeURIComponent(ticket)}`);
      let done = false;
      const end = (ok) => {
        if (done) return;
        done = true;
        resolve(ok);
      };
      const timer = setTimeout(() => { try { probe.close(); } catch {}; end(false); }, 2500);
      probe.onopen = () => { clearTimeout(timer); probe.close(); end(true); };
      probe.onerror = () => { clearTimeout(timer); end(false); };
      probe.onclose = () => { clearTimeout(timer); end(false); };
    });
  }

  const onceTicket = await issueTicket();
  if (!(await probeTicket(onceTicket))) finish(1, "bilhete válido não abriu WebSocket");
  if (await probeTicket(onceTicket)) finish(1, "bilhete descartável foi reutilizado");

  const ticket = await issueTicket();
  ws = new WebSocket(`${wsBase}/room/${room}/websocket?ticket=${encodeURIComponent(ticket)}`);
  ws.onerror = () => finish(1, "erro na ligação WebSocket");
  ws.onopen = () => ws.send(JSON.stringify({ type: "join", name: "NomeForjado" }));
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    seen.push(msg.type);
    if (msg.type === "welcome") {
      if (!msg.player?.id || !msg.snapshot?.players?.length) finish(1, "welcome inválido");
      if (msg.player.name !== "TesteCI") finish(1, `nome não veio da conta autenticada: ${msg.player.name}`);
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
}

start().catch((err) => finish(1, err?.message || String(err)));
