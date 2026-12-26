const EPIC_URL =
  "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=es-ES&country=ES&allowCountries=ES";
const GAMERPOWER_URL = "https://www.gamerpower.com/api/giveaways";

async function pedirJson(url) {
  const r = await fetch(url, {
    headers: { "User-Agent": "dc-free-games/2.0 (+https://github.com/fiuryx/dc_free_games)" },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`${new URL(url).hostname} respondió ${r.status}`);
  return r.json();
}

function slugEpic(item) {
  const candidatos = [
    item.offerMappings?.[0]?.pageSlug,
    item.catalogNs?.mappings?.[0]?.pageSlug,
    item.productSlug,
  ];
  // Epic devuelve a veces null o "[]" como slug.
  return candidatos.find((s) => s && s !== "[]")?.replace(/\/home$/, "");
}

export function leerEpic(data, ahora = Date.now()) {
  const juegos = [];
  for (const item of data?.data?.Catalog?.searchStore?.elements ?? []) {
    const ofertas = (item.promotions?.promotionalOffers ?? []).flatMap((p) => p.promotionalOffers ?? []);
    // Porcentaje 0 = precio final 0; otros valores son descuentos normales.
    const gratis = ofertas.find(
      (o) =>
        o.discountSetting?.discountPercentage === 0 &&
        Date.parse(o.startDate) <= ahora &&
        ahora < Date.parse(o.endDate),
    );
    if (!gratis) continue;
    const slug = slugEpic(item);
    const imagenes = item.keyImages ?? [];
    juegos.push({
      id: item.id,
      titulo: item.title,
      url: slug
        ? `https://store.epicgames.com/es-ES/p/${slug}`
        : "https://store.epicgames.com/es-ES/free-games",
      tienda: "Epic Games",
      descripcion: item.description,
      plataforma: "PC, Epic Games Store",
      fuente: "Epic Games",
      fin: Date.parse(gratis.endDate),
      imagen: (imagenes.find((i) => i.type === "OfferImageWide") ?? imagenes[0])?.url,
    });
  }
  return juegos;
}

// Un playtest puede venir etiquetado como "Game", así que también se mira el título.
const esBeta = (g) => /beta|early access/i.test(g.type) || /\b(beta|play[\s-]?test)\b/i.test(g.title);

export function leerGamerPower(data, tipos = "") {
  const permitidos = tipos.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  // Sin sorteos activos la API devuelve un objeto en lugar de una lista.
  return (Array.isArray(data) ? data : [])
    .filter((g) => !esBeta(g))
    .filter((g) => !permitidos.length || permitidos.includes(String(g.type).toLowerCase()))
    .map((g) => ({
      id: `gp_${g.id}`,
      titulo: g.title,
      tipo: g.type,
      url: g.open_giveaway_url,
      imagen: g.image,
      descripcion: g.description,
      plataforma: g.platforms,
      fuente: "GamerPower",
      tienda: tiendaDe(`${g.platforms ?? ""} ${g.title}`),
      // Formato "2026-12-31 23:59:00", o "N/A" si no caduca.
      fin: Date.parse(String(g.end_date).replace(" ", "T") + "Z") || undefined,
    }));
}

function tiendaDe(texto) {
  if (/epic games/i.test(texto)) return "Epic Games";
  if (/steam/i.test(texto)) return "Steam";
  if (/\bgog\b/i.test(texto)) return "GOG";
  if (/prime gaming|amazon/i.test(texto)) return "Prime Gaming";
  return undefined;
}

// GamerPower titula "Juego (Epic Games) Giveaway" lo que Epic llama "Juego".
export const claveTitulo = (titulo) =>
  titulo.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\bgiveaway\b/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim() ||
  titulo.toLowerCase();

export function sinDuplicados(juegos) {
  const vistos = new Set();
  return juegos.filter((j) => {
    const clave = claveTitulo(j.titulo);
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
}

export const buscarEpic = async () => leerEpic(await pedirJson(EPIC_URL));

export async function buscarGamerPower(tipos = "") {
  // La API admite un solo tipo; con varios se descarga todo y se filtra aquí.
  const filtro = /^\w+$/.test(tipos) ? `?type=${tipos.toLowerCase()}` : "";
  return leerGamerPower(await pedirJson(GAMERPOWER_URL + filtro), tipos);
}
