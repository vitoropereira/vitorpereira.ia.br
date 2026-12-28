import { brl } from "@/features/financas/components/formato";
import type { Query } from "./db";
import { diaMes } from "./parametros";

// Orçamento do mês: leitura das views da 0007 (a sugestão já vem calculada do
// banco), a conta da tabela do mês e as duas escritas da tela (teto de
// variável e valor confirmado de entrada/fixa). Toda query parametrizada; a
// entrada já chega validada (validacao.ts) e autorizada (actions.ts).

export type Grupo =
  | "entrada"
  | "fixa"
  | "parcela"
  | "variavel"
  | "excecao_entrada"
  | "excecao_saida";

export type Linha = {
  grupo: Grupo;
  categoriaId: string | null;
  recorrenciaId: string | null;
  descricao: string;
  dia: number | null; // dia do mês da recorrência; null = sem dia certo
  previsto: number;
  sugerido: number | null;
  certeza: "confirmada" | "provavel" | "incerta";
  editado: boolean;
  // null = o mês ainda não tem a carga dessa origem ("—")
  realizado: number | null;
  // valor da carga, só quando `realizado` foi corrigido à mão (0008)
  realizadoOrigem: number | null;
};

export type MesOrcamento = {
  mes: string; // AAAA-MM
  temExtrato: boolean;
  temFatura: boolean;
};

export type DadosOrcamento = {
  meses: MesOrcamento[];
  mes: string;
  atual: string; // mês corrente (São Paulo)
  linhas: Linha[];
  linhasPorMes: Record<string, Linha[]>;
  base: BaseConciliacao;
};

// Mês corrente em São Paulo (a Vercel roda em UTC).
export function mesAtual(agora = new Date()): string {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(agora);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${v("year")}-${v("month")}`;
}

// A janela do seletor: de 3 meses antes do corrente até o fim do horizonte.
// O mês pedido na URL só vale se estiver na janela; senão, o corrente (ou o
// primeiro da janela).
export function escolherMes(
  todos: MesOrcamento[],
  pedido: string | undefined,
  atual: string,
): { meses: MesOrcamento[]; mes: string } {
  const [a, m] = atual.split("-").map(Number);
  const k = a * 12 + m - 1 - 3;
  const desde = `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
  const meses = todos.filter((x) => x.mes >= desde);
  const existe = (x?: string) => x != null && meses.some((y) => y.mes === x);
  const mes = existe(pedido)
    ? (pedido as string)
    : existe(atual)
      ? atual
      : (meses.find((x) => x.mes > atual)?.mes ?? meses.at(-1)?.mes ?? atual);
  return { meses, mes };
}

const n = (v: string | null) => (v == null ? null : Number(v));

