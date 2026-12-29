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
const item = (
  fatura: string,
  descricao: string,
  valor: string,
  extra: Record<string, unknown> = {},
) => ({
  fatura_id: fatura,
  data: "2000-02-03",
  descricao,
  parcela_atual: null,
  parcela_total: null,
  valor,
  mae: "Categoria Teste",
  sub: null,
  pessoa: null,
  centro_custo: "casa",
  final: "0000",
  pista: null,
  essencialidade: 5,
  ...extra,
});
const rotas: Parameters<typeof criarFakeDb>[0] = [
  [
    /from casa_fin\.v_cartao_mes m/,
    [
      { mes: "2000-01", consumo: "100.00", faturas: "completo" },
      { mes: "2000-02", consumo: "90.00", faturas: "parcial" },
    ],
  ],
  [
    /from casa_fin\.fatura f\s+join casa_fin\.cartao_conta/,
    [
      {
        id: F1,
        cartao_conta_id: "cc-A",
        apelido: "Cartão A",
        papel: "trabalho",
        papel_desde: "1999-01-01",
        mes: "2000-02",
        vencimento: "2000-02-07",
        total_pagar: "50.00",
        consumo: "45.00",
        juros: "1.50",
        multa: "0",
        limite_total: "1000.00",
        limite_usado: "950.00",
        saldo_aberto: "200.00",
      },
      {
        id: F2,
        cartao_conta_id: "cc-B",
        apelido: "Cartão B",
        papel: null,
        papel_desde: "1999-01-01",
        mes: "2000-02",
        vencimento: "2000-02-07",
        total_pagar: "45.00",
        consumo: "45.00",
        juros: "0",
        multa: "0",
        limite_total: null,
        limite_usado: null,
        saldo_aberto: null,
      },
      {
        id: "f-ant",
        cartao_conta_id: "cc-A",
        apelido: "Cartão A",
        papel: "trabalho",
        papel_desde: "1999-01-01",
        mes: "2000-01",
        vencimento: "2000-01-07",
        total_pagar: "100.00",
        consumo: "100.00",
        juros: "0",
        multa: "0",
        limite_total: null,
        limite_usado: null,
        saldo_aberto: "320.00",
      },
    ],
  ],
  [
    /from casa_fin\.v_item i\s+left join casa_fin\.categoria c on c\.id = i\.categoria_id\s+left join casa_fin\.categoria m on m\.id = c\.pai_id\s+left join casa_fin\.pessoa/,
    [
      item(F1, "LOJA DA FATURA A", "45.00", {
        parcela_atual: 2,
        parcela_total: 6,
        essencialidade: 1,
        mae: "🕵️ Não sei",
        pista: "PISTA SINTÉTICA",
      }),
      item(F2, "LOJA DA FATURA B", "45.00", { pessoa: "Pessoa Teste" }),
    ],
  ],
  [
    /group by 1, 2/,
    [{ cartao_conta_id: "cc-A", mae: "Categoria Teste", total: "100.00" }],
  ],
  [
    /from casa_fin\.insight/,
    [
      {
        escopo: "consolidado",
        fatura_id: null,
        tipo: "atencao",
        tom: "alerta",
        titulo: "Atenção sintética",
        valor_rotulo: "R$ 1",
        corpo_md: "corpo com **negrito** <script>x</script>",
      },
      {
        escopo: "consolidado",
        fatura_id: null,
        tipo: "recomendacao",
        tom: null,
        titulo: null,
        valor_rotulo: null,
        corpo_md: "Sugestão sintética",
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
  it("A6: o dono vê o relatório consolidado do último mês, com as abas", async () => {
    comUsuario("Dono@Y.com");
    const html = renderToStaticMarkup(await DadosFinanceirosPage(props()));
    expect(html).toContain("Dados financeiros");
    expect(html).toContain('href="/admin/financas/previsoes"');
    expect(html).not.toContain("acordo-4trip");
    expect(html).toContain("fevereiro de 2000");
    expect(html).toContain("parcial");
    expect(html).toContain("Consolidado da casa");
    // cabeçalho: soma das faturas a pagar, juros e consumo
    expect(html).toContain("R$\u00a095,00");
    expect(html).toContain("R$\u00a01,50");
    expect(html).toContain("R$\u00a090,00");
    expect(html).toContain("Categoria Teste");
    expect(html).toContain("PISTA SINTÉTICA");
    expect(html).toContain("Atenção sintética");
    expect(html).toContain("Sugestão sintética");
    expect(db().chamadas.some((c) => c.params.includes("2000-02-01"))).toBe(
      true,
    );
  });

  it("texto do relatório só ganha negrito: HTML do banco sai escapado", async () => {
    comUsuario("dono@y.com");
    const html = renderToStaticMarkup(await DadosFinanceirosPage(props()));
    expect(html).toContain("<strong>negrito</strong>");
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("mês sem essencialidade calculada diz isso em vez de 100% não classificável", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb([
      [
        /left join casa_fin\.pessoa/,
        [item(F1, "LOJA X", "45.00", { essencialidade: null })],
      ],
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

  it("Por fatura: sem cartão na URL abre a 1ª fatura e seus lançamentos", async () => {
    comUsuario("dono@y.com");
    const html = renderToStaticMarkup(
      await DadosFinanceirosPage(props("fatura", { mes: "2000-02" })),
    );
    expect(html).toContain("LOJA DA FATURA A");
    expect(html).not.toContain("LOJA DA FATURA B");
    expect(html).toContain("2/6");
    expect(html).toContain("95,0%");
    expect(html).toContain("Fora da regra do cartão");
    expect(html).toContain(`aba=fatura&amp;cartao=${F2}`);
  });

  it("Por fatura: cartão da URL é usado só se for uuid de uma fatura do mês", async () => {
    comUsuario("dono@y.com");
    let html = renderToStaticMarkup(
      await DadosFinanceirosPage(props("fatura", { cartao: F2 })),
    );
    expect(html).toContain("LOJA DA FATURA B");
    expect(html).not.toContain("LOJA DA FATURA A");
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
