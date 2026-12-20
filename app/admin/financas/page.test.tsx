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
// O banco do acordo não pode ser tocado por esta página: qualquer import dele
// que chegue a ser chamado derruba o teste.
vi.mock("@/features/financas/db", () => ({
  financasConfigurado: () => {
    throw new Error("tocou o banco do acordo");
  },
  getFinancasDb: () => {
    throw new Error("tocou o banco do acordo");
  },
}));

vi.mock("@/features/casa/db", () => ({
  casaConfigurado: () => Boolean(process.env.CASA_DATABASE_URL),
  getCasaDb: () => estado.db,
}));

import DadosFinanceirosPage from "./page";

const db = () => estado.db as FakeDb;
const F1 = "11111111-1111-1111-1111-111111111111";
const F2 = "22222222-2222-2222-2222-222222222222";

// Dados sintéticos: nenhum valor ou nome real.
const rotas: Parameters<typeof criarFakeDb>[0] = [
  [
    /from casa_fin\.v_cartao_mes m/,
    [
      { mes: "2000-01", consumo: "100.00", faturas: "completo" },
      { mes: "2000-02", consumo: "90.00", faturas: "parcial" },
    ],
  ],
  [
    /where competencia in/,
    [
      {
        mes: "2000-02",
        consumo: "90.00",
        a_pagar: "95.00",
        encargos: "1.50",
        divida_futura: "300.00",
      },
      {
        mes: "2000-01",
        consumo: "100.00",
        a_pagar: "100.00",
        encargos: "2.00",
        divida_futura: "320.00",
      },
    ],
  ],
  [/min\(vencimento\)/, [{ vencimento: "2000-03-07" }]],
  [
    /essencialidade as faixa/,
    [
      { faixa: 5, total: "60.00" },
      { faixa: 1, total: "20.00" },
      { faixa: null, total: "10.00" },
    ],
  ],
  [/'Sem categoria'\) as nome/, [{ nome: "Categoria Teste", total: "70.00" }]],
  [
    /from casa_fin\.fatura f\s+join casa_fin\.cartao_conta/,
    [
      {
        id: F1,
        apelido: "Cartão A",
        papel: "trabalho",
        total_pagar: "50.00",
        consumo: "45.00",
        vencimento: "2000-03-07",
        limite_total: "1000.00",
        limite_usado: "950.00",
        saldo_aberto: "200.00",
        granularidade: "itens",
        anterior: "40.00",
      },
      {
        id: F2,
        apelido: "Cartão B",
        papel: null,
        total_pagar: "45.00",
        consumo: "45.00",
        vencimento: "2000-03-10",
        limite_total: null,
        limite_usado: null,
        saldo_aberto: null,
        granularidade: "itens",
        anterior: null,
      },
    ],
  ],
  [
    /where i\.fatura_id/,
    (p: unknown[]) => [
      {
        data: "2000-02-03",
        descricao: `LOJA DA FATURA ${p[0] === F2 ? "B" : "A"}`,
        parcela_atual: 2,
        parcela_total: 6,
        valor: "45.00",
        categoria: "Categoria Teste",
        pessoa: null,
        essencialidade: 1,
      },
    ],
  ],
];

const comUsuario = (email: string) =>
  getUser.mockResolvedValue({ data: { user: { email } }, error: null });
const props = (
  aba?: string,
  extra: { mes?: string; cartao?: string } = {},
) => ({
  searchParams: Promise.resolve({ aba, ...extra }),
});

beforeEach(() => {
  vi.stubEnv(
    "ADMIN_ACCESS",
    "dono@y.com:casa|financas,socio@y.com:financas,root@y.com:*,outro@y.com:casa,x@y.com:redes",
  );
  vi.stubEnv("CASA_OWNER_EMAIL", "dono@y.com");
  vi.stubEnv("CASA_DATABASE_URL", "postgres://fake");
  estado.db = criarFakeDb(rotas);
});

afterEach(() => {
  vi.unstubAllEnvs();
  getUser.mockReset();
});

