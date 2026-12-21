import { describe, expect, it } from "vitest";
import {
  calcularAlertas,
  tomDoLivre,
  type MesProjecao,
  type Projecao,
} from "./projecao";

// Números sintéticos.
const mes = (m: string, o: Partial<MesProjecao> = {}): MesProjecao => {
  const base = {
    mes: m,
    receita: 10000,
    receitaNaoConfirmada: 0,
    contas: 4000,
    parcelas: 500,
    guardar: 500,
    ...o,
  };
  const livre = base.receita - base.contas - base.parcelas - base.guardar;
  return {
    livre,
    livreSemIncerta: livre - base.receitaNaoConfirmada,
    ...base,
    ...o,
  };
};
const proj = (meses: MesProjecao[], o: Partial<Projecao> = {}): Projecao => ({
  meses,
  costume: 3000,
  costumeMeses: 3,
  regras: {},
  ...o,
});
const tipos = (p: Projecao) => calcularAlertas(p).map((a) => a.tipo);

describe("calcularAlertas", () => {
  it("mês folgado não acende nada", () => {
    expect(calcularAlertas(proj([mes("2027-01"), mes("2027-02")]))).toEqual([]);
  });

  it("meses apertados: um alerta só, com o pior mês e quanto falta", () => {
    const p = proj([
      mes("2027-01", { contas: 7000 }),
      mes("2027-02"),
      mes("2027-03", { contas: 6500 }),
    ]);
    const [a] = calcularAlertas(p);
    expect(a.tipo).toBe("meses_apertados");
    expect(a.titulo).toBe(
      "Em 2 de 3 meses sobra menos que o seu gasto de costume",
    );
    // jan: 10000-7000-500-500 = 2000 livres; costume 3000 → 1000 a menos
    expect(a.texto).toMatch(
      /jan\/27, com R\$\s2\.000,00 livres: R\$\s1\.000,00 a menos/,
    );
  });

  it("contas acima da receita: primeiro mês, quanto falta e quantos mais", () => {
    const p = proj([
      mes("2027-01"),
      mes("2027-02", { contas: 9800 }),
      mes("2027-03", { contas: 9900 }),
    ]);
    const a = calcularAlertas(p).find(
      (x) => x.tipo === "contas_acima_receita",
    )!;
    expect(a.titulo).toBe("fev/27: contas e parcelas passam da receita");
    expect(a.texto).toMatch(/Faltam R\$\s300,00 .* Acontece em mais 1 mês\./);
    expect(a.tom).toBe("grave");
  });

  it("receita não confirmada mostra o livre sem ela", () => {
    const p = proj([
      mes("2027-01"),
      mes("2027-02", { receita: 13500, receitaNaoConfirmada: 3500 }),
    ]);
    const a = calcularAlertas(p).find(
      (x) => x.tipo === "receita_nao_confirmada",
    )!;
    expect(a.titulo).toBe("fev/27 conta com receita não confirmada");
    expect(a.texto).toMatch(
      /R\$\s3\.500,00 ainda a confirmar\. Sem ela, o livre do mês cai para R\$\s5\.000,00\./,
    );
  });

  it("parcelas acima do limite da regra (padrão 10%), mostra o pior mês", () => {
    const p = proj([
      mes("2027-01", { parcelas: 1310 }),
      mes("2027-02", { parcelas: 1100 }),
      mes("2027-03"),
    ]);
    const a = calcularAlertas(p).find(
      (x) => x.tipo === "parcelas_acima_pct_receita",
    )!;
    expect(a.titulo).toBe("jan/27: parcelas de cartão levam 13,1% da receita");
    expect(a.texto).toMatch(/Acontece em mais 1 mês/);
    // limite vindo da regra
    const comLimite = proj(p.meses, {
      regras: {
        parcelas_acima_pct_receita: {
          ativa: true,
          parametros: { limite_pct: 20 },
        },
      },
    });
    expect(tipos(comLimite)).not.toContain("parcelas_acima_pct_receita");
  });

  it("regra desativada não acende", () => {
    const p = proj([mes("2027-01", { contas: 9900 })], {
      regras: { contas_acima_receita: { ativa: false, parametros: {} } },
    });
    expect(tipos(p)).not.toContain("contas_acima_receita");
  });

  it("sem receita lançada não acende alerta de receita nem de aperto", () => {
    const p = proj([
      mes("2027-01", { receita: 0 }),
      mes("2027-02", { receita: 0 }),
    ]);
    expect(calcularAlertas(p)).toEqual([]);
  });

  it("sem costume calculado, não fala de aperto", () => {
    const p = proj([mes("2027-01", { contas: 8500 })], { costume: null });
    expect(tipos(p)).not.toContain("meses_apertados");
  });
});

describe("tomDoLivre", () => {
  it("negativo, curto e cobre", () => {
    expect(tomDoLivre(-1, 100)).toBe("negativo");
    expect(tomDoLivre(50, 100)).toBe("curto");
    expect(tomDoLivre(100, 100)).toBe("cobre");
    expect(tomDoLivre(0, null)).toBe("cobre");
  });
});
