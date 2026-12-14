-- Pagamentos do acordo como livro-caixa em cascata.
--
-- Antes: um pagamento por parcela, e "paga" = valor_pago preenchido. Isso marca
-- como quitada uma parcela que recebeu menos que o valor dela.
-- Agora: cada dinheiro recebido vira uma linha aqui. A distribuição entre as
-- parcelas é CALCULADA no app (enche a parcela mais antiga até o valor dela e o
-- que sobra vai pra próxima), não gravada. Cada parcela mostra de onde veio cada
-- pedaço (ex.: "870,57 do imposto da NF X + 129,43 do imposto da NF Y").
--
-- As colunas `valor_pago`/`paga_em` de vitor_fin_parcelas ficam como histórico;
-- o app não lê mais. Migration ADITIVA e idempotente. Sem DELETE: cancela-se.

create table if not exists public.vitor_fin_pagamentos (
  id uuid primary key default gen_random_uuid(),
  pago_em date not null,
  valor numeric(14, 2) not null check (valor > 0),
  -- dinheiro: em conta/Pix; imposto_nf: imposto de uma NF pago pelo Vitor e
  -- abatido do acordo; acordo: quitação combinada entre as partes.
  origem text not null check (origem in ('dinheiro', 'imposto_nf', 'acordo')),
  nota_id uuid references public.vitor_fin_notas (id),
  observacao text,
  cancelado_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((origem = 'imposto_nf') = (nota_id is not null))
);
-- Ordem da cascata: data do pagamento, depois ordem de lançamento.
create index if not exists vitor_fin_pagamentos_ordem_idx
  on public.vitor_fin_pagamentos (pago_em, created_at);

drop trigger if exists vitor_fin_pagamentos_touch_updated_at on public.vitor_fin_pagamentos;
create trigger vitor_fin_pagamentos_touch_updated_at
  before update on public.vitor_fin_pagamentos
  for each row execute function public.vitor_fin_touch_updated_at();

alter table public.vitor_fin_pagamentos enable row level security;
revoke all on public.vitor_fin_pagamentos from anon, authenticated;
grant select, insert, update on public.vitor_fin_pagamentos to financas_app;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
      and tablename = 'vitor_fin_pagamentos' and policyname = 'vitor_fin_pagamentos_app') then
    create policy vitor_fin_pagamentos_app on public.vitor_fin_pagamentos
      for all to financas_app using (true) with check (true);
  end if;
end
$$;

-- Trilha passa a aceitar a entidade "pagamento" e a ação "lancar_pagamento".
alter table public.vitor_fin_eventos drop constraint if exists vitor_fin_eventos_entidade_check;
alter table public.vitor_fin_eventos add constraint vitor_fin_eventos_entidade_check
  check (entidade in ('nota', 'parcela', 'pagamento'));
alter table public.vitor_fin_eventos drop constraint if exists vitor_fin_eventos_acao_check;
alter table public.vitor_fin_eventos add constraint vitor_fin_eventos_acao_check
  check (acao in ('criar', 'editar', 'pagar_imposto', 'cancelar', 'pagar_parcela', 'lancar_pagamento'));
