import { describe, expect, it } from "vitest";
import {
  escolherMes,
  mesAtual,
  montarMes,
  type Linha,
  type MesOrcamento,
} from "./orcamento";

// Números sintéticos.
const linha = (p: Partial<Linha> & Pick<Linha, "grupo">): Linha => ({
  categoriaId: null,
  recorrenciaId: null,
  descricao: p.grupo,
  previsto: 0,
  sugerido: null,
  certeza: "confirmada",
  editado: false,
  realizado: null,
  ...p,
});

const meses = (...ms: string[]): MesOrcamento[] =>
  ms.map((mes) => ({ mes, temExtrato: true, temFatura: true }));

describe("mesAtual", () => {
  it("usa o fuso de São Paulo, não UTC", () => {
    // 01/01 00:30 em UTC ainda é 31/12 em São Paulo
    expect(mesAtual(new Date("2027-01-01T00:30:00Z"))).toBe("2026-12");
    expect(mesAtual(new Date("2027-01-01T03:30:00Z"))).toBe("2027-01");
  });
});

describe("escolherMes", () => {
  const todos = meses(
    "2026-04",
    "2026-08",
    "2026-09",
    "2026-10",
    "2026-11",
    "2026-12",
    "2027-01",
  );

  it("mostra de 3 meses antes do corrente até o fim e abre no corrente", () => {
    const r = escolherMes(todos, undefined, "2026-12");
    expect(r.meses.map((m) => m.mes)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
    ]);
    expect(r.mes).toBe("2026-12");
  });

  it("aceita o mês pedido só dentro da janela", () => {
    expect(escolherMes(todos, "2027-01", "2026-12").mes).toBe("2027-01");
    expect(escolherMes(todos, "2026-04", "2026-12").mes).toBe("2026-12");
    expect(escolherMes(todos, "x'; drop", "2026-12").mes).toBe("2026-12");
  });

  it("vira o ano na janela e cai no próximo mês quando o corrente não existe", () => {
    const r = escolherMes(meses("2026-10", "2027-03"), undefined, "2027-02");
    expect(r.meses.map((m) => m.mes)).toEqual(["2027-03"]);
    expect(r.mes).toBe("2027-03");
  });
});

describe("montarMes", () => {
  const fechado: Linha[] = [
    linha({ grupo: "entrada", previsto: 5000, realizado: 5000 }),
    linha({
      grupo: "entrada",
      descricao: "bico",
      previsto: 2000,
      certeza: "incerta",
      realizado: 2500,
    }),
    linha({ grupo: "fixa", previsto: 1800, realizado: 1800 }),
    linha({ grupo: "parcela", previsto: 300, realizado: 300 }),
    linha({
      grupo: "variavel",
      descricao: "mercado",
      previsto: 1000,
      realizado: 1200,
    }),
    linha({
      grupo: "variavel",
      descricao: "farmácia",
      previsto: 200,
      realizado: 50,
    }),
    linha({ grupo: "excecao_saida", descricao: "viagem", previsto: 400 }),
  ];

  it("sobra = entradas − fixas − parcelas − variáveis − guardar − exceções", () => {
    const m = montarMes(fechado, 500);
    expect(m.blocos.map((b) => [b.id, b.total])).toEqual([
      ["entradas", { previsto: 7000, realizado: 7500 }],
      ["fixas", { previsto: 1800, realizado: 1800 }],
      ["parcelas", { previsto: 300, realizado: 300 }],
      ["variaveis", { previsto: 1200, realizado: 1250 }],
    ]);
    // 7000 − 1800 − 300 − 1200 − 400 − 500 = 2800
    expect(m.sobra.previsto).toBe(2800);
    // realizado sem a exceção (o gasto dela já está nas categorias): 7500 − 1800 − 300 − 1250 − 500
    expect(m.sobra.realizado).toBe(3650);
    expect(m.incerto).toBe(2000);
  });

  it("mês sem a carga de uma origem: o bloco e a sobra ficam sem realizado", () => {
    const semFatura = fechado.map((l) =>
      l.grupo === "variavel" || l.grupo === "parcela"
        ? { ...l, realizado: null }
        : l,
    );
    const m = montarMes(semFatura, 0);
    expect(m.blocos[3].total.realizado).toBeNull();
    expect(m.blocos[0].total.realizado).toBe(7500);
    expect(m.sobra.realizado).toBeNull();
  });

  it("mês fechado: só o aviso de teto estourado (falta e incerteza são de planejamento)", () => {
    const m = montarMes(fechado, 3500);
    expect(m.sobra.previsto).toBe(-200);
    expect(m.avisos).toEqual(["Passou do teto: mercado (+R$\u00a0200,00)."]);
  });

  it("avisa falta, entrada incerta e teto estourado, uma linha cada", () => {
    // mês ainda sem extrato: entradas sem realizado
    const planejado = fechado.map((l) =>
      l.grupo === "entrada" ? { ...l, realizado: null } : l,
    );
    const m = montarMes(planejado, 3500);
    expect(m.sobra.previsto).toBe(-200);
    expect(m.avisos).toHaveLength(3);
    expect(m.avisos[0]).toMatch(/faltam R\$\s200,00/);
    expect(m.avisos[1]).toMatch(/R\$\s2\.000,00 das entradas.*-R\$\s2\.200,00/);
    expect(m.avisos[2]).toBe("Passou do teto: mercado (+R$\u00a0200,00).");
  });

  it("sem nada a avisar, nenhum aviso", () => {
    const m = montarMes(
      [linha({ grupo: "entrada", previsto: 1000, realizado: null })],
      0,
    );
    expect(m.avisos).toEqual([]);
    expect(m.sobra).toEqual({ previsto: 1000, realizado: null });
  });

  it("exceção de entrada soma ao previsto", () => {
    const m = montarMes(
      [linha({ grupo: "excecao_entrada", previsto: 300 })],
      100,
    );
    expect(m.sobra.previsto).toBe(200);
    expect(m.excecoes).toHaveLength(1);
  });
});
