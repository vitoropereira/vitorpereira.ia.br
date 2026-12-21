-- Orçamento do mês: a aba Previsões vira uma tabela por mês com Previsto,
-- Realizado e Diferença, preenchida sozinha a partir do histórico.
--
-- Ritual: até o dia 1 a carga traz faturas, extratos e contracheque; o mês que
-- fechou ganha o Realizado e o seguinte nasce sugerido. O Vitor só confere e
-- ajusta. Tudo é calculado na leitura (views abaixo); só a edição grava:
--   orcamento    insert/update do teto de uma categoria-mãe num mês (novo)
--   recorrencia  valor confirmado de uma entrada ou fixa (grant da 0006,
--                que já inclui categoria_id)
--   evento       trilha (grant da 0006)
--
-- Regras de sugestão, por mês M, olhando só meses ANTES de M:
--   * entradas e fixas: mesma categoria de extrato (receita / despesa) em pelo
--     menos 3 dos 4 últimos meses com extrato, com valor até
--     `fixa_tolerancia_pct` do valor do último desses meses. Exige ter
--     aparecido no último: o que acabou (um imposto parcelado) sai sozinho.
--     Entrada que aparece 3 de 4 vezes mas varia entra como 'incerta', com a
--     média ("a informar" até o contracheque).
--   * parcelas de cartão: v_parcela_projetada (0006).
--   * variáveis: por categoria-mãe, itens de fatura sem parcela + saídas de
--     extrato (despesa/sem nome) fora das categorias fixas do mês; o teto
--     sugerido é a média dos 3 últimos meses com fatura detalhada. Um teto
--     gravado em `orcamento` vence a sugestão.
--   * uma recorrência ativa com categoria vence a sugestão daquela categoria;
--     sem categoria, é exceção (IPVA, viagem) e soma à parte.
--
-- Sem função nova. Idempotente (create or replace, drop policy if exists,
-- revoke antes do grant, on conflict do nothing).

-- ---------------------------------------------------------------------------
-- Parâmetro da detecção de fixas (só o casa_etl muda: a policy de update do
-- casa_app em parametro continua presa a guardar_por_mes).

insert into casa_fin.parametro (chave, valor, descricao) values
  ('fixa_tolerancia_pct', '10',
   '% de diferença aceita entre meses para uma entrada ou despesa contar como fixa no Orçamento do mês')
on conflict (chave) do nothing;

-- ---------------------------------------------------------------------------
-- Permissões do casa_app em orcamento: só teto por categoria. Faixa de
-- essencialidade e id ficam de fora do grant; sem delete.

revoke insert, update, delete on casa_fin.orcamento from casa_app;
grant insert (competencia, categoria_id, teto) on casa_fin.orcamento to casa_app;
grant update (teto) on casa_fin.orcamento to casa_app;

drop policy if exists orcamento_app_insert on casa_fin.orcamento;
create policy orcamento_app_insert on casa_fin.orcamento for insert to casa_app
  with check (categoria_id is not null and faixa_essencialidade is null);

drop policy if exists orcamento_app_update on casa_fin.orcamento;
create policy orcamento_app_update on casa_fin.orcamento for update to casa_app
  using (categoria_id is not null and faixa_essencialidade is null)
  with check (categoria_id is not null and faixa_essencialidade is null);

-- ---------------------------------------------------------------------------
-- Os meses do orçamento: todo mês com extrato ou fatura detalhada, mais o
-- horizonte da projeção (mesma base da v_projecao_caixa). A tela escolhe a
-- janela que mostra.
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
                where f.competencia = m.competencia and f.granularidade = 'itens') as tem_fatura
  from mes m;

