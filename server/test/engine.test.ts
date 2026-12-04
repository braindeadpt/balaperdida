import { describe, expect, it } from "vitest";
import { RoomEngine, blocked, rayHit } from "../src/engine";

function twoPlayers() {
  const engine = new RoomEngine();
  const a = engine.addPlayer("a", "Ana", 1000);
  const b = engine.addPlayer("b", "Bruno", 1000);
  if ("error" in a || "error" in b) throw new Error("spawn falhou");
  return { engine, a, b };
}

describe("mapa autoritativo", () => {
  it("rejeita posições dentro de paredes e linhas através de paredes", () => {
    expect(blocked(25, 25)).toBe(true);
    expect(blocked(150, 600)).toBe(false);
    expect(rayHit(1000, 625, 1300, 625)).toBe(true);
    expect(rayHit(1200, 700, 1300, 700)).toBe(false);
  });
});

describe("RoomEngine", () => {
  it("cria jogadores em equipas alternadas e spawn válido", () => {
    const { engine, a, b } = twoPlayers();
    expect(a.team).toBe("ct");
    expect(b.team).toBe("tr");
    expect(blocked(a.x, a.y)).toBe(false);
    expect(blocked(b.x, b.y)).toBe(false);
  });

  it("movimento respeita velocidade máxima mesmo com mensagens espaçadas", () => {
    const { engine, a } = twoPlayers();
    engine.input(a.id, 0, -1, 0, 1000);
    engine.input(a.id, 0, -1, 0, 3000);
    const p = engine.players.get(a.id)!;
    expect(p.x - a.x).toBeLessThanOrEqual(20.001);
    expect(p.x - a.x).toBeGreaterThan(10);
  });

  it("colisão impede atravessar a parede exterior", () => {
    const { engine, a } = twoPlayers();
    const p = engine.players.get(a.id)!;
    p.x = 70; p.y = 700; p.a = Math.PI;
    engine.input(a.id, 0, -1, Math.PI, 1000);
    engine.input(a.id, 0, -1, Math.PI, 1100);
    expect(p.x).toBeGreaterThanOrEqual(50 + 14);
  });

  it("tiro acerta no inimigo com linha de vista e consome munição", () => {
    const { engine, a, b } = twoPlayers();
    const pa = engine.players.get(a.id)!;
    const pb = engine.players.get(b.id)!;
    pa.x = 1200; pa.y = 700; pb.x = 1300; pb.y = 700;
    const events = engine.shoot(a.id, 0, 1000);
    expect(events.map((e) => e.type)).toContain("hit");
    expect(pa.ammo).toBe(29);
    expect(pb.hp).toBe(70);
  });

  it("tiro não atravessa parede", () => {
    const { engine, a, b } = twoPlayers();
    const pa = engine.players.get(a.id)!;
    const pb = engine.players.get(b.id)!;
    pa.x = 1000; pa.y = 625; pb.x = 1300; pb.y = 625;
    const events = engine.shoot(a.id, 0, 1000);
    expect(events.some((e) => e.type === "hit")).toBe(false);
    expect(pb.hp).toBe(100);
  });

  it("cooldown impede segunda bala instantânea", () => {
    const { engine, a, b } = twoPlayers();
    const pa = engine.players.get(a.id)!;
    const pb = engine.players.get(b.id)!;
    pa.x = 1200; pa.y = 700; pb.x = 1300; pb.y = 700;
    engine.shoot(a.id, 0, 1000);
    engine.shoot(a.id, 0, 1050);
    expect(pa.ammo).toBe(29);
    expect(pb.hp).toBe(70);
  });

  it("quatro tiros matam e atribuem ronda à equipa", () => {
    const { engine, a, b } = twoPlayers();
    const pa = engine.players.get(a.id)!;
    const pb = engine.players.get(b.id)!;
    pa.x = 1200; pa.y = 700; pb.x = 1300; pb.y = 700;
    for (const t of [1000, 1110, 1220, 1330]) engine.shoot(a.id, 0, t);
    expect(pb.alive).toBe(false);
    expect(pa.kills).toBe(1);
    expect(engine.score.ct).toBe(1);
    expect(engine.phase).toBe("end");
  });

  it("recarregar repõe 30 balas só depois de 2 segundos", () => {
    const { engine, a } = twoPlayers();
    const p = engine.players.get(a.id)!;
    p.ammo = 3;
    expect(engine.reload(a.id, 1000)).toBe(true);
    engine.tick(2500);
    expect(p.ammo).toBe(3);
    engine.tick(3001);
    expect(p.ammo).toBe(30);
    expect(p.reload).toBe(false);
  });
});

