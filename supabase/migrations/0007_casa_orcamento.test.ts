import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Como nos testes da 0005 e da 0006: o CI não tem banco, então isto trava o
// TEXTO. A prova de que as permissões resistem e de que as contas batem é
// supabase/tests/0007_casa_orcamento_resistencia.sql. Este teste cobre o que a
// resistência não distingue: um grant a mais para anon/authenticated/
// financas_app ainda esbarra na RLS forçada, e o teste no banco continua passando.

const root = path.resolve(__dirname, "..");
const normalizar = (sql: string) =>
  sql
    .split("\n")
    .map((linha) => linha.replace(/--.*$/, ""))
    .join("\n")
    .toLowerCase()
    .replace(/\s+/g, " ");
const sql = normalizar(
  readFileSync(path.join(root, "migrations/0007_casa_orcamento.sql"), "utf8"),
);
const resistencia = normalizar(
  readFileSync(
    path.join(root, "tests/0007_casa_orcamento_resistencia.sql"),
    "utf8",
  ),
);

const grants = sql.match(/grant [^;]*;/g) ?? [];

describe("migration 0007_casa_orcamento", () => {
  it("só casa_app e casa_etl recebem grant", () => {
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants) {
      expect(g).toMatch(/ to (casa_app|casa_app, casa_etl);$/);
      expect(g).not.toMatch(/anon|authenticated|financas_app|public/);
    }
  });

  it("casa_app escreve só o teto de orcamento, por coluna e sem delete", () => {
    const escrita = grants.filter((g) =>
      /^grant (insert|update|delete)/.test(g),
    );
    expect(escrita).toEqual([
      "grant insert (competencia, categoria_id, teto) on casa_fin.orcamento to casa_app;",
      "grant update (teto) on casa_fin.orcamento to casa_app;",
    ]);
    expect(sql).not.toMatch(/grant [^;]*delete/);
    expect(sql).not.toMatch(
      /faixa_essencialidade[^;]*\) on casa_fin\.orcamento to/,
    );
  });

  it("as policies prendem o teto à categoria, nunca à faixa de essencialidade", () => {
    expect(sql).toContain(
      "for insert to casa_app with check (categoria_id is not null and faixa_essencialidade is null)",
    );
    expect(sql).toContain(
      "for update to casa_app using (categoria_id is not null and faixa_essencialidade is null) with check (categoria_id is not null and faixa_essencialidade is null)",
    );
  });

  it("policy é recriada (drop + create), não pulada quando existe", () => {
    const creates = sql.match(/create policy (\w+)/g) ?? [];
    expect(creates.length).toBe(2);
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
    for (const v of views) {
      const nome = v.split(" ").pop() ?? "";
      expect(sql).toMatch(
        new RegExp(
          `revoke all on [^;]*${nome.replace(".", "\\.")}[^;]* from public, anon, authenticated;`,
        ),
      );
    }
  });

  it("não cria função, senha nem bypassrls; parâmetro novo não sobrescreve o existente", () => {
    expect(sql).not.toMatch(/create (or replace )?function/);
    expect(sql).not.toContain("security definer");
    expect(sql).not.toContain("password");
    expect(sql).not.toContain("bypassrls");
    expect(sql).toMatch(
      /'fixa_tolerancia_pct'[^;]*on conflict \(chave\) do nothing;/,
    );
  });

  it("a resistência cobre os três papéis de fora e termina em rollback", () => {
    for (const p of ["'anon'", "'authenticated'", "'financas_app'"])
      expect(resistencia).toContain(p);
    expect(resistencia.trim().endsWith("rollback;")).toBe(true);
  });
});
