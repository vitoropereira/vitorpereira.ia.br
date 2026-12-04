import pg from "pg";

// Conexão do /admin/financas com o papel `financas_app` (SELECT/INSERT/UPDATE
// em notas e parcelas, só INSERT/SELECT na trilha, sem DELETE). Este módulo só
// pode ser importado no servidor; o env-scope.test.ts confere que nenhum
// arquivo "use client" o alcança.

export type Query = <T>(
  text: string,
  params?: unknown[],
) => Promise<{ rows: T[] }>;

export type Db = {
  query: Query;
  // Registro + evento têm de entrar juntos ou nenhum dos dois entra.
  transaction<T>(fn: (q: Query) => Promise<T>): Promise<T>;
};

export const financasConfigurado = (
  env: Record<string, string | undefined> = process.env,
) => Boolean(env.FINANCAS_DATABASE_URL);

export function criarFinancasDb(env: Record<string, string | undefined>): Db {
  const url = env.FINANCAS_DATABASE_URL;
  if (!url) {
    throw new Error(
      "Defina FINANCAS_DATABASE_URL (papel financas_app) para usar o controle financeiro.",
    );
  }
  // Mesma regra dos outros papéis: com o PEM da CA do Supabase o certificado é
  // verificado; sem ele, a conexão é cifrada mas não verificada.
  const ca = env.FINANCAS_DATABASE_CA;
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
    // Erro em conexão ociosa (restart do Supabase) sem listener derruba o processo.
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

let singleton: Db | null = null;

export function getFinancasDb(): Db {
  singleton ??= criarFinancasDb(process.env);
  return singleton;
}
