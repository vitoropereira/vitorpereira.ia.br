// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarFakeDb, type FakeDb } from "@/features/financas/fakeDb";

const { getUser, estado } = vi.hoisted(() => ({
  getUser: vi.fn(),
  estado: { db: null as unknown },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  forbidden: vi.fn(() => {
    throw new Error("FORBIDDEN");
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/features/casa/db", () => ({
  casaConfigurado: () => Boolean(process.env.CASA_DATABASE_URL),
  getCasaDb: () => estado.db,
}));

import PrevisoesPage from "./page";

const db = () => estado.db as FakeDb;
const linhaOrc = (
  grupo: string,
  descricao: string,
  previsto: string,
  realizado: string | null,
  categoria_id: string | null,
  certeza = "confirmada",
) => ({
  grupo,
  descricao,
  previsto,
  realizado,
  categoria_id,
  recorrencia_id: null,
  sugerido: previsto,
  certeza,
  editado: false,
});
const comUsuario = (email: string | null) =>
  getUser.mockResolvedValue({
    data: { user: email ? { email } : null },
    error: null,
  });

// Dados sintéticos.
const rotas: Parameters<typeof criarFakeDb>[0] = [
  [
    /from casa_fin\.recorrencia/,
    [
      {
        id: "a",
        tipo: "receita",
        descricao: "Salário teste",
        valor: "5000.00",
        inicio: "2027-01",
        fim: null,
        certeza: "confirmada",
      },
      {
        id: "b",
        tipo: "despesa",
        descricao: "IPVA teste",
        valor: "900.00",
        inicio: "2027-02",
        fim: "2027-04",
        certeza: "provavel",
      },
    ],
  ],
  [/from casa_fin\.parametro/, [{ valor: "600" }]],
  [
    /from casa_fin\.conta c/,
    [
      {
        id: "c",
        apelido: "Conta teste",
        saldo: "1234.50",
        data: "2026-12-20",
        fonte: "manual",
      },
    ],
  ],
  // Orçamento do mês (views da 0007), mês corrente dez/26.
  [
    /v_orcamento_mes/,
    ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"].map(
      (mes) => ({
        mes,
        tem_extrato: mes <= "2026-12",
        tem_fatura: mes <= "2026-11",
      }),
    ),
  ],
  [
    /v_orcamento_linha/,
    [
      ...[
        linhaOrc("entrada", "Salário teste", "5000", "5000", "cat-1"),
        linhaOrc("fixa", "Aluguel teste", "1800", "1800", "cat-3"),
        linhaOrc("variavel", "Mercado teste", "1000", null, "cat-4"),
      ].map((l) => ({ ...l, mes: "2026-12" })),
      ...[
        linhaOrc("entrada", "Salário teste", "5000", null, "cat-1"),
        linhaOrc("entrada", "Bico teste", "2000", null, "cat-2", "incerta"),
        linhaOrc("fixa", "Aluguel teste", "1800", null, "cat-3"),
        linhaOrc("parcela", "Faturas teste", "400", null, null, "provavel"),
        linhaOrc("parcela", "Devolvido teste", "-100", null, null, "provavel"),
        linhaOrc("variavel", "Mercado teste", "1200", null, "cat-4"),
      ].map((l) => ({ ...l, mes: "2027-01" })),
    ],
  ],
];

beforeEach(() => {
  vi.stubEnv(
    "ADMIN_ACCESS",
    "dono@y.com:casa|financas,socio@y.com:financas,root@y.com:*,outro@y.com:casa,x@y.com:redes",
  );
  vi.stubEnv("CASA_OWNER_EMAIL", "dono@y.com");
  vi.stubEnv("CASA_DATABASE_URL", "postgres://fake");
  estado.db = criarFakeDb(rotas);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  getUser.mockReset();
});

describe("/admin/financas/previsoes — resistência (0 queries)", () => {
  it.each([
    [null, "REDIRECT:/admin/login"],
    ["socio@y.com", "REDIRECT:/admin/financas/acordo-4trip"],
    ["root@y.com", "REDIRECT:/admin/financas/acordo-4trip"], // `*` dá o acordo, nunca a casa
    ["outro@y.com", "FORBIDDEN"],
    ["x@y.com", "FORBIDDEN"],
  ])("%s → %s", async (email, erro) => {
    comUsuario(email);
    await expect(pagina()).rejects.toThrow(erro);
    expect(db().chamadas).toHaveLength(0);
  });
});

const pagina = (mes?: string) =>
  PrevisoesPage({ searchParams: Promise.resolve(mes ? { mes } : {}) });

describe("/admin/financas/previsoes — dono", () => {
  it("abre no mês corrente, com a janela de 3 meses antes e o horizonte", async () => {
    comUsuario("dono@y.com");
    const html = renderToStaticMarkup(await pagina());
    expect(html).toContain("Orçamento do mês");
    expect(html).toContain("Orçamento de dezembro de 2026");
    expect(html).not.toContain(">ago/26<");
    expect(html).toContain("set/26");
    expect(html).toContain("dez/26 · atual");
    // uma leitura da view serve à tela e aos alertas
    expect(
      db().chamadas.filter((c) => /v_orcamento_linha/.test(c.text)),
    ).toHaveLength(1);
  });

  it("mês da URL fora da lista (ou injetado) cai no corrente; dentro, vale", async () => {
    comUsuario("dono@y.com");
    const invalido = renderToStaticMarkup(await pagina("2026-01' or 1=1 --"));
    expect(invalido).toContain("Orçamento de dezembro de 2026");
    expect(JSON.stringify(db().chamadas)).not.toContain("1=1");
    const valido = renderToStaticMarkup(await pagina("2027-01"));
    expect(valido).toContain("Orçamento de janeiro de 2027");
  });

  it("alertas são do mês corrente mesmo com a tela em outro mês", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([
      [
        /v_orcamento_linha/,
        [
          {
            ...linhaOrc("variavel", "Mercado teste", "1000", "1500", "cat-4"),
            mes: "2026-12",
          },
          {
            ...linhaOrc("fixa", "Aluguel teste", "1800", null, "cat-3"),
            mes: "2027-01",
          },
        ],
      ],
      ...rotas,
    ]);
    for (const mes of ["2026-12", "2027-01"]) {
      const html = renderToStaticMarkup(await pagina(mes));
      expect(html).toContain("Alertas de agora (2)");
      expect(html).toContain("passou do teto");
      expect(html).toContain("<strong>jan/27</strong> o previsto não fecha");
    }
  });

  it("mostra a tabela com previsto, realizado, '—' sem carga, sobra e avisos", async () => {
    comUsuario("dono@y.com");
    const html = renderToStaticMarkup(await pagina("2027-01"));
    for (const t of [
      "Entradas",
      "Fixas",
      "Cartão",
      "Faturas teste",
      "Devolvido teste",
      "(estimativa)",
      "Variáveis",
      "Guardar",
      "Sobra",
    ])
      expect(html).toContain(t);
    // 7000 − 1800 − (400 − 100) − 1200 − guardar 600 = 3100
    expect(html).toMatch(/R\$\s3\.100,00/);
    expect(html).toContain("(a informar)");
    expect(html).toContain("das entradas ainda são incertos");
    // os números são o próprio campo de edição
    expect(html).toContain('aria-label="Previsto de Mercado teste: ');
    // sem carga, não há realizado para corrigir
    expect(html).not.toContain('aria-label="Realizado de');
    expect(html).toContain('<option value="2027-01"');
  });

  it("mês fechado: diferença e sobra realizada; exceções e guardar recolhidos", async () => {
    comUsuario("dono@y.com");
    const html = renderToStaticMarkup(await pagina("2026-12"));
    // variável sem realizado (sem fatura) → a sobra realizada fica "—"
    expect(html).toContain("—");
    expect(html).toContain(
      "<summary>Exceções (IPVA, viagem, avulso)</summary>",
    );
    expect(html).toContain("<summary>Guardar e saldo em conta</summary>");
    expect(html).toContain('value="600"');
    expect(html).toMatch(/R\$\s1\.234,50 em 20\/12\/2026 \(informado\)/);
    expect(html).toContain("todo mês desde jan/27");
    expect(html).not.toContain("Acordo 4trip</h1>");
    expect(html).not.toContain("Quanto posso gastar");
  });

  it.each([
    // guardar 600 entra na conta; realizado null = mês ainda sem carga
    ["2600", null, /Pelo previsto, sobram R\$\s2\.000,00/],
    ["500", null, /Pelo previsto, faltam R\$\s100,00/],
    ["600", null, /Pelo previsto, o mês fecha no zero/],
    ["2600", "400", /Pelo realizado, faltam R\$\s200,00/],
  ])("aviso no topo: previsto %s, realizado %s", async (prev, real, texto) => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([
      [
        /v_orcamento_linha/,
        [
          {
            ...linhaOrc("entrada", "Salário teste", prev, real, "cat-1"),
            mes: "2026-12",
          },
        ],
      ],
      ...rotas,
    ]);
    const html = renderToStaticMarkup(await pagina("2026-12"));
    expect(html).toMatch(texto);
    expect(html.search(texto)).toBeLessThan(html.indexOf("<table"));
  });

  it("cartão: desconta o devolvido, não edita e leva às compras do mês anterior", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([
      [
        /v_orcamento_linha/,
        [
          linhaOrc("entrada", "Salário teste", "5000", "5000", "cat-1"),
          linhaOrc("parcela", "Faturas teste", "3000", "3000", null),
          linhaOrc("parcela", "Devolvido teste", "-600", "-500", null),
        ].map((l) => ({ ...l, mes: "2026-12" })),
      ],
      ...rotas,
    ]);
    const html = renderToStaticMarkup(await pagina("2026-12"));
    expect(html).toMatch(/R\$\s2\.500,00/); // 3000 − 500
    expect(html).toMatch(/Pelo realizado, sobram R\$\s1\.900,00/); // 5000 − 2500 − guardar 600
    expect(html).toContain('href="/admin/financas?mes=2026-11"');
    expect(html).not.toContain("(estimativa)");
    expect(html).not.toContain('aria-label="Realizado de Faturas teste');
  });

  it("realizado corrigido à mão: mostra o valor da carga e o botão de voltar", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([
      [
        /v_orcamento_linha/,
        [
          {
            ...linhaOrc("entrada", "Salário teste", "5000", "4800", "cat-1"),
            realizado_origem: "5000",
            mes: "2026-12",
          },
        ],
      ],
      ...rotas,
    ]);
    const html = renderToStaticMarkup(await pagina("2026-12"));
    expect(html).toMatch(
      /aria-label="Realizado de Salário teste: R\$\s4\.800,00/,
    );
    expect(html).toMatch(/ajustado à mão · valor do extrato: R\$\s5\.000,00/);
    expect(html).toContain("Voltar ao original");
  });

  it("sem env avisa; erro do banco vira mensagem genérica", async () => {
    comUsuario("dono@y.com");
    vi.stubEnv("CASA_DATABASE_URL", "");
    expect(renderToStaticMarkup(await pagina())).toContain(
      "Banco não configurado",
    );
    vi.stubEnv("CASA_DATABASE_URL", "postgres://fake");
    estado.db = criarFakeDb(rotas, { falharEm: /v_orcamento_linha/ });
    const html = renderToStaticMarkup(await pagina());
    expect(html).toContain("Não foi possível ler o orçamento agora.");
    expect(html).not.toContain("falha simulada");
  });
});
