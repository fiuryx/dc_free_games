import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker, { mensaje, revisar } from "../src/index.js";
import { leerEpic, leerGamerPower, sinDuplicados } from "../src/fuentes.js";

const AHORA = Date.parse("2026-12-26T20:00:00Z");
const oferta = (pct, a = "2026-12-26T16:00:00Z", b = "2026-12-27T16:00:00Z") => ({
  promotionalOffers: [{ promotionalOffers: [{ startDate: a, endDate: b, discountSetting: { discountPercentage: pct } }] }],
});
const epic = (...elements) => ({ data: { Catalog: { searchStore: { elements } } } });
const item = (id, promotions, extra) => ({ id, title: id, productSlug: id, promotions, keyImages: [], ...extra });

function base() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return { prepare, batch: (l) => Promise.all(l.map((s) => s.all())) };
}

test("Epic: solo ofertas gratis y activas, con enlace válido", () => {
  const r = leerEpic(
    epic(
      item("gratis", oferta(0)),
      item("rebaja", oferta(50)),
      item("caducada", oferta(0, "2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z")),
      item("nada", null),
      item("raro", oferta(0), { productSlug: "[]", offerMappings: [{ pageSlug: "bueno" }] }),
      item("sinslug", oferta(0), { productSlug: null }),
    ),
    AHORA,
  );
  assert.deepEqual(r.map((j) => j.url), [
    "https://store.epicgames.com/es-ES/p/gratis",
    "https://store.epicgames.com/es-ES/p/bueno",
    "https://store.epicgames.com/es-ES/free-games",
  ]);
});

test("GamerPower: filtro por tipo y respuesta vacía", () => {
  const d = [{ id: 1, title: "A", type: "Game" }, { id: 2, title: "B", type: "DLC" }];
  assert.equal(leerGamerPower(d).length, 2);
  assert.deepEqual(leerGamerPower(d, "Game").map((j) => j.id), ["gp_1"]);
  assert.deepEqual(leerGamerPower({ status: 0 }), []);
});

test("ciclo completo: configura, publica, no repite, reenvía y responde al comando", async (t) => {
  const par = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const hex = (b) => Buffer.from(b).toString("hex");
  const publica = hex(await crypto.subtle.exportKey("raw", par.publicKey));
  const env = {
    DB: base(), DISCORD_TOKEN: "prueba", DISCORD_CHANNEL_ID: "1", PUBLIC_URL: "https://w.test",
    RESEND_DAYS: "30", MAX_ALERTS_PER_RUN: "2", GAMERPOWER_TYPES: "",
  };
  const pedir = async (cuerpo, firmaMala) => {
    const texto = JSON.stringify(cuerpo);
    const firma = hex(await crypto.subtle.sign("Ed25519", par.privateKey, new TextEncoder().encode("5" + texto)));
    return worker.fetch(
      new Request("https://w.test/interactions", {
        method: "POST", body: texto,
        headers: { "X-Signature-Ed25519": firmaMala ? "0".repeat(128) : firma, "X-Signature-Timestamp": "5" },
      }),
      env,
    );
  };
  const publicados = [];
  let configuraciones = 0;
  let limitado = false;
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, o = {}) => {
    if (url.includes("epicgames")) return new Response("fallo", { status: 503 });
    if (url.includes("gamerpower"))
      return Response.json([1, 2, 3].map((id) => ({ id, title: `J${id}`, open_giveaway_url: `https://g/${id}` })));
    if (url.endsWith("/messages")) {
      if (!limitado) { limitado = true; return new Response("", { status: 429, headers: { "Retry-After": "0.01" } }); }
      publicados.push(JSON.parse(o.body).embeds[0].title);
      return Response.json({});
    }
    if (o.method === "PATCH") {
      configuraciones++;
      assert.equal((await pedir({ type: 1 })).status, 200);
      assert.equal((await pedir({ type: 1 }, true)).status, 401);
    }
    return Response.json({ id: "9", verify_key: publica });
  };

  const r = await revisar(env, AHORA);
  assert.equal(r.errores.length, 1); // Epic caído no bloquea GamerPower
  assert.deepEqual(publicados, ["J1", "J2"]);
  await revisar(env, AHORA + 3600000);
  assert.deepEqual(publicados, ["J1", "J2", "J3"]);
  await revisar(env, AHORA + 7200000);
  assert.equal(publicados.length, 3);
  await revisar(env, AHORA + 31 * 86400000);
  assert.equal(publicados.length, 5);
  assert.equal(configuraciones, 1);
  const c = await (await pedir({ type: 2, data: { name: "freegames" } })).json();
  assert.match(c.data.content, /registrados: 3\n• \[J/);
});

