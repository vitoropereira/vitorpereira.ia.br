import type { Db, Query } from "./db";

// Fake só para teste: grava cada chamada e devolve linhas roteadas pelo texto
// do SQL. Quem testa confere o que foi pedido, sem Postgres.

export type Chamada = { text: string; params: unknown[] };

export type FakeDb = Db & { chamadas: Chamada[]; transacoes: number };

export function criarFakeDb(
  rotas: [RegExp, unknown[] | ((p: unknown[]) => unknown[])][] = [],
  opcoes: { falharEm?: RegExp } = {},
): FakeDb {
  const chamadas: Chamada[] = [];
  const query: Query = async <T>(text: string, params: unknown[] = []) => {
    chamadas.push({ text, params });
    if (opcoes.falharEm?.test(text)) throw new Error("falha simulada");
    const rota = rotas.find(([re]) => re.test(text));
    const rows = rota
      ? typeof rota[1] === "function"
        ? rota[1](params)
        : rota[1]
      : [];
    return { rows: rows as T[] };
  };
  const fake: FakeDb = {
    chamadas,
    transacoes: 0,
    query,
    async transaction(fn) {
      fake.transacoes += 1;
      return fn(query);
    },
  };
  return fake;
}
