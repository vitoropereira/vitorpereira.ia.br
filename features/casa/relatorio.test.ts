import { describe, expect, it } from "vitest";

import {
  montarRelatorio,
  percentual,
  projecao,
  type Entrada,
  type FaturaMes,
  type ItemMes,
} from "./relatorio";

// Dados sintéticos: nenhum valor, nome ou cartão real.
const it_ = (o: Partial<ItemMes>): ItemMes => ({
  faturaId: "fa",
  data: "2000-02-03",
  descricao: "LOJA",
  parcelaAtual: null,
  parcelaTotal: null,
  valor: 10,
  mae: "🛒 Mercado",
  sub: null,
  pessoa: null,
  centroCusto: "casa",
  final: "0000",
  pista: null,
  faixa: null,
  ...o,
});
const fat = (o: Partial<FaturaMes>): FaturaMes => ({
  id: "fa",
  cartaoContaId: "ca",
  apelido: "Banco Ana",
  papel: "casa_pessoal",
  papelDesde: "2000-01-01",
  vencimento: "2000-03-07",
  totalPagar: 100,
  consumo: 100,
  juros: 0,
  multa: 0,
  limiteTotal: 1000,
  limiteUsado: 500,
  saldoAberto: 300,
  ...o,
});
const entrada = (o: Partial<Entrada>): Entrada => ({
  mes: "2000-02",
  mesAnterior: "2000-01",
  faturaId: null,
  faturas: [fat({})],
  anteriores: [],
  itens: [],
  categoriasAnteriores: [],
  textos: [],
  ...o,
});

describe("projecao", () => {
  it("projeta o que falta de cada contrato, mês a mês", () => {
    expect(
      projecao([it_({ parcelaAtual: 2, parcelaTotal: 4, valor: 50 })]),
    ).toEqual([50, 50]);
  });

  it("antecipação: o mesmo contrato com duas parcelas usa a maior", () => {
    expect(
      projecao([
        it_({ parcelaAtual: 2, parcelaTotal: 4, valor: 50 }),
        it_({ parcelaAtual: 3, parcelaTotal: 4, valor: 50 }),
      ]),
    ).toEqual([50]);
  });

  it("gêmeos: duas compras iguais na mesma parcela contam em dobro", () => {
    expect(
      projecao([
        it_({ parcelaAtual: 1, parcelaTotal: 3, valor: 20 }),
        it_({ parcelaAtual: 1, parcelaTotal: 3, valor: 20 }),
      ]),
    ).toEqual([40, 40]);
  });

  it("contrato estornado por CRED PARC LOJ sai da projeção", () => {
    expect(
      projecao([
        it_({ parcelaAtual: 1, parcelaTotal: 2, valor: 30 }),
        it_({ descricao: "CRED PARC LOJ PARCELA", valor: -30 }),
      ]),
    ).toEqual([]);
  });
});

describe("montarRelatorio", () => {
  it("consolidado junta categorias do relatório e soma as faturas", () => {
    const r = montarRelatorio(
      entrada({
        faturas: [
          fat({}),
          fat({
            id: "fb",
            cartaoContaId: "cb",
            apelido: "Banco Edu",
            totalPagar: 50,
          }),
        ],
        itens: [
          it_({ mae: "💼 Trabalho / SaaS", valor: 30 }),
          it_({ faturaId: "fb", mae: "💼 Trabalho / educação", valor: 20 }),
          it_({ mae: "📺 Assinaturas", valor: 5 }),
        ],
      }),
    )!;
    expect(r.consolidado).toBe(true);
    expect(r.cabecalho.totalPagar).toBe(150);
    expect(r.categorias.map((c) => [c.nome, c.total])).toEqual([
      ["💼 Trabalho (Vitor)", 50],
      ["📺 Assinaturas / contas", 5],
    ]);
  });

  it("ficha de uma fatura não junta as categorias de trabalho", () => {
    const r = montarRelatorio(
      entrada({
        faturaId: "fa",
        itens: [
          it_({ mae: "💼 Trabalho / SaaS", valor: 30 }),
          it_({ mae: "💼 Trabalho / educação", valor: 20 }),
        ],
      }),
    )!;
    expect(r.consolidado).toBe(false);
    expect(r.categorias.map((c) => c.nome)).toEqual([
      "💼 Trabalho / SaaS",
      "💼 Trabalho / educação",
    ]);
  });

  it("fora da regra: só vale com vencimento a partir da data da regra", () => {
    const itens = [it_({ centroCusto: "trabalho", valor: 15 })];
    const antes = montarRelatorio(
      entrada({
        faturaId: "fa",
        faturas: [fat({ papelDesde: "2000-04-01" })],
        itens,
      }),
    )!;
    expect(antes.foraRegra).toBeNull();
    const depois = montarRelatorio(entrada({ faturaId: "fa", itens }))!;
    expect(depois.foraRegra?.tipo).toBe("fatura");
    if (depois.foraRegra?.tipo === "fatura") {
      expect(depois.foraRegra.itens[0].nota).toBe("trabalho no cartão da casa");
      expect(depois.foraRegra.total).toBe(15);
    }
  });

  it("fora da regra: parcela antiga fica marcada como tal", () => {
    const r = montarRelatorio(
      entrada({
        faturaId: "fa",
        faturas: [fat({ papel: "nao_usar" })],
        itens: [it_({ parcelaAtual: 3, parcelaTotal: 5 })],
      }),
    )!;
    expect(r.foraRegra?.tipo === "fatura" && r.foraRegra.itens[0].nota).toBe(
      "parcela antiga — fica até acabar",
    );
  });

  it("texto escrito do relatório vence o derivado; cada visão usa o seu", () => {
    const texto = (o: Partial<Entrada["textos"][number]>) => ({
      escopo: "consolidado" as const,
      faturaId: null,
      tipo: "status",
      tom: "neutro" as const,
      titulo: null,
      valorRotulo: null,
      corpo: "",
      ...o,
    });
    const sem = montarRelatorio(entrada({ itens: [it_({})] }))!;
    expect(sem.status).toBeNull();
    expect(sem.atencao).toEqual([]);
    const textos = [
      texto({ corpo: "Selo escrito" }),
      texto({ escopo: "fatura", faturaId: "fa", corpo: "Selo da ficha" }),
      texto({
        tipo: "atencao",
        tom: "alerta",
        titulo: "T",
        valorRotulo: "V",
        corpo: "C",
      }),
    ];
    const com = montarRelatorio(entrada({ itens: [it_({})], textos }))!;
    expect(com.status).toBe("Selo escrito");
    expect(com.atencao).toEqual([
      { tom: "alerta", titulo: "T", valor: "V", corpo: "C" },
    ]);
    const ficha = montarRelatorio(
      entrada({ faturaId: "fa", itens: [it_({})], textos }),
    )!;
    expect(ficha.status).toBe("Selo da ficha");
    expect(ficha.atencao).toEqual([]);
  });

  it("worklist: itens 🕵️ com pista; percentual em pt-BR", () => {
    const r = montarRelatorio(
      entrada({
        itens: [
          it_({ mae: "🕵️ Não sei", valor: 25, pista: "pista x" }),
          it_({ valor: 75 }),
        ],
      }),
    )!;
    expect(r.investigar.total).toBe(25);
    expect(r.investigar.linhas[0].pista).toBe("pista x");
    expect(percentual(r.investigar.total, r.base)).toBe("25,0%");
  });

  it("mês sem fatura não monta relatório", () => {
    expect(montarRelatorio(entrada({ faturas: [] }))).toBeNull();
  });
});
