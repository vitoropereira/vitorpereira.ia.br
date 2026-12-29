import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mesAnterior } from "@/features/casa/parametros";

// O CI não tem banco: isto trava o TEXTO. A conta é provada no banco por
// supabase/tests/0010_casa_cartao_por_pagamento_resistencia.sql.
const sql = readFileSync(
  path.resolve(__dirname, "0010_casa_cartao_por_pagamento.sql"),
  "utf8",
)
  .replace(/--.*$/gm, "")
  .toLowerCase()
  .replace(/\s+/g, " ")
  .trim();

describe("migration 0010_casa_cartao_por_pagamento", () => {
  it("só troca as três views, todas security_invoker; nada grava ou apaga", () => {
    const comandos = sql.split(";").filter((c) => c.trim());
    expect(comandos).toHaveLength(3);
    for (const c of comandos)
      expect(c.trim()).toMatch(
        /^create or replace view casa_fin\.v_orcamento_(mes|variavel|linha) with \(security_invoker = true\) as /,
      );
  });

  it("compra do cartão fica fora das variáveis: contaria duas vezes", () => {
    const variavel = sql.slice(
      sql.indexOf("v_orcamento_variavel with"),
      sql.indexOf("v_orcamento_linha with"),
    );
    expect(variavel).not.toContain("v_item");
  });

  it("o link do cartão vai para o mês de consumo, virando o ano", () => {
    expect(mesAnterior("2027-01")).toBe("2026-12");
    expect(mesAnterior("2026-10")).toBe("2026-09");
  });
});
