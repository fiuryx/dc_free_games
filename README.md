# dc_free_games

Bot de Discord que avisa de **juegos, DLC y botín gratis** en Steam, Epic Games, GOG, Prime Gaming y otras tiendas. Funciona en Cloudflare Workers, sin servidor.

## Qué hace

- Cada hora consulta Epic Games y GamerPower.
- Publica cada juego nuevo en el canal con su descripción, plataforma, fecha límite, imagen, logo de la tienda, fuente y botón para reclamarlo.
- Descarta betas y playtests.
- Une el mismo juego si aparece en varias fuentes.
- No repite un juego hasta pasados `RESEND_DAYS` días.
- `/freegames` muestra cuántos juegos hay registrados y los 5 últimos (solo lo ve quien lo pide).

## Configuración

Las opciones están en `vars`, dentro de `wrangler.jsonc`:

| Variable | Uso |
| --- | --- |
| `DISCORD_CHANNEL_ID` | Canal donde se publican los avisos |
| `PUBLIC_URL` | Dirección pública del Worker |
| `RESEND_DAYS` | Días antes de volver a avisar de un juego |
| `MAX_ALERTS_PER_RUN` | Máximo de avisos por revisión |
| `GAMERPOWER_TYPES` | Tipos de GamerPower separados por comas (`Game,DLC`); vacío = todos |

`DISCORD_TOKEN` es un **secreto**: se guarda en Cloudflare (Worker → Settings → Variables and Secrets), nunca en el repo. Con el token puesto, el bot registra `/freegames` por sí solo en la siguiente revisión.

## Desarrollo

```sh
npm install
npm test
npx wrangler deploy
```

Para una instalación desde cero, crea la base de datos con `npx wrangler d1 create dc-free-games`, pon su id en `wrangler.jsonc` y ejecuta `npx wrangler d1 execute dc-free-games --remote --file schema.sql`.
