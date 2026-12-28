import { describe, expect, it } from "vitest";
import {
  excecao,
  fimDe,
  guardar,
  previsaoNova,
  saldo,
  valores,
} from "./validacao";

const base = {
  tipo: "despesa",
  descricao: "Seguro",
  valor: "1.234,56",
  inicio: "2027-01",
  repete: "uma",
};

describe("previsaoNova", () => {
  it("uma vez: começa e termina no mês; sem checkbox = provável", () => {
    const r = previsaoNova.parse(base);
    expect(r).toEqual({
      tipo: "despesa",
      descricao: "Seguro",
      valor: 1234.56,
      inicio: "2027-01-01",
      fim: "2027-01-01",
      certeza: "provavel",
    });
  });

  it("por N meses cruza o ano; confirmada vira certeza confirmada", () => {
    const r = previsaoNova.parse({
      ...base,
      repete: "meses",
      meses: "3",
      inicio: "2026-11",
      confirmada: "on",
    });
    expect(r.fim).toBe("2027-01-01");
    expect(r.certeza).toBe("confirmada");
  });

  it("todo mês não termina", () => {
    expect(previsaoNova.parse({ ...base, repete: "mensal" }).fim).toBeNull();
  });

  it("descarta campo forjado (ativa, contrato_id, ator_email)", () => {
    const r = previsaoNova.parse({
      ...base,
      ativa: "false",
      contrato_id: "x",
      ator_email: "a@b",
    });
    expect(Object.keys(r).sort()).toEqual([
      "certeza",
      "descricao",
      "fim",
      "inicio",
      "tipo",
      "valor",
    ]);
  });

  it.each([
    [{ valor: "0" }],
    [{ valor: "-5" }],
    [{ valor: "abc" }],
    [{ tipo: "transferencia" }],
    [{ inicio: "2027-13" }],
    [{ inicio: "2027-01'; drop table x;--" }],
    [{ descricao: "  " }],
    [{ repete: "meses" }],
    [{ repete: "meses", meses: "61" }],
  ])("recusa %j", (o) => {
    expect(previsaoNova.safeParse({ ...base, ...o }).success).toBe(false);
  });
});

describe("fimDe", () => {
  it("dezembro + 1 mês = dezembro; + 2 = janeiro do ano seguinte", () => {
    expect(fimDe("2026-12", "uma")).toBe("2026-12-01");
    expect(fimDe("2026-12", "meses", 2)).toBe("2027-01-01");
  });
});

describe("guardar e saldo", () => {
  it("guardar em branco é zero; negativo recusa", () => {
    expect(guardar.parse({ valor: "" }).valor).toBe(0);
    expect(guardar.safeParse({ valor: "-1" }).success).toBe(false);
  });
  it("saldo aceita negativo e exige conta uuid", () => {
    expect(
      saldo.parse({
        conta_id: "3f1c2b4e-1111-4222-8333-444455556666",
        saldo: "-1.000,50",
      }).saldo,
    ).toBe(-1000.5);
    expect(saldo.safeParse({ conta_id: "x", saldo: "1" }).success).toBe(false);
  });
});

describe("valores do orçamento", () => {
  const cat = "3f1c2b4e-1111-4222-8333-444455556666";
  const ler = (valor: string) =>
    valores.safeParse({
      competencia: "2027-01",
      ate: "diante",
      [`valor_despesa_${cat}`]: valor,
    });
  it("entrada e fixa aceitam zero; negativo recusa", () => {
    expect(ler("0").data?.itens[0].valor).toBe(0);
    expect(ler("0,00").data?.itens[0].valor).toBe(0);
    expect(ler("-1").success).toBe(false);
  });
  it("exceção continua exigindo valor maior que zero", () => {
    expect(excecao.safeParse({ id: cat, valor: "0" }).success).toBe(false);
  });
});