export async function lerOrcamento(
  q: Query,
  pedido: string | undefined,
  atual = mesAtual(),
): Promise<DadosOrcamento> {
  // A view custa o mesmo para um mês ou para todos: uma leitura só serve à
  // tela e aos alertas.
  const [ms, ls] = await Promise.all([
    q<{ mes: string; tem_extrato: boolean; tem_fatura: boolean }>(
      `select to_char(competencia, 'YYYY-MM') as mes, tem_extrato, tem_fatura
         from casa_fin.v_orcamento_mes order by competencia`,
    ),
    q<{
      mes: string;
      grupo: Grupo;
      categoria_id: string | null;
      recorrencia_id: string | null;
      descricao: string;
      dia: number | null;
      previsto: string;
      sugerido: string | null;
      certeza: Linha["certeza"];
      editado: boolean;
      realizado: string | null;
      realizado_origem: string | null;
    }>(
      // o nome dado na recorrência ("DÍZIMO") vence o da categoria ("Doação");
      // a correção à mão só vale onde a carga já trouxe um valor
      // ordem pela sugestão: pelo previsto, a linha trocava de lugar ao ser editada
      `select to_char(l.competencia, 'YYYY-MM') as mes, l.grupo, l.categoria_id, l.recorrencia_id,
              coalesce(r.descricao, l.descricao) as descricao, r.dia_do_mes as dia,
              l.previsto, l.sugerido, l.certeza, l.editado,
              case when l.realizado is not null then coalesce(a.valor, l.realizado) end as realizado,
              case when a.id is not null then l.realizado end as realizado_origem
         from casa_fin.v_orcamento_linha l
         left join casa_fin.recorrencia r on r.id = l.recorrencia_id
         left join casa_fin.realizado_ajuste a
           on a.ativo and a.competencia = l.competencia and a.grupo = l.grupo
          and a.categoria_id is not distinct from l.categoria_id
        order by l.competencia, l.sugerido desc nulls last, descricao`,
    ),
  ]);
  const { meses, mes } = escolherMes(
    ms.rows.map((r) => ({
      mes: r.mes,
      temExtrato: r.tem_extrato,
      temFatura: r.tem_fatura,
    })),
    pedido,
    atual,
  );
  const linhasPorMes: Record<string, Linha[]> = {};
  for (const r of ls.rows)
    (linhasPorMes[r.mes] ??= []).push({
      grupo: r.grupo,
      categoriaId: r.categoria_id,
      recorrenciaId: r.recorrencia_id,
      descricao: r.descricao,
      dia: r.dia ?? null,
      previsto: Number(r.previsto),
      sugerido: n(r.sugerido),
      certeza: r.certeza,
      editado: r.editado,
      realizado: n(r.realizado),
      realizadoOrigem: n(r.realizado_origem ?? null),
    });
  return {
    meses,
    mes,
    atual,
    linhas: linhasPorMes[mes] ?? [],
    linhasPorMes,
    base: await lerBaseConciliacao(q, mes),
  };
}

// ---------------------------------------------------------------------------
// Conciliação enxuta (P8): o status de cada entrada, fixa e exceção, calculado
// na leitura. Nada é gravado: entradas e fixas já têm o realizado pela
// categoria; a exceção (sem categoria) procura um lançamento com o mesmo valor.

export type Status = "ok" | "parcial" | "pendente" | "atrasado";

export type Situacao = {
  status: Status;
  // exceção: onde o pagamento foi achado ("12/01 · Magie") ou quantos parecidos
  nota: string | null;
};

export type BaseConciliacao = {
  carregadoAte: string | null; // AAAA-MM-DD do último lançamento carregado no mês
  tol: { pct: number; min: number; janela: number };
  // dia em que a categoria caiu no último mês com extrato: "receita:<id>"
  diaTipico: Record<string, number>;
  excecoes: Record<
    string,
    {
      dia: number | null;
      candidatos: number;
      data: string | null;
      onde: string | null;
    }
  >;
};

const TOL_PADRAO = { pct: 0.01, min: 5, janela: 5 };

