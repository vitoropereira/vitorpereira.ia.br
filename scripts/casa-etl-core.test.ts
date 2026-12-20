import { describe, expect, it } from "vitest";
import {
  bate,
  chavesDeOrigem,
  dataCompra,
  dinheiro,
  faltasNoMapa,
  finalCartao,
  internoTipo,
  partesLancamento,
  rascunhoMapa,
  semMudanca,
  type LinhaFatura,
  type LinhaItem,
  type LinhaLancamento,
} from "./casa-etl-core.ts";

// Dados sintéticos: nenhum valor, nome ou cartão real.
const fatura: LinhaFatura = {
  id: 1,
  banco: "BancoA",
  titular: "Titular1",
  comp: "2000-03",
  vencimento: "2000-04-10",
  total_pagar: 100,
  consumo: 90,
  juros: 0,
  multa: 0,
  limite_total: null,
  limite_usado: null,
  saldo_aberto: null,
};
const item = (id: number, over: Partial<LinhaItem> = {}): LinhaItem => ({
  id,
  fatura_id: 1,
  cartao: "1111",
  data: "2000-03-02",
  desc: "Loja",
  parcela_x: null,
  parcela_y: null,
  valor: 10,
  categoria: "Cat",
  subcategoria: null,
  pessoa: "Casa",
  centro_custo: "familia",
  essencial: null,
  essencial_nota: null,
  ...over,
});
const lanc = (id: number, over: Partial<LinhaLancamento> = {}) => ({
  id,
  conta: "ContaA",
  titular: "Titular1",
  comp: "2000-03",
  data: "2000-03-05",
  desc: "x",
  detalhe: null,
  valor: -5,
  categoria: null,
  fluxo: "despesa",
  essencial: null,
  essencial_nota: null,
  ...over,
});

describe("finalCartao", () => {
  it("fica só com os 4 últimos dígitos", () => {
    expect(finalCartao("1234****5678")).toBe("5678");
    expect(finalCartao("9876")).toBe("9876");
    expect(finalCartao("12")).toBeNull();
    expect(finalCartao(null)).toBeNull();
  });
});

describe("dataCompra", () => {
  it("ISO passa direto", () => {
    expect(dataCompra("2000-03-02", "2000-03")).toBe("2000-03-02");
  });
  it("DD/MM usa o ano da competência", () => {
    expect(dataCompra("07/02", "2000-03")).toBe("2000-02-07");
    expect(dataCompra("07/03", "2000-03")).toBe("2000-03-07");
  });
  it("mês depois da competência é do ano anterior (parcela antiga)", () => {
    expect(dataCompra("15/11", "2000-03")).toBe("1999-11-15");
  });
  it("formato desconhecido aborta em vez de chutar", () => {
    expect(() => dataCompra("ontem", "2000-03")).toThrow();
  });
});

describe("internoTipo segue a ordem do fechamento.py", () => {
  it("empréstimo vence poupança mesmo com 'poupança' na descrição", () => {
    expect(
      internoTipo(
        "🏦 Empréstimo (dívida nova)",
        "Transferido da poupança",
        "Ref",
      ),
    ).toBe("emprestimo");
  });
  it("poupança pela categoria ou pela descrição", () => {
    expect(internoTipo("⚙️ Aplicação/poupança", "x", "Ref")).toBe("poupanca");
    expect(internoTipo("Outra", "resgate POUPANÇA", "Ref")).toBe("poupanca");
  });
  it("reembolso só com o padrão do mapa", () => {
    expect(internoTipo("♻️ Reembolso da Ref", "x", "Ref")).toBe("reembolso");
    expect(internoTipo("♻️ Reembolso de outro", "x", "Ref")).toBe("outros");
    expect(internoTipo("♻️ Reembolso da Ref", "x", "")).toBe("outros");
  });
  it("pareada vira transferência; o resto, outros", () => {
    expect(
      internoTipo("⚙️ Transferência A → B (pareada por valor)", "x", "Ref"),
    ).toBe("transferencia");
    expect(internoTipo(null, "x", "Ref")).toBe("outros");
  });
});

describe("chavesDeOrigem", () => {
  const faturas = new Map([[1, fatura]]);
  const partes = (i: LinhaItem) => [
    faturas.get(i.fatura_id)!.comp,
    i.data,
    i.desc,
    Math.round(i.valor * 100),
  ];

  it("mesmo dado dá a mesma chave, mesmo com outro id", () => {
    const a = chavesDeOrigem([item(1)], partes).get(1);
    const b = chavesDeOrigem([item(99)], partes).get(99);
    expect(a).toBe(b);
  });

  it("gêmeos idênticos ganham chaves distintas, estáveis pela ordem do id", () => {
    const c1 = chavesDeOrigem([item(5), item(3)], partes);
    expect(c1.get(3)).not.toBe(c1.get(5));
    const c2 = chavesDeOrigem([item(30), item(50)], partes);
    expect([c2.get(30), c2.get(50)]).toEqual([c1.get(3), c1.get(5)]);
  });

  it("valor muda a chave; float com ruído não muda", () => {
    const a = chavesDeOrigem([item(1, { valor: 0.3 })], partes).get(1);
    const b = chavesDeOrigem([item(1, { valor: 0.1 + 0.2 })], partes).get(1);
    const c = chavesDeOrigem([item(1, { valor: 0.31 })], partes).get(1);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("lançamento usa conta, data, descrição, detalhe e valor", () => {
    const a = chavesDeOrigem([lanc(1)], partesLancamento).get(1);
    const b = chavesDeOrigem([lanc(1, { detalhe: "d" })], partesLancamento).get(
      1,
    );
    expect(a).not.toBe(b);
  });
});

describe("mapa", () => {
  it("rascunho cobre tudo e não deixa falta", () => {
    const itens = [
      item(1),
      item(2, { pessoa: "Dep1" }),
      item(3, { pessoa: "—" }),
    ];
    const lancs = [lanc(1)];
    const m = rascunhoMapa([fatura], itens, lancs);
    expect(m.pessoas).toEqual({
      Titular1: "titular",
      Casa: "coletivo",
      Dep1: "dependente",
    });
    expect(faltasNoMapa(m, [fatura], itens, lancs)).toEqual([]);
  });

  it("valor sem entrada no mapa aparece na lista de faltas", () => {
    const m = rascunhoMapa([fatura], [item(1)], [lanc(1)]);
    const faltas = faltasNoMapa(
      m,
      [{ ...fatura, banco: "BancoB" }],
      [item(1, { pessoa: "Nova" })],
      [lanc(1, { conta: "ContaB" })],
    );
    expect(faltas).toEqual([
      "cartao_contas.BancoB/Titular1",
      "contas.ContaB",
      "pessoas.Nova",
    ]);
  });
});

describe("utilitários", () => {
  it("dinheiro tira o ruído do float", () => {
    expect(dinheiro(0.1 + 0.2)).toBe("0.30");
    expect(dinheiro(-12.345)).toBe("-12.35");
  });
  it("bate respeita tolerância e null", () => {
    expect(bate(1, 1.01, 0.01)).toBe(true);
    expect(bate(1, 1.02, 0.01)).toBe(false);
    expect(bate(null, null, 0)).toBe(true);
    expect(bate(null, 0, 0)).toBe(false);
  });
  it("semMudanca só com tudo zero", () => {
    expect(
      semMudanca({ a: { inseridas: 0, atualizadas: 0, removidas: 0 } }),
    ).toBe(true);
    expect(
      semMudanca({ a: { inseridas: 0, atualizadas: 1, removidas: 0 } }),
    ).toBe(false);
  });
});
