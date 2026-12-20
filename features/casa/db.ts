import pg from "pg";

// Conexão do /admin/financas (Dados financeiros) com o papel `casa_app`, que na
// fase 1 só lê o schema casa_fin. Só servidor: o env-scope.test.ts confere que
// nenhum arquivo "use client" alcança este módulo ou a env.

export type Query = <T>(
  text: string,
  params?: unknown[],
) => Promise<{ rows: T[] }>;

export type CasaDb = { query: Query };

export const casaConfigurado = (
  env: Record<string, string | undefined> = process.env,
) => Boolean(env.CASA_DATABASE_URL);

export function criarCasaDb(env: Record<string, string | undefined>): CasaDb {
  const url = env.CASA_DATABASE_URL;
  if (!url) throw new Error("Defina CASA_DATABASE_URL (papel casa_app).");
  // Mesma regra dos outros papéis: com o PEM da CA o certificado é verificado.
  const ca = env.CASA_DATABASE_CA;
  let pool: pg.Pool | null = null;
  return {
    async query<T>(text: string, params?: unknown[]) {
      if (!pool) {
        pool = new pg.Pool({
          connectionString: url,
          ssl: ca
            ? { ca, rejectUnauthorized: true }
            : { rejectUnauthorized: false },
          max: 2,
        });
        // Erro em conexão ociosa sem listener derruba o processo.
        pool.on("error", () => {});
      }
      const r = await pool.query(text, params);
      return { rows: r.rows as T[] };
    },
  };
}

let singleton: CasaDb | null = null;

export function getCasaDb(): CasaDb {
  singleton ??= criarCasaDb(process.env);
  return singleton;
}
