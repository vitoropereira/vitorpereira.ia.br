begin;

-- Teste de resistência da 0004_vitor_financas_pagamentos. Rodar como
-- `postgres` (SQL Editor), DEPOIS de aplicar a migration. Saída esperada: só
-- `NOTICE ok: ...`. Qualquer `ERROR` = permissão ou constraint errada.
-- Mesmo formato da 0003: o caso negativo dá raise exception se PASSAR.
-- Tudo termina em rollback.

grant financas_app to current_user;

-- 1. financas_app lança, cancela e registra evento (PRECISA passar).
set local role financas_app;
do $$
declare
  v_nota uuid;
  v_pag uuid;
begin
  insert into public.vitor_fin_notas (numero, data_emissao, valor)
    values ('teste-resist-0004', date '2026-01-01', 100)
    returning id into v_nota;
  insert into public.vitor_fin_pagamentos (pago_em, valor, origem, nota_id)
    values (date '2026-01-10', 7, 'imposto_nf', v_nota)
    returning id into v_pag;
  update public.vitor_fin_pagamentos set cancelado_em = now() where id = v_pag;
  insert into public.vitor_fin_eventos (entidade, entidade_id, acao, ator_email)
    values ('pagamento', v_pag, 'lancar_pagamento', 'teste@example.com');
  raise notice 'ok: financas_app lança, cancela pagamento e registra evento';
end
$$;
reset role;

-- 2. financas_app não apaga pagamento (cancela-se, não apaga).
set local role financas_app;
do $$
begin
  delete from public.vitor_fin_pagamentos;
  raise exception 'FALHA: financas_app fez DELETE em vitor_fin_pagamentos';
exception when insufficient_privilege then
  raise notice 'ok: financas_app DELETE em vitor_fin_pagamentos barrado';
end
$$;
reset role;

-- 3. Imposto sem NF e dinheiro com NF são recusados pelo check.
do $$
begin
  insert into public.vitor_fin_pagamentos (pago_em, valor, origem)
    values (date '2026-01-10', 7, 'imposto_nf');
  raise exception 'FALHA: imposto_nf sem nota_id gravou';
exception when check_violation then
  raise notice 'ok: imposto_nf sem NF barrado';
end
$$;
do $$
declare
  v_nota uuid;
begin
  insert into public.vitor_fin_notas (numero, data_emissao, valor)
    values ('teste-resist-0004b', date '2026-01-01', 100)
    returning id into v_nota;
  insert into public.vitor_fin_pagamentos (pago_em, valor, origem, nota_id)
    values (date '2026-01-10', 7, 'dinheiro', v_nota);
  raise exception 'FALHA: dinheiro com nota_id gravou';
exception when check_violation then
  raise notice 'ok: dinheiro com NF barrado';
end
$$;

-- 4. Valor zero é recusado.
do $$
begin
  insert into public.vitor_fin_pagamentos (pago_em, valor, origem)
    values (date '2026-01-10', 0, 'dinheiro');
  raise exception 'FALHA: pagamento de valor zero gravou';
exception when check_violation then
  raise notice 'ok: valor zero barrado';
end
$$;

-- 5. anon e authenticated não leem pagamentos.
set local role anon;
do $$
begin
  perform (select count(*) from public.vitor_fin_pagamentos);
  raise exception 'FALHA: anon fez SELECT em vitor_fin_pagamentos';
exception when insufficient_privilege then
  raise notice 'ok: anon SELECT em vitor_fin_pagamentos barrado';
end
$$;
reset role;
set local role authenticated;
do $$
begin
  perform (select count(*) from public.vitor_fin_pagamentos);
  raise exception 'FALHA: authenticated fez SELECT em vitor_fin_pagamentos';
exception when insufficient_privilege then
  raise notice 'ok: authenticated SELECT em vitor_fin_pagamentos barrado';
end
$$;
reset role;

rollback;
