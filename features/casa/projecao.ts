import type { Query } from "./db";
import { mesCurto } from "./parametros";

// "Quanto posso gastar" (design #118, Previsões): a conta vem pronta da view
// v_projecao_caixa (0006); aqui só os alertas, que são regra de exibição.

export type MesProjecao = {
  mes: string; // AAAA-MM
  receita: number;
  receitaNaoConfirmada: number;
  contas: number;
  parcelas: number;
  guardar: number;
  livre: number;
  livreSemIncerta: number;
};

export type Regra = { ativa: boolean; parametros: Record<string, unknown> };

export type Projecao = {
  meses: MesProjecao[];
  costume: number | null; // média do variável dos últimos meses
  costumeMeses: number;
  regras: Partial<Record<TipoAlerta, Regra>>;
};

export type TipoAlerta =
  | "contas_acima_receita"
  | "meses_apertados"
  | "receita_nao_confirmada"
  | "parcelas_acima_pct_receita";

export type Alerta = {
  tipo: TipoAlerta;
  tom: "grave" | "atencao" | "info";
  titulo: string;
  texto: string;
};

const TIPOS: TipoAlerta[] = [
  "contas_acima_receita",
  "meses_apertados",
  "receita_nao_confirmada",
  "parcelas_acima_pct_receita",
];

export async function lerProjecao(q: Query): Promise<Projecao> {
  const p = await q<Record<string, string>>(
    `select to_char(competencia, 'YYYY-MM') as mes, receita, receita_nao_confirmada,
            contas, parcelas, guardar, livre, livre_sem_incerta
       from casa_fin.v_projecao_caixa order by competencia`,
  );
  const c = await q<{ costume: string | null; meses: number }>(
    `select costume, meses from casa_fin.v_gasto_costume`,
  );
  const r = await q<{
    tipo: TipoAlerta;
    ativa: boolean;
    parametros: Record<string, unknown>;
  }>(
    `select tipo, ativa, parametros from casa_fin.alerta_regra where tipo = any($1)`,
    [TIPOS],
  );
  return {
    meses: p.rows.map((m) => ({
      mes: m.mes,
      receita: Number(m.receita),
      receitaNaoConfirmada: Number(m.receita_nao_confirmada),
      contas: Number(m.contas),
      parcelas: Number(m.parcelas),
      guardar: Number(m.guardar),
      livre: Number(m.livre),
      livreSemIncerta: Number(m.livre_sem_incerta),
    })),
    costume: c.rows[0]?.costume == null ? null : Number(c.rows[0].costume),
    costumeMeses: c.rows[0]?.meses ?? 0,
    regras: Object.fromEntries(
      r.rows.map((x) => [x.tipo, { ativa: x.ativa, parametros: x.parametros }]),
    ),
  };
}

const brl = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    n,
  );
const pct = (n: number) =>
  `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const maisMeses = (n: number) =>
  n > 0 ? ` Acontece em mais ${n} ${n === 1 ? "mês" : "meses"}.` : "";

// Verde se o livre cobre o costume, laranja se não cobre, vermelho se negativo.
export function tomDoLivre(livre: number, costume: number | null) {
  if (livre < 0) return "negativo" as const;
  if (costume != null && livre < costume) return "curto" as const;
  return "cobre" as const;
}

export function calcularAlertas(p: Projecao): Alerta[] {
  const ativa = (t: TipoAlerta) => p.regras[t]?.ativa ?? true;
  const total = p.meses.length;
  const out: Alerta[] = [];

  // Sem receita lançada, todo mês "passa da receita": a tela pede a receita
  // em vez de acender alerta.
  const comReceita = p.meses.filter((m) => m.receita > 0);

  if (ativa("contas_acima_receita")) {
    const acima = comReceita.filter((m) => m.contas + m.parcelas > m.receita);
    if (acima.length) {
      const m = acima[0];
      out.push({
        tipo: "contas_acima_receita",
        tom: "grave",
        titulo: `${mesCurto(m.mes)}: contas e parcelas passam da receita`,
        texto: `Faltam ${brl(m.contas + m.parcelas - m.receita)} só para os compromissos.${maisMeses(acima.length - 1)}`,
      });
    }
  }

  if (ativa("meses_apertados") && p.costume != null && comReceita.length) {
    const curtos = p.meses.filter((m) => m.livre < p.costume!);
    if (curtos.length) {
      const pior = curtos.reduce((a, b) => (b.livre < a.livre ? b : a));
      out.push({
        tipo: "meses_apertados",
        tom: "atencao",
        titulo: `Em ${curtos.length} de ${total} meses sobra menos que o seu gasto de costume`,
        texto:
          `Nos últimos ${p.costumeMeses} meses o gasto variável foi ${brl(p.costume)} por mês. ` +
          `O mês mais apertado é ${mesCurto(pior.mes)}, com ${brl(pior.livre)} livres: ` +
          `${brl(p.costume - pior.livre)} a menos.`,
      });
    }
  }

  if (ativa("receita_nao_confirmada")) {
    const incertos = p.meses.filter((m) => m.receitaNaoConfirmada > 0);
    if (incertos.length) {
      const m = incertos[0];
      out.push({
        tipo: "receita_nao_confirmada",
        tom: "atencao",
        titulo: `${mesCurto(m.mes)} conta com receita não confirmada`,
        texto: `${brl(m.receitaNaoConfirmada)} ainda a confirmar. Sem ela, o livre do mês cai para ${brl(m.livreSemIncerta)}.${maisMeses(incertos.length - 1)}`,
      });
    }
  }

  if (ativa("parcelas_acima_pct_receita")) {
    const limite = Number(
      p.regras.parcelas_acima_pct_receita?.parametros.limite_pct ?? 10,
    );
    const acima = comReceita
      .map((m) => ({ m, pct: (m.parcelas / m.receita) * 100 }))
      .filter((x) => x.pct > limite);
    if (acima.length) {
      const pior = acima.reduce((a, b) => (b.pct > a.pct ? b : a));
      out.push({
        tipo: "parcelas_acima_pct_receita",
        tom: "info",
        titulo: `${mesCurto(pior.m.mes)}: parcelas de cartão levam ${pct(pior.pct)} da receita`,
        texto: `${brl(pior.m.parcelas)} já contratados antes de qualquer compra nova.${maisMeses(acima.length - 1)}`,
      });
    }
  }

  return out;
}
