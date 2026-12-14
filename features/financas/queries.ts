import type { Nota, Pagamento, Parcela } from "./calculos";
import type { Query } from "./db";

// SQL do controle financeiro. `date` sai como texto (to_char) porque o `pg`
// converte `date` em Date no fuso do servidor, o que desloca o dia; `numeric`
// vem como string e vira number aqui.

const NOTA_COLS = `id, numero, to_char(data_emissao, 'YYYY-MM-DD') as data_emissao,
  valor, aliquota, imposto_pago, to_char(imposto_pago_em, 'YYYY-MM-DD') as imposto_pago_em,
  cancelada_em::text as cancelada_em, observacao`;

// valor_pago/paga_em ficaram na tabela só como histórico (0004): o pago agora
// vem da cascata dos pagamentos.
const PARCELA_COLS = `id, numero, valor, to_char(vencimento, 'YYYY-MM-DD') as vencimento,
  observacao`;

// `g` = pagamento, `n` = nota de origem (só quando origem = imposto_nf).
const PAGAMENTO_COLS = `g.id, to_char(g.pago_em, 'YYYY-MM-DD') as pago_em, g.valor,
  g.origem, g.nota_id, n.numero as nota_numero, g.observacao,
  g.cancelado_em::text as cancelado_em`;

type Cru = Record<string, unknown>;

const num = (v: unknown) => Number(v);
const numOuNulo = (v: unknown) =>
  v === null || v === undefined ? null : Number(v);

const paraNota = (r: Cru): Nota => ({
  ...(r as unknown as Nota),
  valor: num(r.valor),
  aliquota: num(r.aliquota),
  imposto_pago: numOuNulo(r.imposto_pago),
});

const paraParcela = (r: Cru): Parcela => ({
  ...(r as unknown as Parcela),
  numero: num(r.numero),
  valor: num(r.valor),
});

const paraPagamento = (r: Cru): Pagamento => ({
  ...(r as unknown as Pagamento),
  valor: num(r.valor),
});

export async function listarNotas(q: Query): Promise<Nota[]> {
  const { rows } = await q<Cru>(
    `select ${NOTA_COLS} from public.vitor_fin_notas order by data_emissao desc, numero desc`,
  );
  return rows.map(paraNota);
}

export async function listarParcelas(q: Query): Promise<Parcela[]> {
  const { rows } = await q<Cru>(
    `select ${PARCELA_COLS} from public.vitor_fin_parcelas order by numero`,
  );
  return rows.map(paraParcela);
}

// Ordem da cascata: data do pagamento e, no mesmo dia, ordem de lançamento.
export async function listarPagamentos(q: Query): Promise<Pagamento[]> {
  const { rows } = await q<Cru>(
    `select ${PAGAMENTO_COLS} from public.vitor_fin_pagamentos g
       left join public.vitor_fin_notas n on n.id = g.nota_id
      order by g.pago_em, g.created_at`,
  );
  return rows.map(paraPagamento);
}

export async function buscarPagamento(
  q: Query,
  id: string,
): Promise<Pagamento | null> {
  const { rows } = await q<Cru>(
    `select ${PAGAMENTO_COLS} from public.vitor_fin_pagamentos g
       left join public.vitor_fin_notas n on n.id = g.nota_id
      where g.id = $1`,
    [id],
  );
  return rows[0] ? paraPagamento(rows[0]) : null;
}

export async function inserirPagamento(
  q: Query,
  p: Pick<Pagamento, "pago_em" | "valor" | "origem" | "nota_id" | "observacao">,
): Promise<Pagamento> {
  const { rows } = await q<Cru>(
    `with g as (
       insert into public.vitor_fin_pagamentos (pago_em, valor, origem, nota_id, observacao)
         values ($1, $2, $3, $4, $5) returning *)
     select ${PAGAMENTO_COLS} from g left join public.vitor_fin_notas n on n.id = g.nota_id`,
    [p.pago_em, p.valor, p.origem, p.nota_id, p.observacao],
  );
  return paraPagamento(rows[0]);
}

export async function marcarPagamentoCancelado(
  q: Query,
  id: string,
): Promise<Pagamento | null> {
  const { rows } = await q<Cru>(
    `with g as (
       update public.vitor_fin_pagamentos set cancelado_em = now()
        where id = $1 and cancelado_em is null returning *)
     select ${PAGAMENTO_COLS} from g left join public.vitor_fin_notas n on n.id = g.nota_id`,
    [id],
  );
  return rows[0] ? paraPagamento(rows[0]) : null;
}

