import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// O CI não tem banco: este teste só trava o TEXTO do SQL. A prova real de que
// as permissões resistem é supabase/tests/0005_casa_financeiro_resistencia.sql,
// rodado depois de aplicar a migration.

const root = path.resolve(__dirname, "..");
const ler = (rel: string) => readFileSync(path.join(root, rel), "utf8");

// Sem comentário de linha, minúsculo e com espaço normalizado.
const normalizar = (sql: string) =>
  sql
    .split("\n")
    .map((linha) => linha.replace(/--.*$/, ""))
    .join("\n")
    .toLowerCase()
    .replace(/\s+/g, " ");

const sql = normalizar(ler("migrations/0005_casa_financeiro.sql"));
const resistencia = normalizar(
  ler("tests/0005_casa_financeiro_resistencia.sql"),
);

const tabelas = [
  ...sql.matchAll(/create table if not exists casa_fin\.(\w+)/g),
].map((m) => m[1]);
const listaRls = sql.match(/foreach t in array array\[([^\]]*)\]/)?.[1] ?? "";

describe("migration 0005_casa_financeiro", () => {
  it("cria as tabelas no schema casa_fin, nunca em public", () => {
    expect(tabelas.length).toBeGreaterThanOrEqual(35);
    expect(sql).not.toMatch(/create table (if not exists )?public\./);
  });

  it("não cria tabela nem índice sem if not exists", () => {
    expect(sql).not.toMatch(/create table (?!if not exists)/);
    expect(sql).not.toMatch(/create (unique )?index (?!if not exists)/);
  });

  it("toda tabela entra no laço que liga e força a RLS", () => {
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("force row level security");
    for (const t of tabelas) expect(listaRls).toContain(`'${t}'`);
  });

  it("fecha o schema para public, anon e authenticated", () => {
    expect(sql).toContain(
      "revoke all on schema casa_fin from public, anon, authenticated;",
    );
    expect(sql).toContain(
      "revoke all on all tables in schema casa_fin from public, anon, authenticated;",
    );
  });

  it("casa_app só recebe usage no schema e select (fase 1)", () => {
    const grants = sql.match(/grant [^;]*casa_app[^;]*;/g) ?? [];
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants)
      expect(g).toMatch(
        /^grant (usage on schema casa_fin|select on all tables)/,
      );
  });

  it("financas_app (login do sócio do acordo) não recebe nada", () => {
    expect(sql).not.toMatch(/grant [^;]*financas_app/);
    expect(resistencia).toContain("financas_app");
  });

  it("toda view usa security_invoker", () => {
    const todas = sql.match(/create or replace view /g) ?? [];
    const invoker =
      sql.match(
        /create or replace view casa_fin\.\w+ with \(security_invoker = true\)/g,
      ) ?? [];
    expect(todas.length).toBeGreaterThan(0);
    expect(invoker.length).toBe(todas.length);
  });

  it("não tem senha nem bypassrls", () => {
    expect(sql).not.toContain("password");
    expect(sql).not.toContain("bypassrls");
  });

  it("reserva mínima nasce em zero", () => {
    expect(sql).toContain("('reserva_minima', '0'");
  });

  it("cobre a tela de Previsões: guardar por mês, horizonte 6 e recorrência sem dia", () => {
    expect(sql).toContain("('guardar_por_mes', '0'");
    expect(sql).toContain("('horizonte_meses', '6'");
    expect(sql).toMatch(/dia_do_mes smallint check/);
  });

  it("todo tipo de alerta aceito pela regra nasce semeado", () => {
    const aceitos =
      sql
        .match(
          /alerta_regra \( tipo text primary key check \(tipo in \(([^)]*)\)/,
        )?.[1]
        .match(/'\w+'/g) ?? [];
    const semeados =
      sql
        .match(
          /insert into casa_fin\.alerta_regra \(tipo, parametros\) values ([^;]*);/,
        )?.[1]
        .match(/\('\w+'/g)
        ?.map((t) => t.slice(1)) ?? [];
    expect(aceitos.length).toBe(17);
    expect([...semeados].sort()).toEqual([...aceitos].sort());
    for (const t of [
      "'contas_acima_receita'",
      "'meses_apertados'",
      "'receita_nao_confirmada'",
      "'parcelas_acima_pct_receita'",
    ])
      expect(aceitos).toContain(t);
  });

  it("trava de sinal: barra receita negativa e aceita despesa positiva (estorno)", () => {
    expect(sql).toContain("check (not (fluxo = 'receita' and valor < 0))");
    expect(sql).not.toContain("fluxo = 'despesa' and valor > 0");
  });

  it("o teste de resistência termina em rollback", () => {
    expect(resistencia.trim().endsWith("rollback;")).toBe(true);
  });
});
