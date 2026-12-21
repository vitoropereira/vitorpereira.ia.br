import type { Query } from "./db";

// Leituras e escritas da tela Previsões. Toda query parametrizada; a entrada
// já chega validada (validacao.ts) e autorizada (actions.ts).

export type Previsao = {
  id: string;
  tipo: "receita" | "despesa";
  descricao: string;
  valor: number;
  inicio: string; // AAAA-MM
  fim: string | null; // AAAA-MM
  certeza: "confirmada" | "provavel" | "incerta";
};

export type ContaSaldo = {
  id: string;
  apelido: string;
  saldo: number | null;
  data: string | null;
  fonte: string | null;
};

export type DadosPrevisoes = {
  previsoes: Previsao[];
  guardar: number;
  contas: ContaSaldo[];
  // meses do horizonte (AAAA-MM), a partir do seguinte ao último carregado
  horizonte: string[];
};

const COLUNAS = `id, tipo, descricao, valor,
  to_char(inicio, 'YYYY-MM') as inicio, to_char(fim, 'YYYY-MM') as fim, certeza`;

export async function lerPrevisoes(q: Query): Promise<DadosPrevisoes> {
  const prev = await q<Omit<Previsao, "valor"> & { valor: string }>(
    `select ${COLUNAS} from casa_fin.recorrencia
      where ativa and contrato_id is null
      order by inicio, tipo desc, descricao`,
  );
  const par = await q<{ valor: string | null }>(
    `select valor #>> '{}' as valor from casa_fin.parametro where chave = 'guardar_por_mes'`,
  );
  // Último saldo de cada conta corrente/pagamento, de qualquer fonte.
  const contas = await q<{
    id: string;
    apelido: string;
    saldo: string | null;
    data: string | null;
    fonte: string | null;
  }>(
    `select c.id, c.apelido, s.saldo, to_char(s.data, 'YYYY-MM-DD') as data, s.fonte
       from casa_fin.conta c
       left join lateral (select saldo, data, fonte from casa_fin.conta_saldo
                           where conta_id = c.id order by data desc limit 1) s on true
      where c.ativa and c.tipo in ('corrente', 'pagamento')
      order by c.tipo, c.apelido`,
  );
  const hz = await q<{ mes: string }>(
    `select to_char(competencia, 'YYYY-MM') as mes from casa_fin.v_projecao_caixa order by competencia`,
  );
  return {
    previsoes: prev.rows.map((r) => ({ ...r, valor: Number(r.valor) })),
    guardar: Number(par.rows[0]?.valor ?? 0),
    contas: contas.rows.map((r) => ({
      ...r,
      saldo: r.saldo == null ? null : Number(r.saldo),
    })),
    horizonte: hz.rows.map((r) => r.mes),
  };
}

export type NovaPrevisao = {
  tipo: "receita" | "despesa";
  descricao: string;
  valor: number;
  inicio: string; // AAAA-MM-01
  fim: string | null;
  certeza: "confirmada" | "provavel";
};

export async function inserirPrevisao(q: Query, p: NovaPrevisao) {
  const { rows } = await q<Previsao>(
    `insert into casa_fin.recorrencia (tipo, descricao, valor, inicio, fim, certeza)
     values ($1, $2, $3, $4, $5, $6) returning ${COLUNAS}`,
    [p.tipo, p.descricao, p.valor, p.inicio, p.fim, p.certeza],
  );
  return rows[0];
}

export async function buscarPrevisao(q: Query, id: string) {
  const { rows } = await q<Previsao>(
    `select ${COLUNAS} from casa_fin.recorrencia where id = $1 and ativa`,
    [id],
  );
  return rows[0] ?? null;
}

// Remover = desativar: a trilha e a projeção antiga continuam explicáveis.
export async function desativarPrevisao(q: Query, id: string) {
  const { rows } = await q<{ id: string }>(
    `update casa_fin.recorrencia set ativa = false where id = $1 and ativa returning id`,
    [id],
  );
  return rows[0] ?? null;
}

export async function gravarGuardar(q: Query, valor: number) {
  const { rows } = await q<{ antes: string | null; depois: string }>(
    `with antes as (select valor #>> '{}' as v from casa_fin.parametro where chave = 'guardar_por_mes')
     update casa_fin.parametro set valor = to_jsonb($1::numeric), atualizado_em = now()
      where chave = 'guardar_por_mes'
      returning (select v from antes) as antes, valor #>> '{}' as depois`,
    [valor],
  );
  return rows[0] ?? null;
}

// Saldo de hoje (fuso de São Paulo), sempre com fonte 'manual'. Se a carga já
// gravou saldo de extrato no mesmo dia, a RLS barra o update (42501).
export async function gravarSaldo(q: Query, contaId: string, saldo: number) {
  const { rows } = await q<{ data: string }>(
    `insert into casa_fin.conta_saldo (conta_id, data, saldo, fonte)
     values ($1, (now() at time zone 'America/Sao_Paulo')::date, $2, 'manual')
     on conflict (conta_id, data) do update set saldo = excluded.saldo
     returning to_char(data, 'YYYY-MM-DD') as data`,
    [contaId, saldo],
  );
  return rows[0] ?? null;
}

export type NovoEvento = {
  tabela: "recorrencia" | "parametro" | "conta_saldo";
  registro_id: string | null; // null = parâmetro (chave text, sem uuid)
  chave?: string;
  acao: "criar" | "remover" | "editar";
  ator_email: string;
  antes: unknown;
  depois: unknown;
};

// evento.registro_id é uuid; o parâmetro tem chave text, então vira um uuid
// determinístico da chave (md5), o mesmo a cada edição.
export async function registrarEvento(q: Query, e: NovoEvento) {
  await q(
    `insert into casa_fin.evento (tabela, registro_id, acao, ator_email, antes, depois)
     values ($1, coalesce($2::uuid, md5('parametro:' || $3)::uuid), $4, $5, $6, $7)`,
    [
      e.tabela,
      e.registro_id,
      e.chave ?? "",
      e.acao,
      e.ator_email,
      JSON.stringify(e.antes ?? null),
      JSON.stringify(e.depois ?? null),
    ],
  );
}
