begin;

-- Teste da 0010_casa_cartao_por_pagamento. Rodar como `postgres`, DEPOIS da
-- 0010. Saída esperada: só `NOTICE ok: ...`. Tudo termina em rollback.
-- Substitui as contas de parcela e de fatura do caso 1 da resistência da 0007.
-- Dados sintéticos de 2100: a estimativa olha a ÚLTIMA fatura do banco, então
-- eles precisam vir depois dos reais.

grant financas_app, casa_app, casa_etl, anon, authenticated to current_user;

-- extrato 2100-01 a 04: mercado 100/200/300/400 no Pix; devolvido 30/60/90/50
-- faturas de consumo 01, 02 e 03 (vencem em 02, 03 e 04): 1000/2000/3000,
-- com compras de 300/600/900 e, na última, a parcela 2/4 de 50.
set local role casa_etl;
insert into casa_fin.importacao (id, fonte, ator)
  values ('00000000-0000-0000-0000-000000000001', 'domus_sqlite', 'teste-resistencia');
insert into casa_fin.pessoa (id, nome, tipo)
  values ('00000000-0000-0000-0000-0000000000a1', 'Titular teste', 'titular');
insert into casa_fin.instituicao (id, nome)
  values ('00000000-0000-0000-0000-0000000000b1', 'Banco teste');
insert into casa_fin.conta (id, instituicao_id, titular_id, tipo, apelido, codigo_origem)
  values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
          '00000000-0000-0000-0000-0000000000a1', 'corrente', 'CC teste', 'teste-cc');
insert into casa_fin.cartao_conta (id, instituicao_id, titular_id, apelido, codigo_origem)
  values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1',
          '00000000-0000-0000-0000-0000000000a1', 'Cartão teste', 'teste/cartao');
insert into casa_fin.categoria (id, nome) values ('00000000-0000-0000-0000-0000000000f5', 'teste mercado');
insert into casa_fin.lancamento (conta_id, origem_chave, competencia, data, descricao, valor,
                                 categoria_id, fluxo, interno_tipo, importacao_id)
select '00000000-0000-0000-0000-0000000000c1', 'teste-' || row_number() over (), m::date, m::date + 4,
       'teste', v, case when f = 'despesa' then '00000000-0000-0000-0000-0000000000f5'::uuid end, f, t,
       '00000000-0000-0000-0000-000000000001'
  from (values
    ('2100-01-01', -100, 'despesa', null), ('2100-02-01', -200, 'despesa', null),
    ('2100-03-01', -300, 'despesa', null), ('2100-04-01', -400, 'despesa', null),
    ('2100-01-01', 30, 'interno', 'reembolso'), ('2100-02-01', 60, 'interno', 'reembolso'),
    ('2100-03-01', 90, 'interno', 'reembolso'), ('2100-04-01', 50, 'interno', 'reembolso'),
    ('2100-04-01', -3000, 'cartao', null)) as x(m, v, f, t);
insert into casa_fin.fatura (id, cartao_conta_id, competencia, vencimento, total_pagar, consumo,
                             granularidade, importacao_id)
select ('00000000-0000-0000-0000-0000000000e' || n)::uuid, '00000000-0000-0000-0000-0000000000d1',
       m::date, venc::date, n * 1000, 1, 'itens', '00000000-0000-0000-0000-000000000001'
  from (values (1, '2100-01-01', '2100-02-07'), (2, '2100-02-01', '2100-03-07'),
               (3, '2100-03-01', '2100-04-07')) as x(n, m, venc);
insert into casa_fin.fatura_item (fatura_id, origem_chave, descricao, parcela_atual, parcela_total,
                                  valor, categoria_id, importacao_id)
select ('00000000-0000-0000-0000-0000000000e' || n)::uuid, 'teste-i-' || n || '-' || coalesce(pa, 0),
       'teste', pa, pt, v, '00000000-0000-0000-0000-0000000000f5', '00000000-0000-0000-0000-000000000001'
  from (values (1, null, null, 300), (2, null, null, 600), (3, null, null, 900), (3, 2, 4, 50))
       as x(n, pa, pt, v);
reset role;

set local role casa_app;
do $$
declare r record; n int;
begin
  -- a fatura do consumo de março conta em abril, cheia; nenhuma conta duas vezes
  select sum(realizado) as v into r from casa_fin.v_orcamento_linha
   where competencia between '2100-01-01' and '2100-06-01' and descricao = 'Faturas que vencem no mês';
  if r.v <> 6000 then raise exception 'FALHA: soma das faturas %', r.v; end if;
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2100-04-01' and descricao = 'Faturas que vencem no mês';
  if r.grupo <> 'parcela' or r.previsto <> 3000 or r.realizado <> 3000 or r.certeza <> 'confirmada' then
    raise exception 'FALHA fatura de abril: %', row_to_json(r);
  end if;
  -- sem fatura: parcela do consumo de abril (50) + média das compras (600)
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2100-05-01' and descricao = 'Faturas que vencem no mês';
  if r.previsto <> 650 or r.realizado is not null or r.certeza <> 'provavel' then
    raise exception 'FALHA estimativa de maio: %', row_to_json(r);
  end if;
  -- parcela 4/4 cai no consumo de maio (junho); em julho sobra só a média
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2100-07-01' and descricao = 'Faturas que vencem no mês';
  if r.previsto <> 600 then raise exception 'FALHA estimativa de julho: %', row_to_json(r); end if;
  -- devolvido desconta; previsto = média dos 3 meses anteriores
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2100-04-01' and descricao = 'Devolvido por compras no cartão';
  if r.previsto <> -60 or r.realizado <> -50 then raise exception 'FALHA devolvido: %', row_to_json(r); end if;
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2100-05-01' and descricao = 'Devolvido por compras no cartão';
  if r.previsto <> -66.67 or r.realizado is not null then raise exception 'FALHA devolvido maio: %', row_to_json(r); end if;
  -- variável: só o Pix (400), sem as compras do cartão nem o pagamento da fatura
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2100-04-01' and grupo = 'variavel'
     and categoria_id = '00000000-0000-0000-0000-0000000000f5';
  if r.previsto <> 200 or r.realizado <> 400 then raise exception 'FALHA variável: %', row_to_json(r); end if;
  select count(*) into n from casa_fin.v_orcamento_linha
   where competencia = '2100-04-01' and grupo = 'variavel';
  if n <> 1 then raise exception 'FALHA: % linhas variáveis em abril', n; end if;
  raise notice 'ok: cartão no mês do vencimento, estimativa, devolvido e variáveis só do extrato';
end
$$;
reset role;

-- as views trocadas continuam fechadas para os outros papéis
do $$
declare papel text; v text;
begin
  foreach papel in array array['anon', 'authenticated', 'financas_app'] loop
    foreach v in array array['v_orcamento_mes', 'v_orcamento_variavel', 'v_orcamento_linha'] loop
      begin
        execute format('set local role %I', papel);
        execute 'select 1 from casa_fin.' || v;
        reset role;
        raise exception 'FALHA: % leu %', papel, v;
      exception when insufficient_privilege then
        reset role;
      end;
    end loop;
  end loop;
  raise notice 'ok: anon, authenticated e financas_app barrados';
end
$$;

rollback;