test("sin token no publica y lo deja anotado", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url) => {
    assert.ok(!url.includes("discord"));
    return Response.json([]);
  };
  const r = await revisar({ DB: base() }, AHORA);
  assert.deepEqual(r.errores, ["Falta el secreto DISCORD_TOKEN"]);
});

test("une el mismo juego de Epic y GamerPower, y el aviso lleva tienda, fecha y botón", () => {
  const [e] = leerEpic(epic(item("Demonic Mahjong", oferta(0))), AHORA);
  const gp = leerGamerPower([
    { id: 7, title: "Demonic Mahjong (Epic Games) Giveaway", platforms: "PC, Epic Games Store" },
    { id: 8, title: "Otro (Steam) Giveaway", platforms: "PC, Steam", open_giveaway_url: "https://g/8", end_date: "2026-12-31 23:59:00" },
  ]);
  const r = sinDuplicados([e, ...gp]);
  assert.deepEqual(r.map((j) => j.id), ["Demonic Mahjong", "gp_8"]);
  const m = mensaje(r[1]);
  assert.equal(m.embeds[0].description, "🎮 Juego gratis en **Steam**");
  assert.equal(mensaje({ ...r[1], descripcion: "Un juego" }).embeds[0].description, "Un juego");
  assert.equal(m.embeds[0].fields[0].value, "PC, Steam");
  assert.ok(m.embeds[0].thumbnail.url);
  assert.equal(m.embeds[0].footer.text, "Fuente: GamerPower");
  assert.match(m.embeds[0].fields[1].value, /<t:1798761540:f>/);
  assert.equal(m.components[0].components[0].url, "https://g/8");
  assert.match(m.components[0].components[0].label, /juego/);
  assert.match(mensaje({ ...r[1], tipo: "DLC" }).components[0].components[0].label, /contenido/);
});

test("un aviso rechazado por Discord no bloquea los demás, y a GamerPower solo se le piden juegos", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const publicados = [];
  globalThis.fetch = async (url, o = {}) => {
    if (url.includes("epicgames")) return Response.json({});
    if (url.includes("gamerpower")) {
      assert.ok(url.endsWith("/giveaways?type=game"));
      return Response.json([1, 2, 3].map((id) => ({ id, title: `J${id}`, type: "Game", open_giveaway_url: `https://g/${id}` })));
    }
    if (url.endsWith("/messages")) {
      const { title } = JSON.parse(o.body).embeds[0];
      if (title === "J1") return new Response("mal", { status: 400 });
      publicados.push(title);
    }
    return Response.json({ id: "9", verify_key: "00" });
  };
  const r = await revisar({
    DB: base(), DISCORD_TOKEN: "x", DISCORD_CHANNEL_ID: "1", PUBLIC_URL: "https://w.test",
    RESEND_DAYS: "30", MAX_ALERTS_PER_RUN: "10", GAMERPOWER_TYPES: "Game",
  }, AHORA);
  assert.deepEqual(publicados, ["J2", "J3"]);
  assert.equal(r.errores.length, 1);
});

test("GamerPower: descarta betas y playtests, conserva juegos, DLC y botín", () => {
  const d = [
    ["Eldritch Escape Playtest Steam Key Giveaway", "Game"],
    ["Algo Closed Beta Key Giveaway", "Game"],
    ["Otro Key Giveaway", "Early Access"],
    ["Alphabeta Quest (Steam) Giveaway", "Game"],
    ["Pack de skins Giveaway", "DLC"],
    ["Botín Giveaway", "Loot"],
  ].map(([title, type], id) => ({ id, title, type }));
  assert.deepEqual(leerGamerPower(d).map((j) => j.id), ["gp_3", "gp_4", "gp_5"]);
});
