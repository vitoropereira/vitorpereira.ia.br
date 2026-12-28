import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// O CI não tem banco: isto trava o TEXTO dos grants. A prova no banco é
// supabase/tests/0008_casa_realizado_ajuste_resistencia.sql.
const sql = readFileSync(
  path.resolve(__dirname, "0008_casa_realizado_ajuste.sql"),
  "utf8",
)
  .replace(/--.*$/gm, "")
  .toLowerCase()
  .replace(/\s+/g, " ");

describe("migration 0008_casa_realizado_ajuste", () => {
  it("casa_app corrige só valor e ativo, sem delete; ninguém de fora recebe grant", () => {
    expect(sql.match(/grant [^;]*;/g)).toEqual([
      "grant select on casa_fin.realizado_ajuste to casa_app;",
      "grant insert (competencia, grupo, categoria_id, valor) on casa_fin.realizado_ajuste to casa_app;",
      "grant update (valor, ativo) on casa_fin.realizado_ajuste to casa_app;",
      "grant select, insert, update, delete on casa_fin.realizado_ajuste to casa_etl;",
    ]);
  });

  it("RLS ligada e forçada; fechada para public, anon e authenticated", () => {
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("force row level security");
    expect(sql).toContain(
      "revoke all on casa_fin.realizado_ajuste from public, anon, authenticated, casa_app;",
    );
  });
});
