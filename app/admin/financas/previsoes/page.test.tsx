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
  // Projeção (P7): mesmo texto de view, rota por colunas. jan/27 com
  // receita provável e parcelas acima de 10%.
  [
    /receita_nao_confirmada/,
    [
      {
        mes: "2027-01",
        receita: "10000",
        receita_nao_confirmada: "2000",
        contas: "4000",
        parcelas: "1500",
        guardar: "600",
        livre: "3900",
        livre_sem_incerta: "1900",
      },
      {
        mes: "2027-02",
        receita: "8000",
        receita_nao_confirmada: "0",
        contas: "4000",
        parcelas: "500",
        guardar: "600",
        livre: "2900",
        livre_sem_incerta: "2900",
      },
    ],
  ],
  [/v_gasto_costume/, [{ costume: "3000", meses: 3 }]],
  [
    /alerta_regra/,
    [
      {
        tipo: "parcelas_acima_pct_receita",
        ativa: true,
        parametros: { limite_pct: 10 },
      },
    ],
  ],
  [/v_projecao_caixa/, [{ mes: "2027-01" }, { mes: "2027-02" }]],
];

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

describe("/admin/financas/previsoes — resistência (0 queries)", () => {
  it.each([
    [null, "REDIRECT:/admin/login"],
    ["socio@y.com", "REDIRECT:/admin/financas/acordo-4trip"],
    ["root@y.com", "REDIRECT:/admin/financas/acordo-4trip"], // `*` dá o acordo, nunca a casa
    ["outro@y.com", "FORBIDDEN"],
    ["x@y.com", "FORBIDDEN"],
  ])("%s → %s", async (email, erro) => {
    comUsuario(email);
    await expect(PrevisoesPage()).rejects.toThrow(erro);
    expect(db().chamadas).toHaveLength(0);
  });
});

describe("/admin/financas/previsoes — dono", () => {
  it("mostra guardar, saldo, formulário com o horizonte e a lista", async () => {
    comUsuario("dono@y.com");
    const html = renderToStaticMarkup(await PrevisoesPage());
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("Previsões");
    expect(html).toContain('value="600"');
    expect(html).toMatch(/R\$\s1\.234,50 em 20\/12\/2026 \(informado\)/);
    expect(html).toContain('<option value="2027-01"');
    expect(html).toContain("todo mês desde jan/27");
    expect(html).toContain("de fev/27 a abr/27");
    expect(html).toContain("(a confirmar)");
    expect(html).not.toContain("Acordo 4trip</h1>");
  });

  it("mostra quanto posso gastar, costume e os alertas (P7)", async () => {
    comUsuario("dono@y.com");
    const html = renderToStaticMarkup(await PrevisoesPage());
    expect(html).toContain("Quanto posso gastar");
    expect(html).toMatch(/R\$\s3\.900,00/);
    expect(html).toMatch(
      /Gasto de costume \(R\$\s3\.000,00, média dos 3 últimos meses\)/,
    );
    expect(html).toContain(
      "Em 1 de 2 meses sobra menos que o seu gasto de costume",
    );
    expect(html).toContain("jan/27 conta com receita não confirmada");
    expect(html).toContain("jan/27: parcelas de cartão levam 15% da receita");
  });

  it("sem env avisa; erro do banco vira mensagem genérica", async () => {
    comUsuario("dono@y.com");
    vi.stubEnv("CASA_DATABASE_URL", "");
    expect(renderToStaticMarkup(await PrevisoesPage())).toContain(
      "Banco não configurado",
    );
    vi.stubEnv("CASA_DATABASE_URL", "postgres://fake");
    estado.db = criarFakeDb(rotas, { falharEm: /recorrencia/ });
    const html = renderToStaticMarkup(await PrevisoesPage());
    expect(html).toContain("Não foi possível ler as previsões agora.");
    expect(html).not.toContain("falha simulada");
  });
});
