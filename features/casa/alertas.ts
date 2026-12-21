import { brl } from "@/features/financas/components/formato";
import type { Query } from "./db";
import { mesCurto } from "./parametros";
import {
  conciliar,
  lerOrcamento,
  mesAtual,
  montarMes,
  type Grupo,
  type Linha,
  type Situacao,
  chaveLinha,
} from "./orcamento";

// Alertas enxutos (P9): calculados na leitura, sobre o mês corrente e a
// projeção. Nada é gravado; o alerta some quando a situação se resolve.

export type Alerta = { nivel: "urgente" | "atencao"; texto: string };

export type PiorMes = { mes: string; livre: number } | null;

const AVISO_PCT = 0.8;

export function alertas(
  linhas: Linha[],
  situacoes: Record<string, Situacao>,
  pior: PiorMes,
): Alerta[] {
  const out: Alerta[] = [];
  for (const l of linhas) {
    if (situacoes[chaveLinha(l)]?.status !== "atrasado") continue;
    out.push({
      nivel: "urgente",
      texto:
        l.grupo === "entrada" || l.grupo === "excecao_entrada"
          ? `**${l.descricao}** ainda não chegou (${brl(l.previsto)}).`
          : `**${l.descricao}** ainda não foi paga (${brl(l.previsto)}).`,
    });
  }
  for (const l of linhas) {
    if (l.grupo !== "variavel" || l.realizado == null || l.previsto <= 0)
      continue;
    if (l.realizado > l.previsto)
      out.push({
        nivel: "urgente",
        texto: `**${l.descricao}** passou do teto: ${brl(l.realizado)} de ${brl(l.previsto)}.`,
      });
    else if (l.realizado >= l.previsto * AVISO_PCT)
      out.push({
        nivel: "atencao",
        texto: `**${l.descricao}** já usou ${Math.floor((l.realizado / l.previsto) * 100)}% do teto (${brl(l.realizado)} de ${brl(l.previsto)}).`,
      });
  }
  if (pior)
    out.push({
      nivel: "atencao",
      texto: `Em **${mesCurto(pior.mes)}** o previsto não fecha: faltam ${brl(-pior.livre)}.`,
    });
  return out;
}

export async function lerAlertas(q: Query, atual = mesAtual()) {
  const o = await lerOrcamento(q, atual, atual);
  // Pior sobra prevista dos meses seguintes, pela mesma conta da tela.
  const { rows } = await q<{
    mes: string;
    grupo: Grupo;
    previsto: string;
    realizado: string | null;
    certeza: Linha["certeza"];
  }>(
    `select to_char(competencia, 'YYYY-MM') as mes, grupo, previsto, realizado, certeza
       from casa_fin.v_orcamento_linha
      where competencia > to_date($1, 'YYYY-MM')`,
    [o.mes],
  );
  const par = await q<{ valor: string | null }>(
    `select valor #>> '{}' as valor from casa_fin.parametro where chave = 'guardar_por_mes'`,
  );
  const guardar = Number(par.rows[0]?.valor ?? 0);
  const porMes = new Map<string, Linha[]>();
  for (const r of rows)
    porMes.set(r.mes, [
      ...(porMes.get(r.mes) ?? []),
      {
        grupo: r.grupo,
        categoriaId: null,
        recorrenciaId: null,
        descricao: "",
        previsto: Number(r.previsto),
        sugerido: null,
        certeza: r.certeza,
        editado: false,
        realizado: r.realizado == null ? null : Number(r.realizado),
      },
    ]);
  let pior: PiorMes = null;
  for (const [mes, ls] of porMes) {
    const livre = montarMes(ls, guardar).sobra.previsto;
    if (livre < 0 && (!pior || livre < pior.livre)) pior = { mes, livre };
  }
  return alertas(o.linhas, conciliar(o.mes, o.linhas, o.base), pior);
}
