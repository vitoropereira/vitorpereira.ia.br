// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarFakeDb } from "@/features/financas/fakeDb";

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
vi.mock("@/features/financas/db", () => ({
  financasConfigurado: () => Boolean(process.env.FINANCAS_DATABASE_URL),
  getFinancasDb: () => estado.db,
}));

import FinancasPage from "./page";

const comUsuario = (email: string) =>
  getUser.mockResolvedValue({ data: { user: { email } }, error: null });

const props = (aba?: string) => ({ searchParams: Promise.resolve({ aba }) });

beforeEach(() => {
  vi.stubEnv(
    "ADMIN_ACCESS",
    "x@y.com:redes,socio@y.com:financas,dono@y.com:casa|financas",
  );
  vi.stubEnv("CASA_OWNER_EMAIL", "dono@y.com");
  vi.stubEnv("FINANCAS_DATABASE_URL", "postgres://fake");
  estado.db = criarFakeDb();
});

afterEach(() => {
  vi.unstubAllEnvs();
  getUser.mockReset();
});

describe("/admin/financas/acordo-4trip — resistência", () => {
  it("sem sessão redireciona para o login e não faz query", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(FinancasPage(props())).rejects.toThrow(
      "REDIRECT:/admin/login",
    );
    expect((estado.db as { chamadas: unknown[] }).chamadas).toHaveLength(0);
  });

  it("sem a seção financas dá 403 e não faz query", async () => {
    comUsuario("x@y.com");
    await expect(FinancasPage(props())).rejects.toThrow("FORBIDDEN");
    expect((estado.db as { chamadas: unknown[] }).chamadas).toHaveLength(0);
  });
});

describe("/admin/financas/acordo-4trip — conteúdo", () => {
  const rotas: Parameters<typeof criarFakeDb>[0] = [
    [
      /from public\.vitor_fin_notas/,
      [
        {
          id: "n1",
          numero: "42",
          data_emissao: "2026-12-01",
          valor: "1000.00",
          aliquota: "0.0700",
          imposto_pago_em: null,
          cancelada_em: null,
          observacao: null,
        },
      ],
    ],
    [
      /from public\.vitor_fin_parcelas/,
      [
        {
          id: "p1",
          numero: 1,
          valor: "500.00",
          vencimento: "2020-01-10",
          observacao: null,
        },
      ],
    ],
    [
      /from public\.vitor_fin_pagamentos/,
      [
        {
          id: "g1",
          pago_em: "2020-01-05",
          valor: "300.00",
          origem: "imposto_nf",
          nota_id: "n1",
          nota_numero: "77",
          observacao: null,
          cancelado_em: null,
        },
      ],
    ],
    [
      /from public\.vitor_fin_eventos/,
      [
        {
          id: "e1",
          entidade: "nota",
          acao: "criar",
          ator_email: "socio@y.com",
          created_at: "2026-12-04T15:00:00Z",
        },
      ],
    ],
  ];

  it("A7: o sócio vê o acordo sem nenhuma menção aos dados da casa", async () => {
    comUsuario("socio@y.com");
    estado.db = criarFakeDb(rotas);
    const html = renderToStaticMarkup(await FinancasPage(props()));
    expect(html).toContain("Acordo 4trip");
    expect(html).not.toContain("Dados financeiros");
    expect(html).not.toMatch(/href="\/admin\/financas"/);
  });

  it("o dono vê o acordo em página própria, sem as abas da casa", async () => {
    comUsuario("dono@y.com");
    estado.db = criarFakeDb(rotas);
    const html = renderToStaticMarkup(await FinancasPage(props()));
    expect(html).not.toContain("Dados financeiros");
    expect(html).toContain('href="/admin"');
    expect(html).toContain('href="/admin/financas/acordo-4trip?aba=parcelas"');
  });

  it("aba notas: cards, tabela com rolagem e trilha", async () => {
    comUsuario("socio@y.com");
    estado.db = criarFakeDb(rotas);
    const html = renderToStaticMarkup(await FinancasPage(props()));
    expect(html).toContain("Imposto pendente");
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain("PENDENTE");
    expect(html).toContain("socio@y.com criou nota");
  });

  it("aba parcelas: pagamento parcial não quita e mostra a origem", async () => {
    comUsuario("socio@y.com");
    estado.db = criarFakeDb(rotas);
    const html = renderToStaticMarkup(await FinancasPage(props("parcelas")));
    expect(html).toContain("Parcelas pagas");
    expect(html).toContain("0/1");
    expect(html).toContain("ATRASADA");
    expect(html).toContain("falta R$\u00a0200,00");
    expect(html).toContain("Imposto NF 77");
    expect(html).toContain("Lançar pagamento");
  });

  it("sem a env mostra o aviso e não faz query", async () => {
    comUsuario("socio@y.com");
    vi.stubEnv("FINANCAS_DATABASE_URL", "");
    const html = renderToStaticMarkup(await FinancasPage(props()));
    expect(html).toContain("FINANCAS_DATABASE_URL");
    expect((estado.db as { chamadas: unknown[] }).chamadas).toHaveLength(0);
  });
});
