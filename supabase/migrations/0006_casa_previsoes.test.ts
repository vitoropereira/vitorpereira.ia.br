import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Como no teste da 0005: o CI não tem banco, então isto trava o TEXTO. A prova
// de que as permissões resistem é supabase/tests/0006_casa_previsoes_resistencia.sql.
// Este teste cobre o que a resistência não distingue: um grant a mais para
// anon/authenticated/financas_app ainda esbarra na RLS forçada, e o teste no
// banco continua passando.

const root = path.resolve(__dirname, "..");
const normalizar = (sql: string) =>
  sql
    .split("\n")
    .map((linha) => linha.replace(/--.*$/, ""))
    .join("\n")
    .toLowerCase()
    .replace(/\s+/g, " ");
const sql = normalizar(
  readFileSync(path.join(root, "migrations/0006_casa_previsoes.sql"), "utf8"),
);
const resistencia = normalizar(
  readFileSync(
    path.join(root, "tests/0006_casa_previsoes_resistencia.sql"),
    "utf8",
  ),
);

const grants = sql.match(/grant [^;]*;/g) ?? [];

describe("migration 0006_casa_previsoes", () => {
  it("só casa_app e casa_etl recebem grant", () => {
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants) {
      expect(g).toMatch(/ to (casa_app|casa_app, casa_etl);$/);
      expect(g).not.toMatch(/anon|authenticated|financas_app|public/);
    }
  });

  it("casa_app escreve só em recorrencia, parametro, conta_saldo e evento, por coluna", () => {
    const escrita = grants.filter((g) =>
      /^grant (insert|update|delete)/.test(g),
    );
    expect(escrita.length).toBe(6);
    for (const g of escrita) {
      expect(g).toMatch(
        /^grant (insert|update) \([^)]+\) on casa_fin\.(recorrencia|parametro|conta_saldo|evento) to casa_app;$/,
      );
      // colunas de autoridade nunca entram no grant. `fonte` entra no insert
      // do saldo porque a policy prende em 'manual'; no update, nunca.
      expect(g).not.toMatch(/\b(id|contrato_id|chave|criado_em|ativa_em)\b/);
      if (g.startsWith("grant update"))
        expect(g).not.toMatch(/\b(fonte|tipo|data|conta_id|registro_id)\b/);
    }
    expect(sql).not.toMatch(/grant [^;]*delete/);
    expect(sql).not.toMatch(/grant update \([^)]*\) on casa_fin\.evento/);
  });

  it("as policies de escrita prendem a linha: guardar_por_mes, saldo manual, sem contrato", () => {
    expect(sql).toContain(
      "using (chave = 'guardar_por_mes') with check (chave = 'guardar_por_mes')",
    );
    expect(sql).toContain("with check (fonte = 'manual')");
    expect(sql).toContain("with check (contrato_id is null and ativa)");
  });

  it("policy é recriada (drop + create), não pulada quando existe", () => {
    const creates = sql.match(/create policy (\w+)/g) ?? [];
    expect(creates.length).toBe(6);
    for (const c of creates)
      expect(sql).toContain(`drop policy if exists ${c.split(" ")[2]} `);
  });

  it("as views novas são security_invoker e fechadas para public, anon e authenticated", () => {
    const views = sql.match(/create or replace view [^ ]+/g) ?? [];
    const invoker =
      sql.match(
        /create or replace view casa_fin\.\w+ with \(security_invoker = true\)/g,
      ) ?? [];
    expect(views.length).toBe(4);
    expect(invoker.length).toBe(4);
    expect(sql).toMatch(
      /revoke all on [^;]*v_projecao_caixa[^;]* from public, anon, authenticated;/,
    );
  });

  it("não cria função (nada de execute default para revogar), senha nem bypassrls", () => {
    expect(sql).not.toMatch(/create (or replace )?function/);
    expect(sql).not.toContain("security definer");
    expect(sql).not.toContain("password");
    expect(sql).not.toContain("bypassrls");
  });

  it("a resistência cobre os três papéis de fora e termina em rollback", () => {
    for (const p of ["'anon'", "'authenticated'", "'financas_app'"])
      expect(resistencia).toContain(p);
    expect(resistencia.trim().endsWith("rollback;")).toBe(true);
  });
});
