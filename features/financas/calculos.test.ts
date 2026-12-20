import { describe, expect, it } from "vitest";
import {
  distribuir,
  resumoParcelas,
  statusNota,
  statusParcela,
  totaisNotas,
  type Nota,
  type Pagamento,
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
  valor: 1000,
  vencimento: "2026-12-10",
  observacao: null,
  ...o,
});

const pag = (o: Partial<Pagamento> = {}): Pagamento => ({
  id: "g1",
  pago_em: "2026-01-01",
  valor: 1000,
  origem: "dinheiro",
  nota_id: null,
  nota_numero: null,
  observacao: null,
  cancelado_em: null,
  ...o,
});

const tres = [
  parcela({ id: "1", numero: 1, vencimento: "2026-10-01" }),
  parcela({ id: "2", numero: 2, vencimento: "2026-11-01" }),
  parcela({ id: "3", numero: 3, vencimento: "2027-01-01" }),
];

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

describe("distribuir (cascata)", () => {
  it("menos que o valor não quita: fica o que falta", () => {
    const d = distribuir(tres, [pag({ valor: 870.57 })]);
    expect(d.parcelas[0]).toMatchObject({ recebido: 870.57, falta: 129.43 });
    expect(d.parcelas[1]).toMatchObject({ recebido: 0, falta: 1000 });
  });

  it("o próximo pagamento completa a parcela e a sobra vai pra seguinte, com a origem de cada pedaço", () => {
    const d = distribuir(tres, [
      pag({ id: "a", valor: 870.57, origem: "imposto_nf", nota_numero: "X" }),
      pag({
        id: "b",
        pago_em: "2026-02-01",
        valor: 735,
        origem: "imposto_nf",
        nota_numero: "Y",
      }),
    ]);
    const [p1, p2] = d.parcelas;
    expect(p1.falta).toBe(0);
    expect(p1.pedacos.map((x) => [x.pagamento.id, x.valor])).toEqual([
      ["a", 870.57],
      ["b", 129.43],
    ]);
    expect(p2.pedacos.map((x) => [x.pagamento.id, x.valor])).toEqual([
      ["b", 605.57],
    ]);
    expect(p2.falta).toBe(394.43);
  });

  it("um pagamento grande quita várias parcelas", () => {
    const d = distribuir(tres, [pag({ valor: 2500 })]);
    expect(d.parcelas.map((p) => p.falta)).toEqual([0, 0, 500]);
  });

  it("ordena por data do pagamento, não pela ordem da lista", () => {
    const d = distribuir(tres, [
      pag({ id: "novo", pago_em: "2026-03-01", valor: 300 }),
      pag({ id: "velho", pago_em: "2026-01-01", valor: 900 }),
    ]);
    expect(d.parcelas[0].pedacos.map((x) => x.pagamento.id)).toEqual([
      "velho",
      "novo",
    ]);
  });

  it("pagamento cancelado não conta", () => {
    const d = distribuir(tres, [pag({ cancelado_em: "2026-12-01 10:00" })]);
    expect(d.parcelas[0].recebido).toBe(0);
  });

  it("centavos não se perdem: soma recebida + sobra = soma lançada", () => {
    const valores = [0.1, 0.2, 333.33, 999.99, 1235.14, 1.01];
    const d = distribuir(
      tres,
      valores.map((valor, i) => pag({ id: String(i), valor })),
    );
    const recebido = d.parcelas.reduce(
      (s, p) => s + Math.round(p.recebido * 100),
      0,
    );
    expect(recebido + Math.round(d.sobra * 100)).toBe(
      valores.reduce((s, v) => s + Math.round(v * 100), 0),
    );
  });

  it("acordo quita parcelas inteiras: pula a parcela começada, e o resto a completa depois", () => {
    const quatro = [
      ...tres,
      parcela({ id: "4", numero: 4, vencimento: "2027-02-01" }),
    ];
    const d = distribuir(quatro, [
      pag({ id: "din", pago_em: "2026-02-01", valor: 360.16 }),
      pag({ id: "ac1", pago_em: "2026-02-24", origem: "acordo" }),
      pag({ id: "ac2", pago_em: "2026-02-24", origem: "acordo" }),
      pag({
        id: "nf",
        pago_em: "2026-03-28",
        valor: 870.57,
        origem: "imposto_nf",
      }),
    ]);
    const ids = d.parcelas.map((p) =>
      p.pedacos.map((x) => [x.pagamento.id, x.valor]),
    );
    expect(ids).toEqual([
      [
        ["din", 360.16],
        ["nf", 639.84],
      ],
      [["ac1", 1000]],
      [["ac2", 1000]],
      [["nf", 230.73]],
    ]);
  });

  it("recebido além de todas as parcelas vira sobra", () => {
    const d = distribuir(tres, [pag({ valor: 3200 })]);
    expect(d.sobra).toBe(200);
  });
});

describe("statusParcela", () => {
  const st = (pagamentos: Pagamento[], i = 0) =>
    statusParcela(distribuir(tres, pagamentos).parcelas[i], hoje);

  it("só é PAGA com o valor inteiro", () => {
    expect(st([pag({ valor: 1000 })])).toBe("PAGA");
    expect(st([pag({ valor: 999.99 })])).toBe("ATRASADA");
  });

  it("vencida e aberta é ATRASADA", () => {
    expect(st([], 1)).toBe("ATRASADA");
  });

  it("não vencida com parte recebida é PARCIAL", () => {
    expect(st([pag({ valor: 2100 })], 2)).toBe("PARCIAL");
  });

  it("não vencida sem nada é A VENCER", () => {
    expect(st([], 2)).toBe("A VENCER");
  });

  it("vence hoje ainda não é ATRASADA", () => {
    const d = distribuir([parcela({ vencimento: "2026-12-04" })], []);
    expect(statusParcela(d.parcelas[0], hoje)).toBe("A VENCER");
  });
});

describe("resumoParcelas", () => {
  it("lista vazia não tem próxima", () => {
    expect(resumoParcelas(distribuir([], []), hoje)).toEqual({
      pago: 0,
      pagas: 0,
      total: 0,
      proxima: null,
      atrasadas: 0,
      sobra: 0,
    });
  });

  it("pago soma o recebido (inclusive parcial); próxima é a primeira não quitada", () => {
    const r = resumoParcelas(distribuir(tres, [pag({ valor: 1410.14 })]), hoje);
    expect(r.pago).toBe(1410.14);
    expect(r.pagas).toBe(1);
    expect(r.total).toBe(3);
    expect(r.atrasadas).toBe(1);
    expect(r.proxima?.id).toBe("2");
  });

  it("todas pagas: sem próxima", () => {
    const r = resumoParcelas(distribuir(tres, [pag({ valor: 3000 })]), hoje);
    expect(r.proxima).toBeNull();
    expect(r.pagas).toBe(3);
  });
});