export type Evento = {
  id: string;
  entidade: "nota" | "parcela" | "pagamento";
  acao: string;
  ator_email: string;
  created_at: string;
};

export async function listarEventos(q: Query, limite = 20): Promise<Evento[]> {
  const { rows } = await q<Evento>(
    `select id, entidade, acao, ator_email, created_at::text as created_at
       from public.vitor_fin_eventos order by created_at desc limit $1`,
    [limite],
  );
  return rows;
}

export async function buscarNota(q: Query, id: string): Promise<Nota | null> {
  const { rows } = await q<Cru>(
    `select ${NOTA_COLS} from public.vitor_fin_notas where id = $1`,
    [id],
  );
  return rows[0] ? paraNota(rows[0]) : null;
}

export async function buscarParcela(
  q: Query,
  id: string,
): Promise<Parcela | null> {
  const { rows } = await q<Cru>(
    `select ${PARCELA_COLS} from public.vitor_fin_parcelas where id = $1`,
    [id],
  );
  return rows[0] ? paraParcela(rows[0]) : null;
}

export async function inserirNota(
  q: Query,
  n: Pick<
    Nota,
    "numero" | "data_emissao" | "valor" | "aliquota" | "observacao"
  >,
): Promise<Nota> {
  const { rows } = await q<Cru>(
    `insert into public.vitor_fin_notas (numero, data_emissao, valor, aliquota, observacao)
       values ($1, $2, $3, $4, $5) returning ${NOTA_COLS}`,
    [n.numero, n.data_emissao, n.valor, n.aliquota, n.observacao],
  );
  return paraNota(rows[0]);
}

export async function atualizarNota(
  q: Query,
  id: string,
  n: Pick<
    Nota,
    "numero" | "data_emissao" | "valor" | "aliquota" | "observacao"
  >,
): Promise<Nota | null> {
  const { rows } = await q<Cru>(
    `update public.vitor_fin_notas
        set numero = $2, data_emissao = $3, valor = $4, aliquota = $5, observacao = $6
      where id = $1 and cancelada_em is null returning ${NOTA_COLS}`,
    [id, n.numero, n.data_emissao, n.valor, n.aliquota, n.observacao],
  );
  return rows[0] ? paraNota(rows[0]) : null;
}

export async function marcarImpostoPago(
  q: Query,
  id: string,
  pagoEm: string,
  valorPago: number,
): Promise<Nota | null> {
  const { rows } = await q<Cru>(
    `update public.vitor_fin_notas set imposto_pago_em = $2, imposto_pago = $3
      where id = $1 and cancelada_em is null and imposto_pago is null returning ${NOTA_COLS}`,
    [id, pagoEm, valorPago],
  );
  return rows[0] ? paraNota(rows[0]) : null;
}

export async function marcarCancelada(
  q: Query,
  id: string,
): Promise<Nota | null> {
  const { rows } = await q<Cru>(
    `update public.vitor_fin_notas set cancelada_em = now()
      where id = $1 and cancelada_em is null returning ${NOTA_COLS}`,
    [id],
  );
  return rows[0] ? paraNota(rows[0]) : null;
}

export async function atualizarParcela(
  q: Query,
  id: string,
  p: Pick<Parcela, "valor" | "vencimento" | "observacao">,
): Promise<Parcela | null> {
  const { rows } = await q<Cru>(
    `update public.vitor_fin_parcelas
        set valor = $2, vencimento = $3, observacao = $4
      where id = $1 returning ${PARCELA_COLS}`,
    [id, p.valor, p.vencimento, p.observacao],
  );
  return rows[0] ? paraParcela(rows[0]) : null;
}

export type NovoEvento = {
  entidade: "nota" | "parcela" | "pagamento";
  entidade_id: string;
  acao: "criar" | "editar" | "pagar_imposto" | "cancelar" | "lancar_pagamento";
  ator_email: string;
  antes: unknown;
  depois: unknown;
};

export async function registrarEvento(q: Query, e: NovoEvento): Promise<void> {
  await q(
    `insert into public.vitor_fin_eventos (entidade, entidade_id, acao, ator_email, antes, depois)
       values ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
    [
      e.entidade,
      e.entidade_id,
      e.acao,
      e.ator_email,
      e.antes === null ? null : JSON.stringify(e.antes),
      e.depois === null ? null : JSON.stringify(e.depois),
    ],
  );
}
