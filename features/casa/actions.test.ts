// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarFakeDb, type FakeDb } from "@/features/financas/fakeDb";

const { getUser, revalidatePath, estado } = vi.hoisted(() => ({
  getUser: vi.fn(),
  revalidatePath: vi.fn(),
  estado: { db: null as unknown },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("./db", () => ({ getCasaDb: () => estado.db }));

import {
  confirmarValores,
  corrigirRealizado,
  lancarPrevisao,
  removerPrevisao,
  salvarExcecao,
  salvarGuardar,
  salvarSaldo,
  salvarTetos,
  voltarRealizado,
} from "./actions";

const ID = "3f1c2b4e-1111-4222-8333-444455556666";
const CAT = "9a8b7c6d-1111-4222-8333-444455556666";
const db = () => estado.db as FakeDb;
const comUsuario = (email: string | null) =>
  getUser.mockResolvedValue({
    data: { user: email ? { email } : null },
    error: null,
  });
const form = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
};
const previsao = {
  tipo: "receita",
  descricao: "Freela teste",
  valor: "800",
  inicio: "2027-02",
  repete: "uma",
};
const linhaReal = {
  competencia: "2026-12",
  grupo: "entrada",
  categoria_id: CAT,
};
const linha = {
  id: ID,
  tipo: "receita",
  descricao: "Freela teste",
  valor: "800.00",
  inicio: "2027-02",
  fim: "2027-02",
  certeza: "provavel",
};

beforeEach(() => {
  vi.stubEnv(
    "ADMIN_ACCESS",
    "dono@y.com:casa|financas,socio@y.com:financas,root@y.com:*,outro@y.com:casa",
  );
  vi.stubEnv("CASA_OWNER_EMAIL", "dono@y.com");
  estado.db = criarFakeDb([
    [/insert into casa_fin\.recorrencia/, [linha]],
    [/select .* from casa_fin\.recorrencia where id/s, [linha]],
    [/update casa_fin\.recorrencia set ativa = false/, [{ id: ID }]],
    [/update casa_fin\.parametro/, [{ antes: "0", depois: "600" }]],
    [/insert into casa_fin\.conta_saldo/, [{ data: "2026-12-20" }]],
    [
      /insert into casa_fin\.orcamento/,
      [{ id: ID, antes: null, depois: "700.00" }],
    ],
    [
      /insert into casa_fin\.recorrencia \(tipo, descricao, valor, inicio, fim, certeza, categoria_id\)/,
      [{ id: ID, descricao: "categoria teste" }],
    ],
  ]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  getUser.mockReset();
  revalidatePath.mockReset();
});

const acoes = [
  ["lancarPrevisao", () => lancarPrevisao(null, form(previsao))],
  ["removerPrevisao", () => removerPrevisao(null, form({ id: ID }))],
  ["salvarGuardar", () => salvarGuardar(null, form({ valor: "600" }))],
  [
    "salvarSaldo",
    () => salvarSaldo(null, form({ conta_id: ID, saldo: "100" })),
  ],
  [
    "salvarTetos",
    () =>
      salvarTetos(
        null,
        form({ competencia: "2027-01", [`teto_${CAT}`]: "700" }),
      ),
  ],
  [
    "confirmarValores",
    () =>
      confirmarValores(
        null,
        form({
          competencia: "2027-01",
          ate: "mes",
          [`valor_receita_${CAT}`]: "9000",
        }),
      ),
  ],
  ["salvarExcecao", () => salvarExcecao(null, form({ id: ID, valor: "9" }))],
  [
    "corrigirRealizado",
    () => corrigirRealizado(null, form({ ...linhaReal, valor: "9" })),
  ],
  ["voltarRealizado", () => voltarRealizado(null, form(linhaReal))],
] as const;

describe("Previsões — resistência: quem não é o dono não gera query", () => {
  it.each([
    [null, 401],
    ["socio@y.com", 403],
    ["root@y.com", 403],
    ["outro@y.com", 403], // listado em casa, mas não é o CASA_OWNER_EMAIL
  ])("%s → %i nas 9 actions, 0 queries", async (email, status) => {
    comUsuario(email);
    for (const [, acao] of acoes) {
      const r = await acao();
      expect(r).toMatchObject({ ok: false, status });
    }
    expect(db().chamadas).toHaveLength(0);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("CASA_OWNER_EMAIL vazio nega até o dono", async () => {
    vi.stubEnv("CASA_OWNER_EMAIL", "");
    comUsuario("dono@y.com");
    expect(await lancarPrevisao(null, form(previsao))).toMatchObject({
      status: 403,
    });
    expect(db().chamadas).toHaveLength(0);
  });

  it("entrada inválida volta 400 sem query", async () => {
    comUsuario("dono@y.com");
    expect(
      await lancarPrevisao(null, form({ ...previsao, valor: "-1" })),
    ).toMatchObject({ status: 400 });
    expect(await removerPrevisao(null, form({ id: "1 or 1=1" }))).toMatchObject(
      { status: 400 },
    );
    expect(db().chamadas).toHaveLength(0);
  });
});

describe("Previsões — o dono grava, com trilha na mesma transação", () => {
  it("lançar: insert só com as colunas do form; ator da sessão, não do form", async () => {
    comUsuario("Dono@Y.com");
    const r = await lancarPrevisao(
      null,
      form({
        ...previsao,
        ativa: "false",
        contrato_id: ID,
        ator_email: "forjado@x.com",
      }),
    );
    expect(r).toEqual({ ok: true });
    expect(db().transacoes).toBe(1);
    const [ins, ev] = db().chamadas;
    expect(ins.text).toMatch(
      /\(tipo, descricao, valor, inicio, fim, certeza\)/,
    );
    expect(ins.params).toEqual([
      "receita",
      "Freela teste",
      800,
      "2027-02-01",
      "2027-02-01",
      "provavel",
    ]);
    expect(ev.text).toMatch(/insert into casa_fin\.evento/);
    expect(ev.params[4]).toBe("dono@y.com");
    expect(JSON.stringify(db().chamadas)).not.toContain("forjado");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/financas/previsoes");
  });

  it("remover desativa (nunca delete) e registra o antes", async () => {
    comUsuario("dono@y.com");
    expect(await removerPrevisao(null, form({ id: ID }))).toEqual({ ok: true });
    const textos = db()
      .chamadas.map((c) => c.text)
      .join("\n");
    expect(textos).not.toMatch(/delete/i);
    expect(textos).toMatch(/set ativa = false/);
  });

  it("remover o que não existe (ou já removido) = 404 e sem trilha", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([]);
    expect(await removerPrevisao(null, form({ id: ID }))).toMatchObject({
      status: 404,
    });
    expect(db().chamadas.some((c) => /evento/.test(c.text))).toBe(false);
  });

  it("guardar: update só da chave guardar_por_mes; saldo: fonte manual fixa", async () => {
    comUsuario("dono@y.com");
    expect(await salvarGuardar(null, form({ valor: "600" }))).toEqual({
      ok: true,
    });
    expect(db().chamadas[0].text).toMatch(/where chave = 'guardar_por_mes'/);
    expect(
      await salvarSaldo(
        null,
        form({ conta_id: ID, saldo: "-1.000,50", fonte: "extrato" }),
      ),
    ).toEqual({ ok: true });
    const ins = db().chamadas.find((c) => /conta_saldo/.test(c.text))!;
    expect(ins.text).toContain("'manual'");
    expect(ins.params).toEqual([ID, -1000.5]);
  });

  it("RLS barrando (42501) vira 403 sem o texto do erro; outro erro, 500 genérico", async () => {
    comUsuario("dono@y.com");
    const comCodigo = (code?: string) => {
      const f = criarFakeDb([]);
      f.transaction = async () => {
        throw Object.assign(new Error("detalhe sensível do pg"), { code });
      };
      return f;
    };
    estado.db = comCodigo("42501");
    const a = await salvarSaldo(null, form({ conta_id: ID, saldo: "1" }));
    estado.db = comCodigo();
    const b = await salvarSaldo(null, form({ conta_id: ID, saldo: "1" }));
    expect(a).toMatchObject({ status: 403 });
    expect(b).toMatchObject({ status: 500 });
    expect(JSON.stringify([a, b])).not.toContain("sensível");
  });
});

describe("Orçamento do mês — tetos e valores confirmados", () => {
  it("tetos: um upsert por campo preenchido, só competência, categoria e teto; um evento cada", async () => {
    comUsuario("dono@y.com");
    const r = await salvarTetos(
      null,
      form({
        competencia: "2027-01",
        [`teto_${CAT}`]: "1.200,50",
        [`teto_${ID}`]: "",
        faixa_essencialidade: "3",
        ator_email: "forjado@x.com",
      }),
    );
    expect(r).toEqual({ ok: true });
    expect(db().transacoes).toBe(1);
    const ins = db().chamadas.filter((c) => /casa_fin\.orcamento/.test(c.text));
    expect(ins).toHaveLength(1);
    expect(ins[0].text).toMatch(
      /insert into casa_fin\.orcamento \(competencia, categoria_id, teto\)/,
    );
    expect(ins[0].text).toMatch(/do update set teto = excluded\.teto/);
    expect(ins[0].params).toEqual(["2027-01-01", CAT, 1200.5]);
    const ev = db().chamadas.filter((c) => /casa_fin\.evento/.test(c.text));
    expect(ev).toHaveLength(1);
    expect(ev[0].params[0]).toBe("orcamento");
    expect(ev[0].params[4]).toBe("dono@y.com");
    expect(JSON.stringify(db().chamadas)).not.toContain("forjado");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/financas/previsoes");
  });

  it("tetos: nada preenchido, categoria que não é uuid ou valor negativo = 400 sem query", async () => {
    comUsuario("dono@y.com");
    const casos: Record<string, string>[] = [
      { competencia: "2027-01", [`teto_${CAT}`]: " " },
      { competencia: "2027-01", "teto_1 or 1=1": "10" },
      { competencia: "2027-01", [`teto_${CAT}`]: "-5" },
      { competencia: "2027-13", [`teto_${CAT}`]: "5" },
    ];
    for (const f of casos)
      expect(await salvarTetos(null, form(f))).toMatchObject({ status: 400 });
    expect(db().chamadas).toHaveLength(0);
  });

  it("valores: recorrência com categoria, confirmada, só no mês ou daqui em diante", async () => {
    comUsuario("dono@y.com");
    expect(
      await confirmarValores(
        null,
        form({
          competencia: "2027-01",
          ate: "mes",
          [`valor_receita_${CAT}`]: "9.000",
          [`valor_despesa_${ID}`]: "3.400",
          certeza: "provavel",
          contrato_id: ID,
        }),
      ),
    ).toEqual({ ok: true });
    const ins = db().chamadas.filter((c) =>
      /into casa_fin\.recorrencia/.test(c.text),
    );
    expect(ins.map((c) => c.params)).toEqual([
      ["receita", 9000, "2027-01-01", "2027-01-01", CAT],
      ["despesa", 3400, "2027-01-01", "2027-01-01", ID],
    ]);
    expect(ins[0].text).toContain("'confirmada'");
    expect(ins[0].text).not.toMatch(/contrato_id/);
    expect(
      db().chamadas.filter((c) => /casa_fin\.evento/.test(c.text)),
    ).toHaveLength(2);

    estado.db = criarFakeDb([
      [/into casa_fin\.recorrencia/, [{ id: ID, descricao: "x" }]],
    ]);
    await confirmarValores(
      null,
      form({
        competencia: "2027-01",
        ate: "diante",
        [`valor_despesa_${CAT}`]: "10",
      }),
    );
    expect(
      db().chamadas.find((c) =>
        /insert into casa_fin\.recorrencia/.test(c.text),
      )?.params,
    ).toEqual(["despesa", 10, "2027-01-01", null, CAT]);
  });

  it("valores: categoria inexistente = 404 e nada gravado de trilha; tipo forjado = 400", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([]);
    expect(
      await confirmarValores(
        null,
        form({
          competencia: "2027-01",
          ate: "mes",
          [`valor_receita_${CAT}`]: "10",
        }),
      ),
    ).toMatchObject({ status: 404 });
    expect(db().chamadas.some((c) => /evento/.test(c.text))).toBe(false);
    expect(
      await confirmarValores(
        null,
        form({
          competencia: "2027-01",
          ate: "mes",
          [`valor_ativa_${CAT}`]: "10",
        }),
      ),
    ).toMatchObject({ status: 400 });
  });
});

describe("Edição na tabela", () => {
  it("valor já confirmado no mesmo mês e validade: edita, não cria outro", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([
      [
        /set valor = \$2, certeza/,
        [{ id: ID, descricao: "x", antes: "3000.00" }],
      ],
    ]);
    expect(
      await confirmarValores(
        null,
        form({
          competencia: "2027-01",
          ate: "mes",
          [`valor_despesa_${CAT}`]: "3.400",
        }),
      ),
    ).toEqual({ ok: true });
    const textos = db().chamadas.map((c) => c.text);
    expect(
      textos.some((t) => /insert into casa_fin\.recorrencia/.test(t)),
    ).toBe(false);
    // "só neste mês" não desativa nada
    expect(textos.some((t) => /set ativa = false/.test(t))).toBe(false);
    const ev = db().chamadas.at(-1)!;
    expect(ev.params[3]).toBe("editar");
    expect(ev.params[5]).toBe('{"valor":"3000.00"}');
  });

  it("em diante: desativa o 'só neste mês' do mesmo mês, com trilha", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([
      [/set ativa = false/, [{ id: CAT, valor: "50.00" }]],
      [/insert into casa_fin\.recorrencia/, [{ id: ID, descricao: "x" }]],
    ]);
    await confirmarValores(
      null,
      form({
        competencia: "2027-01",
        ate: "diante",
        [`valor_despesa_${CAT}`]: "60",
      }),
    );
    const ev = db().chamadas.filter((c) => /casa_fin\.evento/.test(c.text));
    expect(ev.map((c) => c.params[3])).toEqual(["remover", "criar"]);
  });

  it("realizado: grava só na tabela de correção e guarda o valor da carga na trilha", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([
      [
        /insert into casa_fin\.realizado_ajuste/,
        [{ id: ID, antes: "9558.06", origem: "9558.06" }],
      ],
    ]);
    expect(
      await corrigirRealizado(
        null,
        form({ ...linhaReal, valor: "9.000,00", ator_email: "forjado@x.com" }),
      ),
    ).toEqual({ ok: true });
    const [ins, ev] = db().chamadas;
    expect(ins.params).toEqual(["2026-12-01", "entrada", CAT, 9000]);
    expect(ins.text).not.toMatch(/update casa_fin\.(lancamento|fatura)/);
    expect(ev.params[0]).toBe("realizado_ajuste");
    expect(ev.params[5]).toContain('"origem":"9558.06"');
    expect(JSON.stringify(db().chamadas)).not.toContain("forjado");
  });

  it("realizado: mês sem carga = 404 sem trilha; grupo, categoria ou valor inválido = 400", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([]);
    const f = { ...linhaReal, valor: "1" };
    expect(await corrigirRealizado(null, form(f))).toMatchObject({
      status: 404,
    });
    expect(db().chamadas.some((c) => /evento/.test(c.text))).toBe(false);
    for (const ruim of [
      { grupo: "parcela" },
      { categoria_id: "1 or 1=1" },
      { valor: "-1" },
      { valor: "" },
    ])
      expect(
        await corrigirRealizado(null, form({ ...f, ...ruim })),
      ).toMatchObject({ status: 400 });
  });
});
