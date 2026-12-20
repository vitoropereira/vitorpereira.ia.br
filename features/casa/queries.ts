import type { Query } from "./db";

// Leituras do Dados financeiros. Toda query é parametrizada; mês e ids chegam
// já validados pela página (ver parametros.ts).

const num = (v: unknown) => (v == null ? null : Number(v));

export type Mes = {
  mes: string; // AAAA-MM
  consumo: number;
  parcial: boolean;
};

export async function listarMeses(q: Query): Promise<Mes[]> {
  const { rows } = await q<{
    mes: string;
    consumo: string;
    faturas: string | null;
  }>(
    `select to_char(m.competencia, 'YYYY-MM') as mes, m.consumo, s.faturas
       from casa_fin.v_cartao_mes m
       left join casa_fin.competencia_status s using (competencia)
      order by m.competencia`,
  );
  return rows.map((r) => ({
    mes: r.mes,
    consumo: Number(r.consumo),
    parcial: r.faturas !== "completo",
  }));
}

export type Kpis = {
  consumo: number;
  aPagar: number;
  encargos: number;
  dividaFutura: number | null;
};

export type Consolidado = {
  atual: Kpis | null;
  anterior: Kpis | null;
  vencimento: string | null;
  faixas: { faixa: number | null; total: number }[];
  categorias: { nome: string; total: number }[];
  comItens: boolean;
};

const primeiroDia = (mes: string) => `${mes}-01`;

export async function lerConsolidado(
  q: Query,
  mes: string,
): Promise<Consolidado> {
  const d = primeiroDia(mes);
  const [kpis, venc, faixas, categorias] = await Promise.all([
    q<Record<string, string | null>>(
      `select to_char(competencia, 'YYYY-MM') as mes, consumo, a_pagar, encargos, divida_futura
         from casa_fin.v_cartao_mes
        where competencia in ($1::date, ($1::date - interval '1 month')::date)`,
      [d],
    ),
    q<{ vencimento: string | null }>(
      `select to_char(min(vencimento), 'YYYY-MM-DD') as vencimento
         from casa_fin.fatura where competencia = $1::date`,
      [d],
    ),
    q<{ faixa: number | null; total: string }>(
      `select essencialidade as faixa, sum(valor) as total
         from casa_fin.v_item where competencia = $1::date and valor > 0
        group by 1`,
      [d],
    ),
    q<{ nome: string; total: string }>(
      `select coalesce(m.nome, c.nome, 'Sem categoria') as nome, sum(i.valor) as total
         from casa_fin.v_item i
         left join casa_fin.categoria c on c.id = i.categoria_id
         left join casa_fin.categoria m on m.id = c.pai_id
        where i.competencia = $1::date and i.valor > 0
        group by 1 order by 2 desc`,
      [d],
    ),
  ]);
  const kpi = (r?: Record<string, string | null>): Kpis | null =>
    r
      ? {
          consumo: Number(r.consumo),
          aPagar: Number(r.a_pagar),
          encargos: Number(r.encargos),
          dividaFutura: num(r.divida_futura),
        }
      : null;
  return {
    atual: kpi(kpis.rows.find((r) => r.mes === mes)),
    anterior: kpi(kpis.rows.find((r) => r.mes !== mes)),
    vencimento: venc.rows[0]?.vencimento ?? null,
    faixas: faixas.rows.map((r) => ({
      faixa: r.faixa == null ? null : Number(r.faixa),
      total: Number(r.total),
    })),
    categorias: categorias.rows.map((r) => ({
      nome: r.nome,
      total: Number(r.total),
    })),
    comItens: faixas.rows.length > 0,
  };
}

export type Fatura = {
  id: string;
  apelido: string;
  papel: string | null;
  totalPagar: number;
  consumo: number;
  vencimento: string;
  limiteTotal: number | null;
  limiteUsado: number | null;
  saldoAberto: number | null;
  granularidade: "itens" | "resumo";
  anterior: number | null;
};

export async function listarFaturas(q: Query, mes: string): Promise<Fatura[]> {
  const { rows } = await q<Record<string, string | null>>(
    `select f.id, cc.apelido, cc.papel, f.total_pagar, f.consumo,
            to_char(f.vencimento, 'YYYY-MM-DD') as vencimento, f.limite_total,
            f.limite_usado, f.saldo_aberto, f.granularidade,
            (select p.total_pagar from casa_fin.fatura p
              where p.cartao_conta_id = f.cartao_conta_id
                and p.competencia = (f.competencia - interval '1 month')::date) as anterior
       from casa_fin.fatura f
       join casa_fin.cartao_conta cc on cc.id = f.cartao_conta_id
      where f.competencia = $1::date
      order by cc.apelido`,
    [primeiroDia(mes)],
  );
  return rows.map((r) => ({
    id: String(r.id),
    apelido: String(r.apelido),
    papel: r.papel,
    totalPagar: Number(r.total_pagar),
    consumo: Number(r.consumo),
    vencimento: String(r.vencimento),
    limiteTotal: num(r.limite_total),
    limiteUsado: num(r.limite_usado),
    saldoAberto: num(r.saldo_aberto),
    granularidade: r.granularidade === "resumo" ? "resumo" : "itens",
    anterior: num(r.anterior),
  }));
}

export type Item = {
  data: string | null;
  descricao: string;
  parcela: string | null;
  categoria: string | null;
  pessoa: string | null;
  faixa: number | null;
  valor: number;
};

export async function listarItens(q: Query, faturaId: string): Promise<Item[]> {
  const { rows } = await q<Record<string, string | number | null>>(
    `select to_char(i.data_compra, 'YYYY-MM-DD') as data, i.descricao, i.parcela_atual,
            i.parcela_total, i.valor, coalesce(m.nome, c.nome) as categoria,
            p.nome as pessoa, i.essencialidade
       from casa_fin.v_item i
       left join casa_fin.categoria c on c.id = i.categoria_id
       left join casa_fin.categoria m on m.id = c.pai_id
       left join casa_fin.pessoa p on p.id = i.pessoa_id
      where i.fatura_id = $1::uuid
      order by i.data_compra nulls last, i.descricao`,
    [faturaId],
  );
  return rows.map((r) => ({
    data: r.data == null ? null : String(r.data),
    descricao: String(r.descricao),
    parcela:
      r.parcela_atual == null ? null : `${r.parcela_atual}/${r.parcela_total}`,
    categoria: r.categoria == null ? null : String(r.categoria),
    pessoa: r.pessoa == null ? null : String(r.pessoa),
    faixa: r.essencialidade == null ? null : Number(r.essencialidade),
    valor: Number(r.valor),
  }));
}
