import type { Query } from "./db";
import type {
  CategoriaAnterior,
  FaturaMes,
  ItemMes,
  Texto,
  Tom,
} from "./relatorio";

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

const primeiroDia = (mes: string) => `${mes}-01`;

// Tudo que o relatório do mês (consolidado e fichas) usa, numa leitura: as
// faturas do mês e do anterior, os itens do mês com categoria-mãe e sub,
// o consumo do mês anterior por cartão e categoria, e os textos do relatório.
export type DadosMes = {
  faturas: FaturaMes[];
  anteriores: FaturaMes[];
  itens: ItemMes[];
  categoriasAnteriores: CategoriaAnterior[];
  textos: Texto[];
};

export async function lerMes(
  q: Query,
  mes: string,
  mesAnterior: string,
): Promise<DadosMes> {
  const d = primeiroDia(mes);
  const [faturas, itens, anteriores, textos] = await Promise.all([
    q<Record<string, string | null>>(
      `select f.id, f.cartao_conta_id, cc.apelido, cc.papel,
              to_char(cc.papel_desde, 'YYYY-MM-DD') as papel_desde,
              to_char(f.competencia, 'YYYY-MM') as mes,
              to_char(f.vencimento, 'YYYY-MM-DD') as vencimento, f.total_pagar, f.consumo,
              f.juros, f.multa, f.limite_total, f.limite_usado, f.saldo_aberto
         from casa_fin.fatura f
         join casa_fin.cartao_conta cc on cc.id = f.cartao_conta_id
        where f.competencia in ($1::date, $2::date)
        order by cc.apelido`,
      [d, primeiroDia(mesAnterior)],
    ),
    q<Record<string, string | number | null>>(
      `select i.fatura_id, to_char(i.data_compra, 'YYYY-MM-DD') as data, i.descricao,
              i.parcela_atual, i.parcela_total, i.valor, coalesce(m.nome, c.nome) as mae,
              case when m.id is not null then c.nome end as sub, p.nome as pessoa,
              i.centro_custo, ca.final, i.pista, i.essencialidade
         from casa_fin.v_item i
         left join casa_fin.categoria c on c.id = i.categoria_id
         left join casa_fin.categoria m on m.id = c.pai_id
         left join casa_fin.pessoa p on p.id = i.pessoa_id
         left join casa_fin.cartao ca on ca.id = i.cartao_id
        where i.competencia = $1::date
        order by i.data_compra nulls last, i.descricao`,
      [d],
    ),
    q<{ cartao_conta_id: string; mae: string | null; total: string }>(
      `select i.cartao_conta_id, coalesce(m.nome, c.nome) as mae, sum(i.valor) as total
         from casa_fin.v_item i
         left join casa_fin.categoria c on c.id = i.categoria_id
         left join casa_fin.categoria m on m.id = c.pai_id
        where i.competencia = $1::date and i.valor > 0
        group by 1, 2`,
      [primeiroDia(mesAnterior)],
    ),
    q<Record<string, string | null>>(
      `select escopo, fatura_id, tipo, tom, titulo, valor_rotulo, corpo_md
         from casa_fin.insight
        where competencia = $1::date
        order by escopo, tipo, ordem`,
      [d],
    ),
  ]);
  const fatura = (
    r: Record<string, string | null>,
  ): FaturaMes & { mes: string } => ({
    id: String(r.id),
    cartaoContaId: String(r.cartao_conta_id),
    apelido: String(r.apelido),
    papel: r.papel,
    papelDesde: r.papel_desde,
    vencimento: String(r.vencimento),
    totalPagar: Number(r.total_pagar),
    consumo: Number(r.consumo),
    juros: Number(r.juros),
    multa: Number(r.multa),
    limiteTotal: num(r.limite_total),
    limiteUsado: num(r.limite_usado),
    saldoAberto: num(r.saldo_aberto),
    mes: String(r.mes),
  });
  const todas = faturas.rows.map(fatura);
  const tom = (t: string | null): Tom =>
    t === "alerta" || t === "positivo" ? t : "neutro";
  return {
    faturas: todas.filter((f) => f.mes === mes),
    anteriores: todas.filter((f) => f.mes !== mes),
    itens: itens.rows.map((r) => ({
      faturaId: String(r.fatura_id),
      data: r.data == null ? null : String(r.data),
      descricao: String(r.descricao),
      parcelaAtual: num(r.parcela_atual),
      parcelaTotal: num(r.parcela_total),
      valor: Number(r.valor),
      mae: r.mae == null ? null : String(r.mae),
      sub: r.sub == null ? null : String(r.sub),
      pessoa: r.pessoa == null ? null : String(r.pessoa),
      centroCusto: r.centro_custo == null ? null : String(r.centro_custo),
      final: r.final == null ? null : String(r.final),
      pista: r.pista == null ? null : String(r.pista),
      faixa: num(r.essencialidade),
    })),
    categoriasAnteriores: anteriores.rows.map((r) => ({
      cartaoContaId: r.cartao_conta_id,
      mae: r.mae,
      total: Number(r.total),
    })),
    textos: textos.rows.map((r) => ({
      escopo: r.escopo === "fatura" ? "fatura" : "consolidado",
      faturaId: r.fatura_id,
      tipo: String(r.tipo),
      tom: tom(r.tom),
      titulo: r.titulo,
      valorRotulo: r.valor_rotulo,
      corpo: String(r.corpo_md),
    })),
  };
}