-- Entradas e fixas do mês: a sugestão do histórico, trocada pela recorrência
-- com categoria quando o Vitor confirmou um valor.
create or replace view casa_fin.v_orcamento_fixo with (security_invoker = true) as
with tol as (
  select coalesce((select (valor #>> '{}')::numeric from casa_fin.parametro
                    where chave = 'fixa_tolerancia_pct'), 5) / 100 as t
),
soma as (
  select competencia, categoria_id,
         case when fluxo = 'receita' then 'receita' else 'despesa' end as tipo,
         sum(abs(valor)) as valor
    from casa_fin.v_lancamento
   where categoria_id is not null
     and (fluxo = 'receita' or (fluxo = 'despesa' and valor < 0))
   group by 1, 2, 3
),
ref as (   -- os 4 últimos meses com extrato antes de M; ordem 1 = o mais recente
  select m.competencia, r.ref, r.ordem
    from casa_fin.v_orcamento_mes m
    cross join lateral (
      select x.competencia as ref, row_number() over (order by x.competencia desc) as ordem
        from (select distinct competencia from casa_fin.lancamento) x
       where x.competencia < m.competencia
       order by x.competencia desc
       limit 4) r
),
calc as (
  select r.competencia, s.tipo, s.categoria_id,
         count(*) as meses,
         count(*) filter (where abs(s.valor - u.valor) <= t.t * u.valor) as iguais,
         avg(s.valor) filter (where abs(s.valor - u.valor) <= t.t * u.valor) as media_iguais,
         avg(s.valor) as media
    from ref r
    join soma s on s.competencia = r.ref
    join ref r1 on r1.competencia = r.competencia and r1.ordem = 1
    join soma u on u.competencia = r1.ref and u.categoria_id = s.categoria_id and u.tipo = s.tipo
   cross join tol t
   group by 1, 2, 3
),
sugestao as (
  select competencia, tipo, categoria_id,
         round(case when iguais >= 3 then media_iguais else media end, 2) as valor,
         case when iguais >= 3 then 'confirmada' else 'incerta' end as certeza
    from calc
   where iguais >= 3 or (tipo = 'receita' and meses >= 3)
),
confirmado as (   -- recorrência com categoria que cobre M; a do mês vence a "daqui em diante"
  select distinct on (m.competencia, r.tipo, r.categoria_id)
         m.competencia, r.tipo, r.categoria_id, r.id as recorrencia_id, r.valor, r.certeza
    from casa_fin.v_orcamento_mes m
    join casa_fin.recorrencia r
      on r.ativa and r.categoria_id is not null
     and m.competencia >= date_trunc('month', r.inicio)::date
     and (r.fim is null or m.competencia <= date_trunc('month', r.fim)::date)
     and ((extract(year from m.competencia) - extract(year from r.inicio)) * 12
          + extract(month from m.competencia) - extract(month from r.inicio))::int
         % r.intervalo_meses = 0
   order by m.competencia, r.tipo, r.categoria_id, (r.fim is not null) desc, r.inicio desc, r.id
)
select coalesce(c.competencia, s.competencia) as competencia,
       coalesce(c.tipo, s.tipo) as tipo,
       coalesce(c.categoria_id, s.categoria_id) as categoria_id,
       coalesce(c.valor, s.valor) as previsto,
       s.valor as sugerido,
       coalesce(c.certeza, s.certeza) as certeza,
       c.recorrencia_id
  from sugestao s
  full join confirmado c
    on c.competencia = s.competencia and c.tipo = s.tipo and c.categoria_id = s.categoria_id;

-- Variáveis por categoria-mãe: teto (gravado ou sugerido) e realizado.
create or replace view casa_fin.v_orcamento_variavel with (security_invoker = true) as
with gasto as (   -- consumo variável por mês, categoria exata e origem
  select i.competencia, i.categoria_id, 'fatura'::text as origem, sum(i.valor) as valor
    from casa_fin.v_item i
   where i.valor > 0 and i.parcela_atual is null
   group by 1, 2
  union all
  select l.competencia, l.categoria_id, 'extrato', sum(-l.valor)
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
   where not (g.origem = 'extrato'
              and exists (select 1 from fixa f
                           where f.competencia between g.competencia and m.competencia
                             and f.categoria_id = g.categoria_id))
   group by 1, 2, 3
),
ref as (   -- os 3 últimos meses com fatura detalhada antes de M
  select m.competencia, r.ref, count(*) over (partition by m.competencia) as n
    from casa_fin.v_orcamento_mes m
    cross join lateral (
      select x.competencia as ref
        from (select distinct competencia from casa_fin.fatura where granularidade = 'itens') x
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
       case when m.tem_fatura then coalesce(r.valor, 0) end as realizado
  from chave k
  join casa_fin.v_orcamento_mes m on m.competencia = k.competencia
  left join sugestao s on s.competencia = k.competencia and s.mae is not distinct from k.mae
  left join realizado r on r.competencia = k.competencia and r.mae is not distinct from k.mae
  left join teto t on t.competencia = k.competencia and t.mae = k.mae
 -- sem teto, sem sugestão e sem gasto visível (mês sem fatura): a linha só faria ruído
 where coalesce(t.teto, s.valor, 0) > 0
    or (m.tem_fatura and coalesce(r.valor, 0) > 0);

-- Todas as linhas da tabela do mês. A soma (sobra) e o guardar ficam na tela.
-- `realizado` null = o mês ainda não tem a carga daquela origem ("—").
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
parcela as (
  select m.competencia,
         (select sum(i.valor) from casa_fin.v_item i
           where i.competencia = m.competencia and i.parcela_atual is not null and i.valor > 0) as na_fatura,
         (select sum(p.valor) from casa_fin.v_parcela_projetada p
           where p.competencia = m.competencia) as projetada,
         m.tem_fatura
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
select p.competencia, 'parcela', null, null, 'Parcelas de cartão',
       coalesce(p.projetada, p.na_fatura, 0), p.projetada, 'confirmada', false,
       case when p.tem_fatura then coalesce(p.na_fatura, 0) end
  from parcela p
 where coalesce(p.projetada, p.na_fatura, 0) > 0 or p.tem_fatura
union all
select v.competencia, 'variavel', v.categoria_id, null, coalesce(c.nome, 'Sem categoria'),
       v.previsto, v.sugerido, 'confirmada', v.editado, v.realizado
  from casa_fin.v_orcamento_variavel v left join casa_fin.categoria c on c.id = v.categoria_id
union all
select x.competencia, case when x.tipo = 'receita' then 'excecao_entrada' else 'excecao_saida' end,
       null, x.recorrencia_id, x.descricao, x.valor, null, x.certeza, true, null
  from excecao x;

-- As views novas: leitura para os dois papéis; nada para os outros.
grant select on casa_fin.v_orcamento_mes, casa_fin.v_orcamento_fixo,
  casa_fin.v_orcamento_variavel, casa_fin.v_orcamento_linha to casa_app, casa_etl;
revoke all on casa_fin.v_orcamento_mes, casa_fin.v_orcamento_fixo,
  casa_fin.v_orcamento_variavel, casa_fin.v_orcamento_linha from public, anon, authenticated;