export async function lerBaseConciliacao(
  q: Query,
  mes: string,
): Promise<BaseConciliacao> {
  const p = await q<{
    valor: {
      tolerancia_pct?: number;
      tolerancia_min?: number;
      janela_dias?: number;
    };
  }>(`select valor from casa_fin.parametro where chave = 'conciliacao'`);
  const v = p.rows[0]?.valor ?? {};
  const tol = {
    pct: Number(v.tolerancia_pct ?? TOL_PADRAO.pct),
    min: Number(v.tolerancia_min ?? TOL_PADRAO.min),
    janela: Number(v.janela_dias ?? TOL_PADRAO.janela),
  };
  const ate = await q<{ ate: string | null }>(
    `select to_char(max(data), 'YYYY-MM-DD') as ate from casa_fin.lancamento
      where competencia = to_date($1, 'YYYY-MM')
        and data < (to_date($1, 'YYYY-MM') + interval '1 month')::date -- agendado para depois não conta`,
    [mes],
  );
  const dias = await q<{ chave: string; dia: number }>(
    `select (case when fluxo = 'receita' then 'receita:' else 'despesa:' end) || categoria_id as chave,
            max(extract(day from data))::int as dia
       from casa_fin.v_lancamento
      where competencia = (select max(competencia) from casa_fin.lancamento
                            where competencia < to_date($1, 'YYYY-MM'))
        and categoria_id is not null
        and (fluxo = 'receita' or (fluxo = 'despesa' and valor < 0))
      group by 1`,
    [mes],
  );
  // Candidato: mesmo sentido, valor na tolerância, no mês (e a até `janela`
  // dias do dia previsto, quando há dia). Transferência interna e pagamento de
  // fatura não contam; a despesa também procura nos itens de fatura.
  const exc = await q<{
    id: string;
    dia: number | null;
    candidatos: number;
    data: string | null;
    onde: string | null;
  }>(
    `with r as (
       select r.id, r.tipo, r.valor, r.dia_do_mes
         from casa_fin.recorrencia r
        where r.ativa and r.categoria_id is null
          and to_date($1, 'YYYY-MM') >= date_trunc('month', r.inicio)::date
          and (r.fim is null or to_date($1, 'YYYY-MM') <= date_trunc('month', r.fim)::date)
          and ((extract(year from to_date($1, 'YYYY-MM')) - extract(year from r.inicio)) * 12
               + extract(month from to_date($1, 'YYYY-MM')) - extract(month from r.inicio))::int
              % r.intervalo_meses = 0
     ),
     cand as (
       select r.id, l.data, c.apelido as onde
         from r join casa_fin.v_lancamento l
           on l.competencia = to_date($1, 'YYYY-MM')
          and l.fluxo not in ('interno', 'cartao')
          and sign(l.valor) = case when r.tipo = 'receita' then 1 else -1 end
          and abs(abs(l.valor) - r.valor) <= greatest(r.valor * $2, $3)
          and (r.dia_do_mes is null or abs(extract(day from l.data) - r.dia_do_mes) <= $4)
         join casa_fin.conta c on c.id = l.conta_id
       union all
       select r.id, i.data_compra, cc.apelido
         from r join casa_fin.v_item i
           on r.tipo = 'despesa' and i.competencia = to_date($1, 'YYYY-MM') and i.valor > 0
          and abs(i.valor - r.valor) <= greatest(r.valor * $2, $3)
         join casa_fin.cartao_conta cc on cc.id = i.cartao_conta_id
     )
     select r.id, r.dia_do_mes as dia, count(c.id)::int as candidatos,
            case when count(c.id) = 1 then to_char(min(c.data), 'YYYY-MM-DD') end as data,
            case when count(c.id) = 1 then min(c.onde) end as onde
       from r left join cand c on c.id = r.id
      group by r.id, r.dia_do_mes`,
    [mes, tol.pct, tol.min, tol.janela],
  );
  return {
    carregadoAte: ate.rows[0]?.ate ?? null,
    tol,
    diaTipico: Object.fromEntries(
      dias.rows.map((r) => [r.chave, Number(r.dia)]),
    ),
    excecoes: Object.fromEntries(
      exc.rows.map((r) => [
        r.id,
        {
          dia: r.dia,
          candidatos: Number(r.candidatos),
          data: r.data,
          onde: r.onde,
        },
      ]),
    ),
  };
}

const diasNoMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(a, m, 0).getDate();
};

// Sem o lançamento: só é atraso quando a carga do mês já passou do dia em que
// ele costuma cair (+ janela). Sem dia conhecido, perto do fim do mês.
function semLancamento(
  mes: string,
  dia: number | null,
  b: BaseConciliacao,
): Status {
  const fim = diasNoMes(mes);
  const limite =
    dia != null ? Math.min(dia + b.tol.janela, fim) : fim - b.tol.janela;
  const ate =
    b.carregadoAte && b.carregadoAte.startsWith(mes)
      ? Number(b.carregadoAte.slice(8, 10))
      : 0;
  return ate >= limite ? "atrasado" : "pendente";
}

export const chaveLinha = (l: Linha) =>
  `${l.grupo}-${l.categoriaId ?? l.recorrenciaId}`;

