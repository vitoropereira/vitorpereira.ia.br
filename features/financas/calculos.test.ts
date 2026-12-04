import { describe, expect, it } from "vitest";
import {
  resumoParcelas,
  statusNota,
  statusParcela,
  totaisNotas,
  type Nota,
  type Parcela,
} from "./calculos";

const nota = (o: Partial<Nota> = {}): Nota => ({
  id: "n1",
  numero: "1",
  data_emissao: "2026-12-10",
  valor: 1000,
  aliquota: 0.07,
  imposto_pago: null,
  imposto_pago_em: null,
  cancelada_em: null,
  observacao: null,
  ...o,
});

const parcela = (o: Partial<Parcela> = {}): Parcela => ({
  id: "p1",
  numero: 1,
  valor: 500,
  vencimento: "2026-12-10",
  valor_pago: null,
  paga_em: null,
  observacao: null,
  ...o,
});

const hoje = new Date("2026-12-04T15:00:00Z");

describe("statusNota", () => {
  it("imposto pago é PAGO, mesmo de mês futuro", () => {
    expect(
      statusNota(
        nota({
          imposto_pago: 70,
          imposto_pago_em: "2026-12-01",
          data_emissao: "2027-02-01",
        }),
        hoje,
      ),
    ).toBe("PAGO");
  });

  it("emitida no mês corrente e não paga é PENDENTE", () => {
    expect(statusNota(nota({ data_emissao: "2026-12-28" }), hoje)).toBe(
      "PENDENTE",
    );
  });

  it("emitida em mês anterior e não paga é PENDENTE", () => {
    expect(statusNota(nota({ data_emissao: "2026-10-05" }), hoje)).toBe(
      "PENDENTE",
    );
  });

  it("emitida em mês posterior é FUTURO", () => {
    expect(statusNota(nota({ data_emissao: "2027-01-02" }), hoje)).toBe(
      "FUTURO",
    );
  });

  it("virada de mês: 31/12 às 22h em Brasília ainda é dezembro", () => {
    // 2027-01-01T01:00Z = 31/12 22h em São Paulo
    const virada = new Date("2027-01-01T01:00:00Z");
    expect(statusNota(nota({ data_emissao: "2027-01-05" }), virada)).toBe(
      "FUTURO",
    );
    // Duas horas depois já é janeiro.
    const janeiro = new Date("2027-01-01T04:00:00Z");
    expect(statusNota(nota({ data_emissao: "2027-01-05" }), janeiro)).toBe(
      "PENDENTE",
    );
  });

  it("cancelada vence qualquer outro estado", () => {
    expect(
      statusNota(
        nota({
          cancelada_em: "2026-12-02T10:00:00Z",
          imposto_pago: 70,
          imposto_pago_em: "2026-12-03",
        }),
        hoje,
      ),
    ).toBe("CANCELADA");
  });
});

describe("statusParcela", () => {
  it("paga é PAGA", () => {
    expect(
      statusParcela(
        parcela({
          valor_pago: 500,
          paga_em: "2026-12-01",
          vencimento: "2026-01-01",
        }),
        hoje,
      ),
    ).toBe("PAGA");
  });

  it("vencida e aberta é ATRASADA", () => {
    expect(statusParcela(parcela({ vencimento: "2026-12-03" }), hoje)).toBe(
      "ATRASADA",
    );
  });

  it("vence hoje ainda é A VENCER", () => {
    expect(statusParcela(parcela({ vencimento: "2026-12-04" }), hoje)).toBe(
      "A VENCER",
    );
  });

  it("vencimento futuro é A VENCER", () => {
    expect(statusParcela(parcela({ vencimento: "2027-03-01" }), hoje)).toBe(
      "A VENCER",
    );
  });
});