describe("bomba autoritativa", () => {
  function bombPlayers() {
    const { engine, a, b } = twoPlayers();
    const ct = engine.players.get(a.id)!;
    const tr = engine.players.get(b.id)!;
    return { engine, a, b, ct, tr };
  }

  it("atribui a bomba a um TR e valida o tempo de plantio", () => {
    const { engine, b, tr } = bombPlayers();
    expect(tr.bombCarrier).toBe(true);
    tr.x = 1200; tr.y = 250;
    expect(engine.useStart(b.id, "plant", 1000)).toBe(true);
    expect(engine.useEnd(b.id, "plant", 3999)).toEqual([]);
    engine.useStart(b.id, "plant", 1000);
    const events = engine.useEnd(b.id, "plant", 4000);
    expect(events.map((e) => e.type)).toContain("plant");
    expect(engine.bomb.state).toBe("planted");
    expect(engine.bomb.fuseEndsAt).toBe(44000);
  });

  it("cancela plantio se o jogador se afastar da âncora", () => {
    const { engine, b, tr } = bombPlayers();
    tr.x = 1200; tr.y = 250;
    engine.useStart(b.id, "plant", 1000);
    tr.x += 20;
    expect(engine.useEnd(b.id, "plant", 4000)).toEqual([]);
    expect(engine.bomb.state).toBe("carried");
  });

  it("desarme válido demora 5 segundos e dá a ronda aos CT", () => {
    const { engine, a, b, ct, tr } = bombPlayers();
    tr.x = 1200; tr.y = 250;
    engine.useStart(b.id, "plant", 1000);
    engine.useEnd(b.id, "plant", 4000);
    ct.x = engine.bomb.x + 10; ct.y = engine.bomb.y;
    expect(engine.useStart(a.id, "defuse", 5000)).toBe(true);
    expect(engine.useEnd(a.id, "defuse", 9999)).toEqual([]);
    engine.useStart(a.id, "defuse", 5000);
    const events = engine.useEnd(a.id, "defuse", 10000);
    expect(events.map((e) => e.type)).toEqual(["defuse", "round"]);
    expect(engine.score.ct).toBe(1);
  });

  it("bomba plantada explode ao fim de 40 segundos e dá ronda aos TR", () => {
    const { engine, b, tr } = bombPlayers();
    tr.x = 1200; tr.y = 250;
    engine.useStart(b.id, "plant", 1000);
    engine.useEnd(b.id, "plant", 4000);
    const events = engine.tick(44000);
    expect(events.map((e) => e.type)).toContain("explode");
    expect(events.map((e) => e.type)).toContain("round");
    expect(engine.score.tr).toBe(1);
    expect(engine.phase).toBe("end");
  });

  it("bomba cai quando o portador morre e outro TR pode apanhá-la", () => {
    const { engine, a, b, ct, tr } = bombPlayers();
    const c = engine.addPlayer("c", "Carlos", 1000);
    const d = engine.addPlayer("d", "Dario", 1000);
    if ("error" in c || "error" in d) throw new Error("spawn falhou");
    const tr2 = engine.players.get(d.id)!;
    ct.x = tr.x + 100; ct.y = tr.y;
    for (const t of [1000, 1110, 1220, 1330]) engine.shoot(a.id, Math.PI, t);
    expect(tr.alive).toBe(false);
    expect(engine.bomb.state).toBe("dropped");
    tr2.x = engine.bomb.x; tr2.y = engine.bomb.y;
    const events = engine.tick(1400);
    expect(events.map((e) => e.type)).toContain("pickup");
    expect(engine.bomb.carrierId).toBe(d.id);
  });

  it("tempo da ronda sem bomba plantada dá vitória aos CT", () => {
    const { engine } = bombPlayers();
    engine.roundDeadlineAt = 2000;
    const events = engine.tick(2000);
    expect(events.some((e) => e.type === "round" && e.winner === "ct" && e.reason === "timeout")).toBe(true);
  });
});
