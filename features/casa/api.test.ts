// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { criarFakeDb, type FakeDb } from "@/features/financas/fakeDb";
import { GET as gastos } from "@/app/api/financas/gastos/route";
import { GET as orcamento } from "@/app/api/financas/orcamento/route";
import { mascarar } from "./api";

const estado = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("./db", () => ({
  casaConfigurado: () => true,
  getCasaDb: () => estado.db,
}));

const TOKEN = "t".repeat(64);
const db = () => estado.db as FakeDb;
const pedir = (query = "", authorization: string | null = `Bearer ${TOKEN}`) =>
  new Request(`https://x.test/api${query}`, {
    headers: authorization ? { authorization } : {},
  });

const linha = (grupo: string, descricao: string, previsto: string) => ({
  mes: "2000-02",
  grupo,
  categoria_id: `c-${descricao}`,
  recorrencia_id: null,
  descricao,
  dia: null,
  previsto,
  sugerido: previsto,
  certeza: "confirmada",
  editado: false,
  realizado: previsto,
  realizado_origem: null,
});

const rotas: Parameters<typeof criarFakeDb>[0] = [
  [
    /from casa_fin\.v_orcamento_mes/,
    [{ mes: "2099-02", tem_extrato: true, tem_fatura: true }],
  ],
  [
    /from casa_fin\.v_orcamento_linha/,
    [
      { ...linha("entrada", "Salário", "100.00"), mes: "2099-02" },
      { ...linha("parcela", "Faturas", "130.00"), mes: "2099-02" },
    ],
  ],
  [
    /from casa_fin\.fatura f/,
    [{ cartao: "Cartão X", vencimento: "2099-02-07", total: "130.00" }],
  ],
  [
    /from casa_fin\.v_lancamento l/,
    [
      {
        data: "2099-02-03",
        descricao: "Pix a FULANO 12345678901",
        contraparte: null,
        valor: "10.00",
        categoria: "Mercado",
        conta: "Conta X",
      },
    ],
  ],
];

beforeEach(() => {
  vi.stubEnv("CASA_API_TOKEN", TOKEN);
  estado.db = criarFakeDb(rotas);
});

describe.each([
  ["orcamento", orcamento],
  ["gastos", gastos],
])("/api/financas/%s — resistência", (_nome, GET) => {
  it.each([
    ["sem cabeçalho", null],
    ["token errado", `Bearer ${"x".repeat(64)}`],
    ["prefixo do token", `Bearer ${TOKEN.slice(0, 40)}`],
    ["sem Bearer", TOKEN],
  ])("%s → 401, sem tocar o banco", async (_caso, auth) => {
    const r = await GET(pedir("?mes=2099-02", auth));
    expect(r.status).toBe(401);
    expect(db().chamadas).toHaveLength(0);
  });

  it("token na URL não vale", async () => {
    const r = await GET(pedir(`?token=${TOKEN}`, null));
    expect(r.status).toBe(401);
  });

  it.each(["", "curto"])("env %j deixa a rota fechada", async (env) => {
    vi.stubEnv("CASA_API_TOKEN", env);
    const r = await GET(pedir("", `Bearer ${env}`));
    expect(r.status).toBe(401);
    expect(db().chamadas).toHaveLength(0);
  });

  it("mês inválido → 400, sem tocar o banco", async () => {
    const r = await GET(pedir("?mes=2099-02'--"));
    expect(r.status).toBe(400);
    expect(db().chamadas).toHaveLength(0);
  });

  it("só lê, e a resposta nunca fica em cache", async () => {
    const r = await GET(pedir("?mes=2099-02"));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("no-store");
    for (const { text } of db().chamadas) {
      expect(text).toMatch(/^\s*(select|with)\b/i);
      expect(text).not.toMatch(/\b(insert|update|delete)\b/i);
    }
  });

  it("erro do banco não vaza detalhe", async () => {
    estado.db = criarFakeDb([], { falharEm: /./ });
    const r = await GET(pedir("?mes=2099-02"));
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain("falha simulada");
  });
});

describe("/api/financas — conteúdo", () => {
  it("orçamento: a mesma sobra da tela", async () => {
    const c = await (await orcamento(pedir("?mes=2099-02"))).json();
    expect(c.sobra).toEqual({ previsto: -30, realizado: -30 });
    expect(c.blocos[2]).toMatchObject({ titulo: "Cartão", tipo: "saida" });
  });

  it("orçamento: mês fora da janela → 404, não outro mês", async () => {
    const r = await orcamento(pedir("?mes=2099-05"));
    expect(r.status).toBe(404);
  });

  it("gastos: valores numéricos e documento mascarado", async () => {
    const c = await (await gastos(pedir("?mes=2099-02"))).json();
    expect(c.faturasQueVencemNoMes[0].total).toBe(130);
    expect(c.pixEBoletos[0].descricao).toBe("Pix a FULANO ***");
    // o pagamento da fatura anterior não entra como compra
    const compras = db().chamadas.find((x) => /v_item i/.test(x.text));
    expect(compras?.text).toContain("is not distinct from 'interno'");
  });

  it("mascarar cobre CPF, CNPJ e e-mail, e poupa número curto", () => {
    expect(mascarar("A 123.456.789-01 B")).toBe("A *** B");
    expect(mascarar("A 12.345.678/0001-90 B")).toBe("A *** B");
    expect(mascarar("pix a@b.com")).toBe("pix ***");
    expect(mascarar("BUS 9999")).toBe("BUS 9999");
    expect(mascarar(null)).toBeNull();
  });
});
