begin;

-- Teste de resistência da 0005_casa_financeiro. Rodar como `postgres` (SQL
-- Editor), DEPOIS de aplicar a migration. Saída esperada: só `NOTICE ok: ...`.
-- Qualquer `ERROR` = alguma permissão está errada; o script para no primeiro.
--
-- Cada caso negativo executa a operação e, se ela PASSAR, dá raise exception
-- (fora do handler, então ninguém engole). Só insufficient_privilege (ou o
-- check da trava de sinal, no caso 6) conta como barrado. Tudo termina em
-- rollback: não fica dado nem grant. Dados sintéticos, nenhum valor real.

grant financas_app, casa_app, casa_etl, anon, authenticated to current_user;

-- 1. casa_etl grava; casa_app lê a v_fechamento com a trava "confere".
set local role casa_etl;
insert into casa_fin.importacao (id, fonte, ator)
  values ('00000000-0000-0000-0000-000000000001', 'domus_sqlite', 'teste-resistencia');
insert into casa_fin.pessoa (id, nome, tipo)
  values ('00000000-0000-0000-0000-0000000000a1', 'Titular teste', 'titular');
insert into casa_fin.instituicao (id, nome)
  values ('00000000-0000-0000-0000-0000000000b1', 'Banco teste');
insert into casa_fin.conta (id, instituicao_id, titular_id, tipo, apelido, codigo_origem) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
   '00000000-0000-0000-0000-0000000000a1', 'corrente', 'CC teste', 'teste-cc'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000b1',
   '00000000-0000-0000-0000-0000000000a1', 'poupanca', 'PP teste', 'teste-pp');
insert into casa_fin.lancamento
  (conta_id, origem_chave, competencia, data, descricao, valor, fluxo, interno_tipo, importacao_id) values
  ('00000000-0000-0000-0000-0000000000c1', 'teste-k1', '2000-01-01', '2000-01-02', 'receita', 1000, 'receita', null, '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000c1', 'teste-k2', '2000-01-01', '2000-01-03', 'despesa', -1500, 'despesa', null, '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000c2', 'teste-k3', '2000-01-01', '2000-01-04', 'resgate', 600, 'interno', 'poupanca', '00000000-0000-0000-0000-000000000001');
reset role;

set local role casa_app;
do $$
declare r record;
begin
  select * into r from casa_fin.v_fechamento where competencia = date '2000-01-01';
  if r.deficit_operacional <> -500 or r.variacao_saldo <> 100 or not r.confere then
    raise exception 'FALHA v_fechamento: %', row_to_json(r);
  end if;
  raise notice 'ok: casa_app lê v_fechamento (déficit, variação e trava conferem)';
end
$$;
reset role;

-- 2. financas_app (acordo 4trip, login do sócio), anon e authenticated não leem nada da casa.
do $$
declare papel text; tab text;
begin
  foreach papel in array array['financas_app', 'anon', 'authenticated'] loop
    foreach tab in array array['fatura', 'fatura_item', 'lancamento', 'insight', 'contrato',
        'contrato_posicao', 'contracheque_rubrica', 'previsto', 'conciliacao', 'alerta',
        'documento_arquivo', 'simulacao_quitacao', 'parametro', 'v_gasto', 'v_fechamento', 'v_item'] loop
      begin
        execute format('set local role %I', papel);
        execute format('select 1 from casa_fin.%I limit 1', tab);
        reset role;
        raise exception 'FALHA: % leu casa_fin.%', papel, tab;
      exception when insufficient_privilege then
        reset role;
      end;
    end loop;
    raise notice 'ok: % barrado em casa_fin', papel;
  end loop;
end
$$;

-- 3. casa_app só lê (fase 1): nenhuma escrita passa.
do $$
declare s text;
begin
  foreach s in array array[
    'insert into casa_fin.override (alvo, origem_chave, fonte) values (''lancamento'', ''teste-k1'', ''x'')',
    'update casa_fin.lancamento set valor = 0',
    'delete from casa_fin.lancamento',
    'insert into casa_fin.previsto (tipo, descricao, valor, data_prevista) values (''receita'', ''x'', 1, ''2000-02-01'')',
    -- chave, não valor: a 0006 libera o valor do guardar_por_mes ao casa_app
    'update casa_fin.parametro set chave = ''x''',
    'update casa_fin.alerta set visto_em = now()',
    'insert into casa_fin.insight (competencia, escopo, tipo, corpo_md, ordem, origem) values (''2000-01-01'', ''consolidado'', ''atencao'', ''x'', 1, ''admin'')'] loop
    begin
      set local role casa_app;
      execute s;
      reset role;
      raise exception 'FALHA: casa_app escreveu: %', s;
    exception when insufficient_privilege then
      reset role;
    end;
  end loop;
  raise notice 'ok: casa_app só lê';
end
$$;

-- 4. casa_etl não alcança o acordo 4trip.
do $$
begin
  set local role casa_etl;
  perform 1 from public.vitor_fin_notas;
  reset role;
  raise exception 'FALHA: casa_etl leu vitor_fin_notas';
exception when insufficient_privilege then
  reset role;
  raise notice 'ok: casa_etl barrado em vitor_fin_notas';
end
$$;

-- 5. Nem o dono das tabelas lê sem policy (force row level security).
do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'casa_fin' and not rowsecurity) then
    raise exception 'FALHA: tabela de casa_fin sem RLS';
  end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'casa_fin' and c.relkind = 'r' and not c.relforcerowsecurity) then
    raise exception 'FALHA: tabela de casa_fin sem force row level security';
  end if;
  raise notice 'ok: RLS ligada e forçada em todas as tabelas de casa_fin';
end
$$;

-- 6. Trava de sinal: receita negativa não entra nem pelo casa_etl.
do $$
begin
  set local role casa_etl;
  insert into casa_fin.lancamento (conta_id, origem_chave, competencia, data, descricao, valor, fluxo, importacao_id)
    values ('00000000-0000-0000-0000-0000000000c1', 'teste-k9', '2000-01-01', '2000-01-05', 'x', -1, 'receita',
            '00000000-0000-0000-0000-000000000001');
  reset role;
  raise exception 'FALHA: receita negativa entrou';
exception when check_violation then
  reset role;
  raise notice 'ok: trava de sinal barra receita negativa';
end
$$;

-- 7. Conferir à mão no painel: casa_fin NÃO está em Settings → API → Exposed schemas.

rollback;