describe("/admin/financas — resistência", () => {
  it("A1: sem sessão vai para o login", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(DadosFinanceirosPage(props())).rejects.toThrow(
      "REDIRECT:/admin/login",
    );
    expect(db().chamadas).toHaveLength(0);
  });

  it("A2: o sócio (só financas) é mandado para o acordo", async () => {
    comUsuario("socio@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow(
      "REDIRECT:/admin/financas/acordo-4trip",
    );
    expect(db().chamadas).toHaveLength(0);
  });

  it("A3: * não é dono, vai para o acordo como o sócio", async () => {
    comUsuario("root@y.com");
    vi.stubEnv("CASA_OWNER_EMAIL", "root@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow(
      "REDIRECT:/admin/financas/acordo-4trip",
    );
    expect(db().chamadas).toHaveLength(0);
  });

  it("A4: listado com casa mas diferente do dono dá 403", async () => {
    comUsuario("outro@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow("FORBIDDEN");
    expect(db().chamadas).toHaveLength(0);
  });

  it("A5: CASA_OWNER_EMAIL vazia barra até o dono (cai no acordo)", async () => {
    comUsuario("dono@y.com");
    vi.stubEnv("CASA_OWNER_EMAIL", "");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow(
      "REDIRECT:/admin/financas/acordo-4trip",
    );
    comUsuario("outro@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow("FORBIDDEN");
    expect(db().chamadas).toHaveLength(0);
  });

  it("sem nenhuma das duas seções dá 403", async () => {
    comUsuario("x@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow("FORBIDDEN");
    expect(db().chamadas).toHaveLength(0);
  });

  it("link antigo ?aba= do acordo segue para a rota nova, para os dois perfis", async () => {
    for (const email of ["socio@y.com", "dono@y.com"]) {
      comUsuario(email);
      await expect(DadosFinanceirosPage(props("parcelas"))).rejects.toThrow(
        "REDIRECT:/admin/financas/acordo-4trip?aba=parcelas",
      );
    }
    expect(db().chamadas).toHaveLength(0);
  });

  it("aba desconhecida não vira parâmetro do redirect", async () => {
    comUsuario("socio@y.com");
    await expect(DadosFinanceirosPage(props("x&y=1"))).rejects.toThrow(
      /^REDIRECT:\/admin\/financas\/acordo-4trip$/,
    );
    expect(db().chamadas).toHaveLength(0);
  });
});

describe("/admin/financas — conteúdo", () => {
  it("A6: o dono vê o Consolidado do último mês, com as abas", async () => {
    comUsuario("Dono@Y.com");
    const html = renderToStaticMarkup(await DadosFinanceirosPage(props()));
    expect(html).toContain("Dados financeiros");
    expect(html).toContain('href="/admin/financas/acordo-4trip"');
    expect(html).toContain("fevereiro de 2000");
    expect(html).toContain("parcial");
    expect(html).toContain("R$\u00a090,00");
    expect(html).toContain("↓ R$\u00a010,00 (−10%) contra jan/00");
    expect(html).toContain("vence 07/03");
    expect(html).toContain("cortável (faixas 1 e 2) R$\u00a020,00");
    expect(html).toContain("Categoria Teste");
    expect(db().chamadas.some((c) => c.params.includes("2000-02-01"))).toBe(
      true,
    );
  });

  it("mês sem essencialidade calculada diz isso em vez de 100% não classificável", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([
      [/essencialidade as faixa/, [{ faixa: null, total: "90.00" }]],
      ...rotas!,
    ]);
    const html = renderToStaticMarkup(await DadosFinanceirosPage(props()));
    expect(html).toContain("ainda não foi calculada");
    expect(html).not.toContain("cortável");
  });

  it("?aba=acordo do design vai para a rota do acordo", async () => {
    comUsuario("dono@y.com");
    await expect(DadosFinanceirosPage(props("acordo"))).rejects.toThrow(
      /^REDIRECT:\/admin\/financas\/acordo-4trip$/,
    );
  });

  it("A9: mês malicioso não chega à query; vira o último mês carregado", async () => {
    comUsuario("dono@y.com");
    await DadosFinanceirosPage(props(undefined, { mes: "2000-01' or 1=1 --" }));
    const params = db().chamadas.flatMap((c) => c.params);
    expect(params.some((p) => String(p).includes("or 1=1"))).toBe(false);
    expect(params).toContain("2000-02-01");
  });

  it("Por fatura: escolhe a 1ª fatura com itens e lista os lançamentos", async () => {
    comUsuario("dono@y.com");
    const html = renderToStaticMarkup(
      await DadosFinanceirosPage(props("fatura", { mes: "2000-02" })),
    );
    expect(html).toContain("LOJA DA FATURA A");
    expect(html).toContain("2/6");
    expect(html).toContain("Sem dono");
    expect(html).toContain("95%");
    expect(html).toContain("regra do cartão: trabalho");
    expect(html).toContain(`aba=fatura&amp;cartao=${F2}`);
  });

  it("Por fatura: cartão da URL é usado só se for uuid de uma fatura do mês", async () => {
    comUsuario("dono@y.com");
    let html = renderToStaticMarkup(
      await DadosFinanceirosPage(props("fatura", { cartao: F2 })),
    );
    expect(html).toContain("LOJA DA FATURA B");
    html = renderToStaticMarkup(
      await DadosFinanceirosPage(props("fatura", { cartao: "x' or 1=1" })),
    );
    expect(html).toContain("LOJA DA FATURA A");
    expect(
      db()
        .chamadas.flatMap((c) => c.params)
        .some((p) => String(p).includes("or 1=1")),
    ).toBe(false);
  });

  it("sem CASA_DATABASE_URL mostra o aviso e não faz query", async () => {
    comUsuario("dono@y.com");
    vi.stubEnv("CASA_DATABASE_URL", "");
    const html = renderToStaticMarkup(await DadosFinanceirosPage(props()));
    expect(html).toContain("CASA_DATABASE_URL");
    expect(db().chamadas).toHaveLength(0);
  });

  it("erro do banco vira mensagem genérica, sem o texto do erro", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb(rotas, { falharEm: /v_cartao_mes m/ });
    const html = renderToStaticMarkup(await DadosFinanceirosPage(props()));
    expect(html).toContain("Não foi possível ler os dados financeiros agora.");
    expect(html).not.toContain("falha simulada");
  });
});
