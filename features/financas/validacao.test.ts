import { describe, expect, it } from "vitest";
import {
  notaNova,
  pagamentoNovo,
  pagarImposto,
  parcelaEdicao,
} from "./validacao";

const ok = {
  numero: "123",
  data_emissao: "2026-12-04",
  valor: "1.234,56",
  aliquota: "0.07",
  observacao: "",
};

describe("notaNova", () => {
  it("aceita vírgula decimal e normaliza observação vazia para null", () => {
    const r = notaNova.parse(ok);
    expect(r.valor).toBe(1234.56);
    expect(r.aliquota).toBe(0.07);
    expect(r.observacao).toBeNull();
  });

  it.each([
    ["1.234,56", 1234.56],
    ["1234.56", 1234.56],
    ["1.234", 1234],
    ["1.234.567", 1234567],
    ["12.5", 12.5],
  ])("lê dinheiro %j como %d", (valor, esperado) => {
    expect(notaNova.parse({ ...ok, valor }).valor).toBe(esperado);
  });

  it("alíquota ausente cai em 7%", () => {
    const sem: Partial<typeof ok> = { ...ok };
    delete sem.aliquota;
    expect(notaNova.parse(sem).aliquota).toBe(0.07);
  });

  it("alíquota em branco cai em 7%, não em zero", () => {
    expect(notaNova.parse({ ...ok, aliquota: "" }).aliquota).toBe(0.07);
    expect(notaNova.parse({ ...ok, aliquota: "0,05" }).aliquota).toBe(0.05);
  });

  it.each(["0", "-5", "abc", ""])("rejeita valor %j", (valor) => {
    expect(notaNova.safeParse({ ...ok, valor }).success).toBe(false);
  });

  it.each(["2026-02-30", "04/12/2026", "", "2026-13-01"])(
    "rejeita data %j",
    (data_emissao) => {
      expect(notaNova.safeParse({ ...ok, data_emissao }).success).toBe(false);
    },
  );

  it("exige o número da NF", () => {
    expect(notaNova.safeParse({ ...ok, numero: "  " }).success).toBe(false);
  });

  it.each(["-0.01", "1.01"])("rejeita alíquota %s", (aliquota) => {
    expect(notaNova.safeParse({ ...ok, aliquota }).success).toBe(false);
  });

  it("aceita os limites 0 e 1", () => {
    expect(notaNova.safeParse({ ...ok, aliquota: "0" }).success).toBe(true);
    expect(notaNova.safeParse({ ...ok, aliquota: "1" }).success).toBe(true);
  });

  it("descarta campos extras, inclusive ator_email", () => {
    const r = notaNova.parse({ ...ok, ator_email: "outro@x.com", extra: 1 });
    expect(r).not.toHaveProperty("ator_email");
    expect(r).not.toHaveProperty("extra");
  });
});

describe("demais formulários", () => {
  const id = "3f1c2b4e-1111-4222-8333-444455556666";

  it("pagar imposto exige id uuid e data válida", () => {
    expect(
      pagarImposto.safeParse({ id, pago_em: "2026-12-04", valor_pago: "93,65" })
        .success,
    ).toBe(true);
    expect(
      pagarImposto.safeParse({
        id: "1",
        pago_em: "2026-12-04",
        valor_pago: "1",
      }).success,
    ).toBe(false);
    expect(
      pagarImposto.safeParse({ id, pago_em: "ontem", valor_pago: "1" }).success,
    ).toBe(false);
  });

  it("pagamento: imposto exige NF; outras origens descartam a NF", () => {
    const base = { pago_em: "2026-12-04", valor: "870,57" };
    expect(
      pagamentoNovo.safeParse({ ...base, origem: "imposto_nf", nota_id: "" })
        .success,
    ).toBe(false);
    expect(
      pagamentoNovo.parse({ ...base, origem: "imposto_nf", nota_id: id }),
    ).toMatchObject({ valor: 870.57, nota_id: id });
    expect(
      pagamentoNovo.parse({ ...base, origem: "dinheiro", nota_id: id }).nota_id,
    ).toBeNull();
    expect(pagamentoNovo.safeParse({ ...base, origem: "pix" }).success).toBe(
      false,
    );
    expect(
      pagamentoNovo.safeParse({ ...base, valor: "0", origem: "acordo" })
        .success,
    ).toBe(false);
  });

  it("parcela: edição valida valor e descarta campo forjado", () => {
    expect(
      parcelaEdicao.safeParse({ id, valor: "0", vencimento: "2026-12-04" })
        .success,
    ).toBe(false);
    const r = parcelaEdicao.parse({
      id,
      valor: "500",
      vencimento: "2026-12-04",
      valor_pago: "1000",
      ator_email: "x@y.com",
    });
    expect(r).not.toHaveProperty("ator_email");
    expect(r).not.toHaveProperty("valor_pago");
  });
});
