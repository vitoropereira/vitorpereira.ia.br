-- Orçamento do mês: o cartão vira uma linha só, no mês em que a fatura é paga.
--
-- Antes, a tela somava as COMPRAS do cartão no mês do consumo, por categoria.
-- Decisão do Vitor (29/12/2026): conta como a conta do banco. Por mês M:
--   * cartão: o total das faturas que VENCEM em M, menos o que devolveram por
--     compras feitas nele (interno_tipo 'reembolso'). Enquanto a fatura não
--     chega, estimativa = parcelas já contratadas + média das compras.
--   * variáveis: só o que saiu da conta (Pix, boleto). Compra no cartão não
--     entra aqui, senão contaria duas vezes; o detalhe está em Dados financeiros.
-- `fatura.competencia` continua sendo o mês do consumo; muda só a leitura.
-- O grupo segue se chamando 'parcela' para a tela no ar aguentar a troca.
--
-- Só views (create or replace, mesmas colunas da 0007): não grava nem apaga
-- dado, e os grants da 0007 continuam valendo. Para desfazer, reaplicar os três
-- `create or replace view` da 0007. Aplicar ANTES do deploy.

create or replace view casa_fin.v_orcamento_mes with (security_invoker = true) as
with base as (
  select (date_trunc('month', max(competencia)) + interval '1 month')::date as inicio,
         coalesce((select (valor #>> '{}')::int from casa_fin.parametro
                    where chave = 'horizonte_meses'), 6) as meses
    from casa_fin.fatura
),
mes as (
  select competencia from casa_fin.lancamento
  union
  select competencia from casa_fin.fatura where granularidade = 'itens'
  union
  select (b.inicio + make_interval(months => k))::date
    from base b cross join generate_series(0, b.meses - 1) as k
   where b.inicio is not null
)
select m.competencia,
       exists (select 1 from casa_fin.lancamento l where l.competencia = m.competencia) as tem_extrato,
       exists (select 1 from casa_fin.fatura f
                where date_trunc('month', f.vencimento)::date = m.competencia) as tem_fatura
  from mes m;

-- Variáveis por categoria-mãe: teto (gravado ou sugerido) e realizado.
create or replace view casa_fin.v_orcamento_variavel with (security_invoker = true) as
with gasto as (   -- consumo variável por mês e categoria exata: só o que saiu da conta
  select l.competencia, l.categoria_id, sum(-l.valor) as valor
    from casa_fin.v_lancamento l
   where l.valor < 0 and l.fluxo in ('despesa', 'sem_nome')
   group by 1, 2
),
fixa as (select competencia, categoria_id from casa_fin.v_orcamento_fixo where tipo = 'despesa'),
-- Gasto visto do mês M. Saída de extrato numa categoria fixa de M já está nas
-- fixas; fixa em qualquer mês entre o do gasto e M também sai, senão a fixa
-- que acabou (um imposto parcelado) volta pela porta das variáveis.
gasto_de as (
  select m.competencia as alvo, g.competencia, coalesce(c.pai_id, c.id) as mae, sum(g.valor) as valor
    from casa_fin.v_orcamento_mes m
    join gasto g on true
    left join casa_fin.categoria c on c.id = g.categoria_id
   where not exists (select 1 from fixa f
                      where f.competencia between g.competencia and m.competencia
                        and f.categoria_id = g.categoria_id)
   group by 1, 2, 3
),
ref as (   -- os 3 últimos meses com extrato antes de M
  select m.competencia, r.ref, count(*) over (partition by m.competencia) as n
    from casa_fin.v_orcamento_mes m
    cross join lateral (
      select x.competencia as ref
        from (select distinct competencia from casa_fin.lancamento) x
       where x.competencia < m.competencia
       order by x.competencia desc
       limit 3) r
),
sugestao as (
  select r.competencia, g.mae, round(sum(g.valor) / max(r.n), 2) as valor
    from ref r join gasto_de g on g.alvo = r.competencia and g.competencia = r.ref
   group by 1, 2
),
realizado as (
  select g.alvo as competencia, g.mae, g.valor
    from gasto_de g where g.competencia = g.alvo
),
teto as (
  select competencia, categoria_id as mae, teto
    from casa_fin.orcamento where categoria_id is not null and faixa_essencialidade is null
),
chave as (
  select competencia, mae from sugestao
  union select competencia, mae from realizado
  union select t.competencia, t.mae from teto t
   where exists (select 1 from casa_fin.v_orcamento_mes m where m.competencia = t.competencia)
)
select k.competencia, k.mae as categoria_id,
       coalesce(t.teto, s.valor, 0) as previsto,
       s.valor as sugerido,
       (t.teto is not null) as editado,
       case when m.tem_extrato then coalesce(r.valor, 0) end as realizado
  from chave k
  join casa_fin.v_orcamento_mes m on m.competencia = k.competencia
  left join sugestao s on s.competencia = k.competencia and s.mae is not distinct from k.mae
  left join realizado r on r.competencia = k.competencia and r.mae is not distinct from k.mae
  left join teto t on t.competencia = k.competencia and t.mae = k.mae
 -- sem teto, sem sugestão e sem gasto visível (mês sem extrato): a linha só faria ruído
 where coalesce(t.teto, s.valor, 0) > 0
    or (m.tem_extrato and coalesce(r.valor, 0) > 0);

-- Todas as linhas da tabela do mês.
create or replace view casa_fin.v_orcamento_linha with (security_invoker = true) as
with entrada_fixa as (
  select f.competencia, f.tipo, f.categoria_id, f.previsto, f.sugerido, f.certeza, f.recorrencia_id,
         case when m.tem_extrato then coalesce((
           select sum(abs(l.valor)) from casa_fin.v_lancamento l
            where l.competencia = f.competencia and l.categoria_id = f.categoria_id
              and (case when f.tipo = 'receita' then l.fluxo = 'receita'
                        else l.fluxo = 'despesa' and l.valor < 0 end)), 0) end as realizado
    from casa_fin.v_orcamento_fixo f
    join casa_fin.v_orcamento_mes m on m.competencia = f.competencia
),
entrada_avulsa as (   -- receita que entrou sem estar prevista (um avulso, cashback)
  select l.competencia, l.categoria_id, sum(l.valor) as realizado
    from casa_fin.v_lancamento l
   where l.fluxo = 'receita'
     and not exists (select 1 from casa_fin.v_orcamento_fixo f
                      where f.competencia = l.competencia and f.tipo = 'receita'
                        and f.categoria_id = l.categoria_id)
   group by 1, 2
),
cartao as (   -- a fatura cheia, no mês em que vence; sem fatura ainda, a estimativa
  select m.competencia, m.tem_fatura,
         (select sum(f.total_pagar) from casa_fin.fatura f
           where date_trunc('month', f.vencimento)::date = m.competencia) as fatura,
         -- a fatura que vence em M cobra o consumo de M-1 (mês das parcelas projetadas)
         case when m.competencia > (select max(vencimento) from casa_fin.fatura) then
           coalesce((select sum(p.valor) from casa_fin.v_parcela_projetada p
                      where p.competencia = (m.competencia - interval '1 month')::date), 0)
           + coalesce((select costume from casa_fin.v_gasto_costume), 0) end as estimativa
    from casa_fin.v_orcamento_mes m
),
reembolso as (   -- compra de outra pessoa no nosso cartão, devolvida por Pix
  select m.competencia,
         case when m.tem_extrato then coalesce((
           select sum(l.valor) from casa_fin.v_lancamento l
            where l.interno_tipo = 'reembolso' and l.competencia = m.competencia), 0) end as recebido,
         (select round(avg(x.valor), 2) from (
            select coalesce(sum(l.valor) filter (where l.interno_tipo = 'reembolso'), 0) as valor
              from casa_fin.v_lancamento l
             where l.competencia < m.competencia
             group by l.competencia order by l.competencia desc limit 3) x) as media
    from casa_fin.v_orcamento_mes m
),
excecao as (
  select m.competencia, r.tipo, r.id as recorrencia_id, r.descricao, r.valor, r.certeza
    from casa_fin.v_orcamento_mes m
    join casa_fin.recorrencia r
      on r.ativa and r.categoria_id is null
     and m.competencia >= date_trunc('month', r.inicio)::date
     and (r.fim is null or m.competencia <= date_trunc('month', r.fim)::date)
     and ((extract(year from m.competencia) - extract(year from r.inicio)) * 12
          + extract(month from m.competencia) - extract(month from r.inicio))::int
         % r.intervalo_meses = 0
)
select e.competencia,
       case when e.tipo = 'receita' then 'entrada' else 'fixa' end as grupo,
       e.categoria_id, e.recorrencia_id, c.nome as descricao,
       e.previsto, e.sugerido, e.certeza, (e.recorrencia_id is not null) as editado, e.realizado
  from entrada_fixa e join casa_fin.categoria c on c.id = e.categoria_id
union all
select a.competencia, 'entrada', a.categoria_id, null, coalesce(c.nome, 'Entrada sem categoria'),
       0, null, 'confirmada', false, a.realizado
  from entrada_avulsa a left join casa_fin.categoria c on c.id = a.categoria_id
union all
select c.competencia, 'parcela', null, null, 'Faturas que vencem no mês',
       coalesce(c.fatura, c.estimativa), coalesce(c.fatura, c.estimativa),
       case when c.tem_fatura then 'confirmada' else 'provavel' end, false, c.fatura
  from cartao c
 where coalesce(c.fatura, c.estimativa) > 0
union all
select b.competencia, 'parcela', null, null, 'Devolvido por compras no cartão',
       -coalesce(b.media, 0), null, 'provavel', false, -b.recebido
  from reembolso b
 where coalesce(b.media, 0) <> 0 or coalesce(b.recebido, 0) <> 0
union all
select v.competencia, 'variavel', v.categoria_id, null, coalesce(c.nome, 'Sem categoria'),
       v.previsto, v.sugerido, 'confirmada', v.editado, v.realizado
  from casa_fin.v_orcamento_variavel v left join casa_fin.categoria c on c.id = v.categoria_id
union all
select x.competencia, case when x.tipo = 'receita' then 'excecao_entrada' else 'excecao_saida' end,
       null, x.recorrencia_id, x.descricao, x.valor, null, x.certeza, true, null
  from excecao x;
