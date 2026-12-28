import { describe, expect, it } from "vitest";
import {
  conciliar,
  escolherMes,
  lerOrcamento,
  mesAtual,
  montarMes,
  type BaseConciliacao,
  type Linha,
  type MesOrcamento,
} from "./orcamento";

// Números sintéticos.
const linha = (p: Partial<Linha> & Pick<Linha, "grupo">): Linha => ({
  categoriaId: null,
  recorrenciaId: null,
  descricao: p.grupo,
  dia: null,
  realizadoOrigem: null,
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

describe("lerOrcamento", () => {
  it("não ordena pelo previsto: editar não pode trocar a linha de lugar", async () => {
    const sqls: string[] = [];
    await lerOrcamento(async (sql: string) => {
      sqls.push(sql);
      return { rows: [] };
    }, "2027-01");
    const linhas = sqls.find((s) => s.includes("v_orcamento_linha")) ?? "";
    const ordem = linhas.slice(linhas.lastIndexOf("order by"));
    expect(ordem).toContain("sugerido desc nulls last");
    expect(ordem).not.toContain("previsto");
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

describe("conciliar", () => {
  const base = (p: Partial<BaseConciliacao> = {}): BaseConciliacao => ({
    carregadoAte: "2027-01-20",
    tol: { pct: 0.01, min: 5, janela: 5 },
    diaTipico: {},
    excecoes: {},
    ...p,
  });
  const fixa = (realizado: number | null) =>
    linha({ grupo: "fixa", categoriaId: "alug", previsto: 3300, realizado });

  it("pago dentro da tolerância, parcial abaixo dela", () => {
    expect(conciliar("2027-01", [fixa(3296)], base())["fixa-alug"].status).toBe(
      "ok",
    );
    expect(conciliar("2027-01", [fixa(1000)], base())["fixa-alug"].status).toBe(
      "parcial",
    );
  });

  it("sem lançamento: atrasado só quando a carga passou do dia típico + janela", () => {
    const b = (ate: string) =>
      base({ carregadoAte: ate, diaTipico: { "despesa:alug": 10 } });
    expect(
      conciliar("2027-01", [fixa(0)], b("2027-01-14"))["fixa-alug"].status,
    ).toBe("pendente");
    expect(
      conciliar("2027-01", [fixa(0)], b("2027-01-15"))["fixa-alug"].status,
    ).toBe("atrasado");
  });

  it("o dia da recorrência vence o dia típico da categoria", () => {
    const dizimo = { ...fixa(0), dia: 3 };
    const b = (ate: string) =>
      base({ carregadoAte: ate, diaTipico: { "despesa:alug": 20 } });
    expect(
      conciliar("2027-01", [dizimo], b("2027-01-07"))["fixa-alug"].status,
    ).toBe("pendente");
    expect(
      conciliar("2027-01", [dizimo], b("2027-01-08"))["fixa-alug"].status,
    ).toBe("atrasado");
  });

  it("sem dia típico, só perto do fim do mês", () => {
    expect(
      conciliar("2027-01", [fixa(0)], base({ carregadoAte: "2027-01-20" }))[
        "fixa-alug"
      ].status,
    ).toBe("pendente");
    expect(
      conciliar("2027-01", [fixa(0)], base({ carregadoAte: "2027-01-26" }))[
        "fixa-alug"
      ].status,
    ).toBe("atrasado");
  });

  it("sem carga do mês (— ou carga de outro mês), sem status", () => {
    expect(conciliar("2027-01", [fixa(null)], base())).toEqual({});
    expect(
      conciliar("2027-01", [fixa(0)], base({ carregadoAte: null })),
    ).toEqual({});
  });

  it("exceção: candidato único é pago, vários ficam a conferir", () => {
    const ipva = linha({
      grupo: "excecao_saida",
      recorrenciaId: "r1",
      previsto: 900,
    });
    const um = base({
      excecoes: {
        r1: { dia: null, candidatos: 1, data: "2027-01-12", onde: "Magie" },
      },
    });
    expect(conciliar("2027-01", [ipva], um)["excecao_saida-r1"]).toEqual({
      status: "ok",
      nota: "12/01 · Magie",
    });
    const dois = base({
      excecoes: { r1: { dia: null, candidatos: 2, data: null, onde: null } },
    });
    expect(conciliar("2027-01", [ipva], dois)["excecao_saida-r1"]).toEqual({
      status: "pendente",
      nota: "2 lançamentos parecidos",
    });
  });

  it("variável e parcela não ganham status", () => {
    const l = [
      linha({
        grupo: "variavel",
        categoriaId: "m",
        previsto: 100,
        realizado: 0,
      }),
      linha({ grupo: "parcela", previsto: 100, realizado: 0 }),
    ];
    expect(conciliar("2027-01", l, base())).toEqual({});
  });
});
