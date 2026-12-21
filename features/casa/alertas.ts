import { brl } from "@/features/financas/components/formato";
import type { Query } from "./db";
import { mesCurto } from "./parametros";
import { lerGuardar } from "./previsoes";
import {
  conciliar,
  lerBaseConciliacao,
  lerOrcamento,
  montarMes,
  type DadosOrcamento,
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

// Alertas do mês corrente a partir do orçamento já lido; só relê a base da
// conciliação quando a tela está em outro mês.
export async function alertasDe(
  q: Query,
  o: DadosOrcamento,
  guardar: number,
): Promise<Alerta[]> {
  // Pior sobra prevista dos meses seguintes, pela mesma conta da tela.
  let pior: PiorMes = null;
  for (const [mes, ls] of Object.entries(o.linhasPorMes)) {
    if (mes <= o.atual) continue;
    const livre = montarMes(ls, guardar).sobra.previsto;
    if (livre < 0 && (!pior || livre < pior.livre)) pior = { mes, livre };
  }
  const linhas = o.linhasPorMes[o.atual] ?? [];
  const base =
    o.mes === o.atual ? o.base : await lerBaseConciliacao(q, o.atual);
  return alertas(linhas, conciliar(o.atual, linhas, base), pior);
}

// Para o selo do /admin, que não tem o orçamento em mãos.
export async function lerAlertas(q: Query): Promise<Alerta[]> {
  const [o, guardar] = await Promise.all([
    lerOrcamento(q, undefined),
    lerGuardar(q),
  ]);
  return alertasDe(q, o, guardar);
}
