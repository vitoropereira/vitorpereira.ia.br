import pg from "pg";

// Conexão do /admin/financas (Dados financeiros e Previsões) com o papel
// `casa_app`: lê o schema casa_fin e, desde a 0006, grava só previsão, guardar
// por mês, saldo manual e trilha. Só servidor: o env-scope.test.ts confere que
// nenhum arquivo "use client" alcança este módulo ou a env.

export type Query = <T>(
  text: string,
  params?: unknown[],
) => Promise<{ rows: T[] }>;

export type CasaDb = {
  query: Query;
  // Registro + evento entram juntos ou nenhum dos dois entra.
  transaction<T>(fn: (q: Query) => Promise<T>): Promise<T>;
};

export const casaConfigurado = (
  env: Record<string, string | undefined> = process.env,
) => Boolean(env.CASA_DATABASE_URL);

export function criarCasaDb(env: Record<string, string | undefined>): CasaDb {
  const url = env.CASA_DATABASE_URL;
  if (!url) throw new Error("Defina CASA_DATABASE_URL (papel casa_app).");
  // Mesma regra dos outros papéis: com o PEM da CA o certificado é verificado.
  const ca = env.CASA_DATABASE_CA;
  let pool: pg.Pool | null = null;
  const obterPool = () => {
    if (pool) return pool;
    pool = new pg.Pool({
      connectionString: url,
      ssl: ca
        ? { ca, rejectUnauthorized: true }
        : { rejectUnauthorized: false },
      max: 2,
    });
    // Erro em conexão ociosa sem listener derruba o processo.
    pool.on("error", () => {});
    return pool;
  };
  return {
    async query<T>(text: string, params?: unknown[]) {
      const r = await obterPool().query(text, params);
      return { rows: r.rows as T[] };
    },
    async transaction<T>(fn: (q: Query) => Promise<T>) {
      const client = await obterPool().connect();
      let quebrada = false;
      try {
        await client.query("begin");
        const resultado = await fn(
          async <R>(text: string, params?: unknown[]) => {
            const r = await client.query(text, params);
            return { rows: r.rows as R[] };
          },
        );
        await client.query("commit");
        return resultado;
      } catch (e) {
        // Rollback que falha deixa a conexão suspeita: descarta em vez de devolver ao pool.
        await client.query("rollback").catch(() => {
          quebrada = true;
        });
        throw e;
      } finally {
        client.release(quebrada);
      }
    },
  };
}

let singleton: CasaDb | null = null;

export function getCasaDb(): CasaDb {
  singleton ??= criarCasaDb(process.env);
  return singleton;
}
