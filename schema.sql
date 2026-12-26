CREATE TABLE IF NOT EXISTS enviados (
  id TEXT PRIMARY KEY,
  titulo TEXT NOT NULL,
  url TEXT NOT NULL,
  enviado_en INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_enviados_fecha ON enviados (enviado_en);
CREATE TABLE IF NOT EXISTS estado (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
