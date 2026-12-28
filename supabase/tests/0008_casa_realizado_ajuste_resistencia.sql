begin;

-- Teste de resistência da 0008_casa_realizado_ajuste. Rodar como `postgres`,
-- DEPOIS de aplicar a migration. Saída esperada: só `NOTICE ok: ...`. Tudo
-- termina em rollback. Dados sintéticos de 2000.

grant financas_app, casa_app, casa_etl, anon, authenticated to current_user;

-- 1. casa_app corrige, troca a correção e volta ao original.
set local role casa_app;
insert into casa_fin.realizado_ajuste (competencia, grupo, categoria_id, valor)
  values ('2000-05-01', 'entrada', null, 100);
insert into casa_fin.realizado_ajuste (competencia, grupo, categoria_id, valor)
  values ('2000-05-01', 'entrada', null, 120)
  on conflict (competencia, grupo, coalesce(categoria_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set valor = excluded.valor, ativo = true;
do $$
declare r record;
begin
  select count(*) as n, max(valor) as v into r from casa_fin.realizado_ajuste where competencia = '2000-05-01';
  if r.n <> 1 or r.v <> 120 then raise exception 'FALHA upsert: %', row_to_json(r); end if;
end
$$;
update casa_fin.realizado_ajuste set ativo = false where competencia = '2000-05-01';
reset role;
do $$ begin raise notice 'ok: casa_app corrige o realizado e desfaz'; end $$;

-- 2. casa_app NÃO apaga, não muda a linha de lugar e não toca no valor da carga.
do $$
declare s text;
begin
  foreach s in array array[
    'delete from casa_fin.realizado_ajuste',
    'update casa_fin.realizado_ajuste set competencia = ''2000-06-01''',
    'update casa_fin.realizado_ajuste set grupo = ''fixa''',
    'update casa_fin.realizado_ajuste set categoria_id = null',
    'insert into casa_fin.realizado_ajuste (competencia, grupo, valor, ativo) values (''2000-06-01'', ''fixa'', 1, false)',
    'update casa_fin.lancamento set valor = 0',
    'update casa_fin.fatura_item set valor = 0'] loop
    begin
      set local role casa_app;
      execute s;
      reset role;
      raise exception 'FALHA: casa_app executou: %', s;
    exception when insufficient_privilege then
      reset role;
    end;
  end loop;
  raise notice 'ok: casa_app barrado fora da correção';
end
$$;

-- 3. Valor negativo e grupo fora da lista não entram.
do $$
declare s text;
begin
  foreach s in array array[
    'insert into casa_fin.realizado_ajuste (competencia, grupo, valor) values (''2000-06-01'', ''fixa'', -1)',
    'insert into casa_fin.realizado_ajuste (competencia, grupo, valor) values (''2000-06-01'', ''parcela'', 1)'] loop
    begin
      set local role casa_app;
      execute s;
      reset role;
      raise exception 'FALHA: entrou: %', s;
    exception when check_violation then
      reset role;
    end;
  end loop;
  raise notice 'ok: checks barram valor negativo e grupo inválido';
end
$$;

-- 4. anon, authenticated e financas_app não leem nem gravam.
do $$
declare papel text; s text;
begin
  foreach papel in array array['anon', 'authenticated', 'financas_app'] loop
    foreach s in array array[
      'select 1 from casa_fin.realizado_ajuste',
      'insert into casa_fin.realizado_ajuste (competencia, grupo, valor) values (''2000-06-01'', ''fixa'', 1)',
      'update casa_fin.realizado_ajuste set valor = 1'] loop
      begin
        execute format('set local role %I', papel);
        execute s;
        reset role;
        raise exception 'FALHA: % executou: %', papel, s;
      exception when insufficient_privilege then
        reset role;
      end;
    end loop;
    raise notice 'ok: % barrado em realizado_ajuste', papel;
  end loop;
end
$$;

rollback;