describe("totaisNotas", () => {
  it("lista vazia zera tudo", () => {
    expect(totaisNotas([], hoje)).toEqual({
      pendente: 0,
      pago: 0,
      futuro: 0,
      totalNotas: 0,
      saldo: 0,
    });
  });

  it("separa pendente, pago e futuro e soma o saldo", () => {
    const t = totaisNotas(
      [
        nota({ id: "a", valor: 1000 }),
        nota({
          id: "b",
          valor: 2000,
          imposto_pago: 140,
          imposto_pago_em: "2026-12-01",
        }),
        nota({ id: "c", valor: 3000, data_emissao: "2027-02-01" }),
      ],
      hoje,
    );
    expect(t).toEqual({
      pendente: 70,
      pago: 140,
      futuro: 210,
      totalNotas: 6000,
      saldo: 280,
    });
  });

  it("imposto pago real (93,65) vale no card pago e abate o saldo", () => {
    const t = totaisNotas(
      [
        nota({
          valor: 1337.85,
          imposto_pago: 93.65,
          imposto_pago_em: "2026-12-01",
        }),
      ],
      hoje,
    );
    expect(t.pago).toBe(93.65);
    expect(t.pendente).toBe(0);
    // devido 93,65 (1337,85 x 7%) menos o pago.
    expect(t.saldo).toBe(0);
  });

  it("pago diferente do calculado deixa o resto no saldo", () => {
    const t = totaisNotas(
      [nota({ valor: 1000, imposto_pago: 50, imposto_pago_em: "2026-12-01" })],
      hoje,
    );
    expect(t.pago).toBe(50);
    expect(t.saldo).toBe(20);
  });

  it("usa a alíquota da nota, não 7% fixo", () => {
    const t = totaisNotas([nota({ valor: 1000, aliquota: 0.045 })], hoje);
    expect(t.pendente).toBe(45);
  });

  it("nota cancelada não entra em nenhum total", () => {
    const t = totaisNotas(
      [nota({ cancelada_em: "2026-12-02T10:00:00Z", valor: 9999 })],
      hoje,
    );
    expect(t.totalNotas).toBe(0);
    expect(t.pendente).toBe(0);
    expect(t.saldo).toBe(0);
  });

  it("não acumula erro de ponto flutuante", () => {
    const t = totaisNotas(
      [nota({ valor: 0.1, aliquota: 1 }), nota({ valor: 0.2, aliquota: 1 })],
      hoje,
    );
    expect(t.pendente).toBe(0.3);
  });
});

describe("resumoParcelas", () => {
  it("lista vazia não tem próxima", () => {
    expect(resumoParcelas([], hoje)).toEqual({
      pago: 0,
      pagas: 0,
      total: 0,
      proxima: null,
      atrasadas: 0,
    });
  });

  it("conta pagas, atrasadas e acha a próxima em aberto pelo vencimento", () => {
    const ps = [
      parcela({
        id: "1",
        numero: 1,
        valor_pago: 500,
        paga_em: "2026-11-10",
        vencimento: "2026-11-10",
        valor: 500,
      }),
      parcela({ id: "2", numero: 2, vencimento: "2026-12-01" }),
      parcela({ id: "4", numero: 4, vencimento: "2027-02-10" }),
      parcela({ id: "3", numero: 3, vencimento: "2027-01-10" }),
    ];
    const r = resumoParcelas(ps, hoje);
    expect(r.pago).toBe(500);
    expect(r.pagas).toBe(1);
    expect(r.total).toBe(4);
    expect(r.atrasadas).toBe(1);
    // A atrasada é a mais antiga em aberto, então é a "próxima".
    expect(r.proxima?.id).toBe("2");
  });

  it("total pago soma o valor_pago, não o previsto", () => {
    const r = resumoParcelas(
      [
        parcela({
          id: "1",
          valor: 500,
          valor_pago: 175,
          paga_em: "2026-11-01",
        }),
        parcela({
          id: "2",
          numero: 2,
          valor: 500,
          valor_pago: 1235.14,
          paga_em: "2026-12-01",
        }),
      ],
      hoje,
    );
    expect(r.pago).toBe(1410.14);
    expect(r.pagas).toBe(2);
  });

  it("todas pagas: sem próxima", () => {
    const r = resumoParcelas(
      [parcela({ valor_pago: 500, paga_em: "2026-12-01" })],
      hoje,
    );
    expect(r.proxima).toBeNull();
    expect(r.pagas).toBe(1);
  });
});
