import { buscarEpic, buscarGamerPower, claveTitulo, sinDuplicados } from "./fuentes.js";
import { discord, firmaValida } from "./discord.js";

const DIA = 86400000;

const WEB_TIENDA = {
  "Epic Games": "store.epicgames.com",
  Steam: "store.steampowered.com",
  GOG: "www.gog.com",
  "Prime Gaming": "gaming.amazon.com",
};

export function mensaje(j) {
  const web = WEB_TIENDA[j.tienda];
  const descripcion = j.descripcion?.trim();
  return {
    embeds: [
      {
        title: j.titulo.slice(0, 256),
        url: j.url,
        // Epic repite a veces el título como descripción.
        description:
          descripcion && descripcion !== j.titulo
            ? descripcion.slice(0, 1000)
            : `🎮 Juego gratis${j.tienda ? ` en **${j.tienda}**` : ""}`,
        fields: [
          ...(j.plataforma ? [{ name: "🛒 Plataforma", value: j.plataforma.slice(0, 1024) }] : []),
          {
            name: "📅 Disponibilidad",
            value: j.fin ? `Hasta el <t:${Math.floor(j.fin / 1000)}:f>` : "Sin fecha límite indicada",
          },
        ],
        footer: { text: `Fuente: ${j.fuente}` },
        color: 0x2ecc71,
        ...(web && { thumbnail: { url: `https://www.google.com/s2/favicons?domain=${web}&sz=128` } }),
        ...(j.imagen && { image: { url: j.imagen } }),
      },
    ],
    components: [{ type: 1, components: [{ type: 2, style: 5, label: /^game$/i.test(j.tipo ?? "game") ? "🎮 Reclamar juego" : "🎁 Reclamar contenido", url: j.url }] }],
  };
}

const leerEstado = async (env, clave) =>
  (await env.DB.prepare("SELECT valor FROM estado WHERE clave = ?").bind(clave).first())?.valor;

const guardarEstado = (env, clave, valor) =>
  env.DB.prepare("INSERT OR REPLACE INTO estado (clave, valor) VALUES (?, ?)").bind(clave, valor).run();

async function huella(texto) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Registra /freegames y apunta Discord a este Worker. Solo se repite si cambia el token o la URL.
async function configurar(env) {
  const actual = await huella(`${env.DISCORD_TOKEN.trim()}|${env.PUBLIC_URL}`);
  if ((await leerEstado(env, "configurado")) === actual) return;
  const app = await discord(env, "GET", "/applications/@me");
  // Debe guardarse antes del PATCH: Discord comprueba la firma en ese momento.
  await guardarEstado(env, "clave_publica", app.verify_key);
  await discord(env, "PUT", `/applications/${app.id}/commands`, [
    { name: "freegames", type: 1, description: "Ver los últimos juegos gratis detectados" },
  ]);
  await discord(env, "PATCH", "/applications/@me", {
    interactions_endpoint_url: `${env.PUBLIC_URL}/interactions`,
  });
  await guardarEstado(env, "configurado", actual);
}

export async function revisar(env, ahora = Date.now()) {
  const res = { fecha: new Date(ahora).toISOString(), epic: 0, gamerpower: 0, enviados: 0, errores: [] };
  try {
    const [epic, gp] = await Promise.allSettled([
      buscarEpic(),
      buscarGamerPower(env.GAMERPOWER_TYPES),
    ]);
    for (const f of [epic, gp]) if (f.status === "rejected") res.errores.push(String(f.reason?.message ?? f.reason));
    const listaEpic = epic.value ?? [];
    const listaGp = gp.value ?? [];
    res.epic = listaEpic.length;
    res.gamerpower = listaGp.length;

    if (!env.DISCORD_TOKEN) {
      res.errores.push("Falta el secreto DISCORD_TOKEN");
      return res;
    }
    try {
      await configurar(env);
    } catch (e) {
      // Un fallo del comando no debe impedir publicar los avisos.
      res.errores.push(e.message);
    }

    const limite = ahora - Number(env.RESEND_DAYS) * DIA;
    const { results } = await env.DB.prepare("SELECT id, titulo FROM enviados WHERE enviado_en > ?").bind(limite).all();
    const recientes = new Set(results.flatMap((r) => [r.id, claveTitulo(r.titulo)]));
    const nuevos = sinDuplicados([...listaEpic, ...listaGp])
      .filter((j) => !recientes.has(j.id) && !recientes.has(claveTitulo(j.titulo)));

    let rechazados = 0;
    for (const j of nuevos) {
      if (res.enviados >= Number(env.MAX_ALERTS_PER_RUN) || rechazados >= 10) break;
      try {
        await discord(env, "POST", `/channels/${env.DISCORD_CHANNEL_ID}/messages`, mensaje(j));
      } catch (e) {
        // 400 = Discord rechaza ese aviso concreto: se salta para no bloquear los demás.
        if (e.status !== 400) throw e;
        rechazados++;
        res.errores.push(`${j.titulo}: ${e.message}`);
        continue;
      }
      await env.DB.prepare("INSERT OR REPLACE INTO enviados (id, titulo, url, enviado_en) VALUES (?, ?, ?, ?)")
        .bind(j.id, j.titulo, j.url, ahora)
        .run();
      res.enviados++;
    }
  } catch (e) {
    res.errores.push(e.message);
  } finally {
    console.log(JSON.stringify(res));
    await guardarEstado(env, "ultima_revision", JSON.stringify(res));
  }
  return res;
}

async function interaccion(request, env) {
  const cuerpo = await request.text();
  const valida = await firmaValida(
    await leerEstado(env, "clave_publica"),
    request.headers.get("X-Signature-Ed25519"),
    request.headers.get("X-Signature-Timestamp"),
    cuerpo,
  );
  if (!valida) return new Response("Firma no válida", { status: 401 });

  const datos = JSON.parse(cuerpo);
  if (datos.type === 1) return Response.json({ type: 1 });
  if (datos.type === 2 && datos.data?.name === "freegames") {
    const [total, ultimos] = await env.DB.batch([
      env.DB.prepare("SELECT COUNT(*) AS n FROM enviados"),
      env.DB.prepare("SELECT titulo, url FROM enviados ORDER BY enviado_en DESC, rowid DESC LIMIT 5"),
    ]);
    const lista = ultimos.results.map((j) => `• [${j.titulo.replace(/[[\]]/g, "")}](<${j.url}>)`).join("\n");
    return Response.json({
      type: 4,
      data: {
        flags: 64, // Solo lo ve quien lo pide: no llena el canal.
        content: `🎮 Juegos registrados: ${total.results[0].n}${lista ? `\n${lista}` : ""}`,
        allowed_mentions: { parse: [] },
      },
    });
  }
  return new Response("Interacción no admitida", { status: 400 });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === "POST" && pathname === "/interactions") return interaccion(request, env);
    return new Response("dc_free_games en marcha\n", { status: pathname === "/" ? 200 : 404 });
  },
  async scheduled(evento, env) {
    await revisar(env);
  },
};