export function conciliar(
  mes: string,
  linhas: Linha[],
  b: BaseConciliacao,
): Record<string, Situacao> {
  const out: Record<string, Situacao> = {};
  for (const l of linhas) {
    if (l.grupo === "entrada" || l.grupo === "fixa") {
      // sem carga do extrato ("—") ou sem valor previsto: sem status
      if (l.realizado == null || l.previsto <= 0 || !b.carregadoAte) continue;
      const tol = Math.max(l.previsto * b.tol.pct, b.tol.min);
      const tipo = l.grupo === "entrada" ? "receita" : "despesa";
      out[chaveLinha(l)] = {
        status:
          l.realizado >= l.previsto - tol
            ? "ok"
            : l.realizado > 0
              ? "parcial"
              : semLancamento(
                  mes,
                  l.dia ?? b.diaTipico[`${tipo}:${l.categoriaId}`] ?? null,
                  b,
                ),
        nota: null,
      };
    } else if (l.grupo.startsWith("excecao_") && l.recorrenciaId) {
      const e = b.excecoes[l.recorrenciaId];
      if (!e || !b.carregadoAte) continue;
      out[chaveLinha(l)] =
        e.candidatos === 1
          ? { status: "ok", nota: `${diaMes(e.data)} · ${e.onde}` }
          : {
              status:
                e.candidatos > 1 ? "pendente" : semLancamento(mes, e.dia, b),
              nota:
                e.candidatos > 1
                  ? `${e.candidatos} lançamentos parecidos`
                  : null,
            };
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// A conta da tabela do mês.

export type Total = { previsto: number; realizado: number | null };

export type Bloco = {
  id: "entradas" | "fixas" | "parcelas" | "variaveis";
  titulo: string;
  saida: boolean;
  linhas: Linha[];
  total: Total;
};

export type MesMontado = {
  blocos: Bloco[];
  excecoes: Linha[];
  guardar: number;
  sobra: Total;
  incerto: number; // entrada prevista ainda incerta ("a informar")
  avisos: string[];
};

const soma = (ls: Linha[], f: (l: Linha) => number | null): number | null =>
  ls.reduce<number | null>((t, l) => {
    const v = f(l);
    return t == null || v == null ? null : t + v;
  }, 0);

const centavos = (v: number) => Math.round(v * 100) / 100;

function total(ls: Linha[]): Total {
  const r = soma(ls, (l) => l.realizado);
  return {
    previsto: centavos(soma(ls, (l) => l.previsto) ?? 0),
    realizado: ls.length === 0 || r == null ? null : centavos(r),
  };
}

const BLOCOS: Omit<Bloco, "linhas" | "total">[] = [
  { id: "entradas", titulo: "Entradas", saida: false },
  { id: "fixas", titulo: "Fixas", saida: true },
  { id: "parcelas", titulo: "Parcelas de cartão", saida: true },
  { id: "variaveis", titulo: "Variáveis", saida: true },
];

const DO_BLOCO: Record<Bloco["id"], Grupo> = {
  entradas: "entrada",
  fixas: "fixa",
  parcelas: "parcela",
  variaveis: "variavel",
};

// Sobra = entradas − fixas − parcelas − variáveis − guardar, com as exceções
// (IPVA, viagem) no previsto. No realizado as exceções não entram: o gasto de
// verdade delas já cai na categoria dele (fixa ou variável). O realizado da
// sobra só aparece com o mês inteiro carregado (todo bloco com realizado).
export function montarMes(linhas: Linha[], guardar: number): MesMontado {
  const blocos = BLOCOS.map((b) => {
    const ls = linhas.filter((l) => l.grupo === DO_BLOCO[b.id]);
    return { ...b, linhas: ls, total: total(ls) };
  });
  const excecoes = linhas.filter((l) => l.grupo.startsWith("excecao_"));
  const sinal = (l: Linha) => (l.grupo === "excecao_entrada" ? 1 : -1);
  const exc = excecoes.reduce((t, l) => t + sinal(l) * l.previsto, 0);

  const previsto = blocos.reduce(
    (t, b) => t + (b.saida ? -1 : 1) * b.total.previsto,
    exc - guardar,
  );
  const carregado = blocos.every(
    (b) => b.linhas.length === 0 || b.total.realizado != null,
  );
  const realizado = carregado
    ? blocos.reduce(
        (t, b) => t + (b.saida ? -1 : 1) * (b.total.realizado ?? 0),
        -guardar,
      )
    : null;
  const sobra = {
    previsto: centavos(previsto),
    realizado: realizado == null ? null : centavos(realizado),
  };

  const incerto = centavos(
    blocos[0].linhas
      .filter((l) => l.certeza !== "confirmada")
      .reduce((t, l) => t + l.previsto, 0),
  );

  // Os avisos de antes (contas acima da receita, receita não confirmada,
  // teto estourado), agora uma linha cada, só sobre o mês da tela.
  // Falta e incerteza são avisos de planejamento: com as entradas do mês já
  // carregadas, quem fala é o realizado da tabela.
  const planejando = blocos[0].total.realizado == null;
  const avisos: string[] = [];
  if (planejando && sobra.previsto < 0)
    avisos.push(
      `O previsto não fecha: faltam ${brl(-sobra.previsto)} neste mês.`,
    );
  if (planejando && incerto > 0)
    avisos.push(
      `${brl(incerto)} das entradas ainda são incertos (a informar). Sem eles, a sobra é ${brl(sobra.previsto - incerto)}.`,
    );
  const estourados = blocos[3].linhas.filter(
    (l) => l.realizado != null && l.previsto > 0 && l.realizado > l.previsto,
  );
  if (estourados.length > 0)
    avisos.push(
      `Passou do teto: ${estourados
        .map((l) => `${l.descricao} (+${brl(l.realizado! - l.previsto)})`)
        .join(", ")}.`,
    );

  return { blocos, excecoes, guardar, sobra, incerto, avisos };
}

// ---------------------------------------------------------------------------
// Escritas.

// Teto de uma categoria-mãe num mês. Upsert pela chave única da 0005; o
// casa_app só tem insert (competencia, categoria_id, teto) e update (teto).
export async function gravarTeto(
  q: Query,
  competencia: string,
  categoriaId: string,
  teto: number,
) {
  const { rows } = await q<{
    id: string;
    antes: string | null;
    depois: string;
  }>(
    `with antes as (
       select teto from casa_fin.orcamento
        where competencia = $1 and categoria_id = $2 and faixa_essencialidade is null)
     insert into casa_fin.orcamento (competencia, categoria_id, teto) values ($1, $2, $3)
     on conflict (competencia, coalesce(categoria_id, '00000000-0000-0000-0000-000000000000'::uuid),
                  coalesce(faixa_essencialidade, -1))
     do update set teto = excluded.teto
     returning id, (select teto from antes) as antes, teto as depois`,
    [competencia, categoriaId, teto],
  );
  return rows[0] ?? null;
}

// Valor confirmado de uma entrada ou fixa: recorrência com a categoria, que
// na leitura vence a sugestão. "Só neste mês" termina no próprio mês.
// Ajustar o valor mantém o nome e o dia que a recorrência já tinha.
export async function confirmarValor(
  q: Query,
  c: {
    tipo: "receita" | "despesa";
    categoriaId: string;
    valor: number;
    inicio: string; // AAAA-MM-01
    fim: string | null;
  },
) {
  // "Daqui em diante" troca também o "só neste mês" deste mês, que na view
  // venceria e deixaria o número da tela como estava.
  const removidas =
    c.fim == null
      ? (
          await q<{ id: string; valor: string }>(
            `update casa_fin.recorrencia set ativa = false
              where ativa and contrato_id is null and tipo = $1 and categoria_id = $2
                and date_trunc('month', inicio) = $3::date and date_trunc('month', fim) = $3::date
             returning id, valor`,
            [c.tipo, c.categoriaId, c.inicio],
          )
        ).rows
      : [];
  // Mesmo mês e mesma validade: edita a que existe. Duas iguais empatariam na
  // view e o valor mostrado seria sorteado pelo id.
  const editada = await q<{ id: string; descricao: string; antes: string }>(
    `with a as (
       select id, valor from casa_fin.recorrencia
        where ativa and contrato_id is null and intervalo_meses = 1
          and tipo = $1 and categoria_id = $5 and date_trunc('month', inicio) = $3::date
          and date_trunc('month', fim) is not distinct from $4::date)
     update casa_fin.recorrencia r set valor = $2, certeza = 'confirmada'
       from a where r.id = a.id
     returning r.id, r.descricao, a.valor as antes`,
    [c.tipo, c.valor, c.inicio, c.fim, c.categoriaId],
  );
  if (editada.rows[0]) return { ...editada.rows[0], removidas };

  const { rows } = await q<{ id: string; descricao: string }>(
    `insert into casa_fin.recorrencia (tipo, descricao, valor, dia_do_mes, inicio, fim, certeza, categoria_id)
     select $1, coalesce(a.descricao, c.nome), $2, a.dia_do_mes, $3, $4, 'confirmada', c.id
       from casa_fin.categoria c
       left join lateral (select descricao, dia_do_mes from casa_fin.recorrencia
                           where ativa and tipo = $1 and categoria_id = c.id and inicio <= $3
                           order by inicio desc, id limit 1) a on true
      where c.id = $5
     returning id, descricao`,
    [c.tipo, c.valor, c.inicio, c.fim, c.categoriaId],
  );
  return rows[0] ? { ...rows[0], antes: null, removidas } : null;
}

// Valor de uma exceção (recorrência sem categoria): vale para todos os meses dela.
export async function gravarExcecao(q: Query, id: string, valor: number) {
  const { rows } = await q<{ antes: string; depois: string }>(
    `with a as (select id, valor from casa_fin.recorrencia
                 where id = $1 and ativa and categoria_id is null)
     update casa_fin.recorrencia r set valor = $2 from a where r.id = a.id
     returning a.valor as antes, r.valor as depois`,
    [id, valor],
  );
  return rows[0] ?? null;
}

export type GrupoRealizado = "entrada" | "fixa" | "variavel";

type ChaveRealizado = {
  competencia: string; // AAAA-MM-01
  grupo: GrupoRealizado;
  categoria_id: string | null;
};

// Correção do Realizado: só onde a carga já trouxe valor; o da carga não muda.
export async function gravarRealizado(
  q: Query,
  k: ChaveRealizado,
  valor: number,
) {
  const { rows } = await q<{ id: string; antes: string; origem: string }>(
    `with l as (
       select l.realizado as origem, coalesce(a.valor, l.realizado) as antes
         from casa_fin.v_orcamento_linha l
         left join casa_fin.realizado_ajuste a
           on a.ativo and a.competencia = l.competencia and a.grupo = l.grupo
          and a.categoria_id is not distinct from l.categoria_id
        where l.competencia = $1 and l.grupo = $2 and l.categoria_id is not distinct from $3::uuid
          and l.realizado is not null)
     insert into casa_fin.realizado_ajuste (competencia, grupo, categoria_id, valor)
     select $1::date, $2::text, $3::uuid, $4::numeric from l
     on conflict (competencia, grupo, coalesce(categoria_id, '00000000-0000-0000-0000-000000000000'::uuid))
     do update set valor = excluded.valor, ativo = true
     returning id, (select antes from l) as antes, (select origem from l) as origem`,
    [k.competencia, k.grupo, k.categoria_id, valor],
  );
  return rows[0] ?? null;
}

export async function desfazerRealizado(q: Query, k: ChaveRealizado) {
  const { rows } = await q<{ id: string; antes: string }>(
    `update casa_fin.realizado_ajuste set ativo = false
      where ativo and competencia = $1 and grupo = $2 and categoria_id is not distinct from $3::uuid
      returning id, valor as antes`,
    [k.competencia, k.grupo, k.categoria_id],
  );
  return rows[0] ?? null;
}
