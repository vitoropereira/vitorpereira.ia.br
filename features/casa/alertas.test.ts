import { describe, expect, it } from "vitest";
import { alertas } from "./alertas";
import type { Linha, Situacao } from "./orcamento";

const linha = (p: Partial<Linha>): Linha => ({
  grupo: "variavel",
  categoriaId: "c1",
  recorrenciaId: null,
  descricao: "Mercado",
  dia: null,
  realizadoOrigem: null,
  previsto: 1000,
  sugerido: null,
  certeza: "confirmada",
  editado: false,
  realizado: 0,
  ...p,
});

describe("alertas", () => {
  it("sem nada fora do lugar, lista vazia", () => {
    expect(alertas([linha({ realizado: 500 })], {}, null)).toEqual([]);
  });

  it("conta atrasada e receita que não chegou viram urgente", () => {
    const ls = [
      linha({
        grupo: "fixa",
        categoriaId: "f",
        descricao: "Aluguel",
        previsto: 3300,
      }),
      linha({
        grupo: "entrada",
        categoriaId: "e",
        descricao: "Pixel",
        previsto: 7000,
      }),
      linha({
        grupo: "fixa",
        categoriaId: "g",
        descricao: "Luz",
        previsto: 200,
      }),
    ];
    const s: Record<string, Situacao> = {
      "fixa-f": { status: "atrasado", nota: null },
      "entrada-e": { status: "atrasado", nota: null },
      "fixa-g": { status: "pendente", nota: null },
    };
    const a = alertas(ls, s, null);
    expect(a.map((x) => x.nivel)).toEqual(["urgente", "urgente"]);
    expect(a[0].texto).toContain("**Aluguel** ainda não foi paga");
    expect(a[1].texto).toContain("**Pixel** ainda não chegou");
  });

  it("variável: 80% avisa, acima de 100% é urgente, abaixo de 80% nada", () => {
    const a = alertas(
      [
        linha({ descricao: "A", realizado: 799 }),
        linha({ descricao: "B", categoriaId: "b", realizado: 800 }),
        linha({ descricao: "C", categoriaId: "c", realizado: 1000 }),
        linha({ descricao: "D", categoriaId: "d", realizado: 1000.01 }),
        linha({ descricao: "E", categoriaId: "e", realizado: null }),
        linha({ descricao: "F", categoriaId: "f", previsto: 0, realizado: 50 }),
      ],
      {},
      null,
    );
    expect(a.map((x) => [x.nivel, x.texto.slice(0, 5)])).toEqual([
      ["atencao", "**B**"],
      ["atencao", "**C**"],
      ["urgente", "**D**"],
    ]);
  });

  it("pior mês da projeção vira um alerta só", () => {
    const a = alertas([], {}, { mes: "2027-03", livre: -1234.5 });
    expect(a).toHaveLength(1);
    expect(a[0].texto).toMatch(/mar\/27.*R\$\s1\.234,50/);
  });
});
