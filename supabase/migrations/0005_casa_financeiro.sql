-- Dados financeiros da casa do /admin/financas (fases 1 a 4; na fase 1, só leitura).
--
-- Schema próprio `casa_fin`: o projeto é compartilhado com outras apps e este
-- schema NÃO deve entrar em "Exposed schemas" da API. Migration ADITIVA: não
-- toca em vitor_fin_* nem em nada de public.
--
-- Segurança:
--   * anon, authenticated e PUBLIC sem USAGE no schema e sem privilégio em nada.
--   * financas_app (acordo 4trip, usado também pelo login do sócio) sem acesso.
--   * casa_app  (o site): SELECT, e só SELECT. Fase 1 é leitura.
--   * casa_etl  (carga local, nunca na Vercel): SELECT/INSERT/UPDATE/DELETE.
--   * RLS ligado em toda tabela, policy por papel (sem BYPASSRLS).
--   * Views com security_invoker: a RLS das tabelas vale para quem consulta.

create schema if not exists casa_fin;
revoke all on schema casa_fin from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'casa_app') then
    create role casa_app login noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'casa_etl') then
    create role casa_etl login noinherit;
  end if;
end
$$;
grant usage on schema casa_fin to casa_app, casa_etl;

-- ---------- origem dos dados ----------

create table if not exists casa_fin.importacao (
  id uuid primary key default gen_random_uuid(),
  fonte text not null check (fonte in ('domus_sqlite', 'domus_md', 'domus_regras', 'upload', 'manual')),
  descricao text,
  sha256 text,                           -- do arquivo-fonte (SQLite, .md, PDF)
  iniciada_em timestamptz not null default now(),
  concluida_em timestamptz,
  -- em_revisao/descartada: upload da fase 3 (parseado, esperando o Vitor confirmar)
  status text not null default 'em_andamento'
    check (status in ('em_andamento', 'em_revisao', 'ok', 'falhou', 'simulada', 'descartada')),
  resumo jsonb,                          -- contagens e resultado das checagens
  ator text not null                     -- quem rodou (e-mail ou "domus-etl")
);

-- Documento de origem (fatura PDF, extrato, contracheque). Fase 1 só registra
-- metadados; o arquivo segue no Domus. Fase 3: bytes em documento_arquivo.
create table if not exists casa_fin.documento (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('fatura', 'extrato', 'contracheque', 'outro')),
  formato text not null check (formato in ('pdf', 'csv', 'ofx', 'xlsx', 'json', 'md')),
  competencia date,
  nome_arquivo text not null,
  sha256 text unique,
  storage_path text,                          -- reservado (Storage); a fase 3 usa documento_arquivo
  tamanho_bytes int check (tamanho_bytes > 0),
  -- ciclo do upload (fase 3). Documento só registrado (fase 1, arquivo no Domus) = 'registrado'.
  status text not null default 'registrado' check (status in
    ('registrado', 'recebido', 'processando', 'em_revisao', 'importado', 'falhou', 'descartado')),
  erro text,
  enviado_por text,
  recebido_em timestamptz not null default now(),
  importacao_id uuid references casa_fin.importacao (id)
);

-- Bytes do arquivo enviado pelo admin (fase 3). Fica no Postgres, atrás do mesmo
-- papel e da mesma RLS, em vez de num bucket com service role. Teto de 10 MB.
create table if not exists casa_fin.documento_arquivo (
  documento_id uuid primary key references casa_fin.documento (id) on delete cascade,
  conteudo bytea not null check (octet_length(conteudo) <= 10485760)
);

-- ---------- cadastros ----------

create table if not exists casa_fin.pessoa (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  tipo text not null check (tipo in ('titular', 'dependente', 'coletivo', 'terceiro')),
  ativa boolean not null default true
);

create table if not exists casa_fin.instituicao (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  -- a conta-hub cujo extrato não nomeia a contraparte ("PDF cego")
  extrato_identifica_contraparte boolean not null default true
);

-- Conta de depósito/pagamento (fonte de extrato).
create table if not exists casa_fin.conta (
  id uuid primary key default gen_random_uuid(),
  instituicao_id uuid not null references casa_fin.instituicao (id),
  titular_id uuid not null references casa_fin.pessoa (id),
  tipo text not null check (tipo in ('corrente', 'poupanca', 'pagamento', 'investimento')),
  apelido text not null,
  final text check (final ~ '^[0-9]{4}$'),   -- só os 4 últimos dígitos, nunca o número
  codigo_origem text not null unique,         -- valor de lancamento.conta no SQLite
  ativa boolean not null default true
);

-- Conta de cartão = a unidade da fatura (não o plástico).
create table if not exists casa_fin.cartao_conta (
  id uuid primary key default gen_random_uuid(),
  instituicao_id uuid not null references casa_fin.instituicao (id),
  titular_id uuid not null references casa_fin.pessoa (id),
  apelido text not null,
  papel text check (papel in ('casa_pessoal', 'trabalho', 'nao_usar')),
  papel_desde date,
  codigo_origem text not null unique,         -- "banco/titular" do SQLite
  ativa boolean not null default true,
  check ((papel is null) = (papel_desde is null))
);

-- Plástico (físico, adicional, virtual) de uma conta de cartão.
create table if not exists casa_fin.cartao (
  id uuid primary key default gen_random_uuid(),
  cartao_conta_id uuid not null references casa_fin.cartao_conta (id),
  final text not null check (final ~ '^[0-9]{4}$'),
  usuario_id uuid references casa_fin.pessoa (id),
  tipo text check (tipo in ('fisico', 'adicional', 'virtual')),
  confirmacao text not null default 'deduzido'
    check (confirmacao in ('confirmado', 'deduzido', 'desconhecido')),
  unique (cartao_conta_id, final)
);

-- Categoria com subcategoria (pai_id) e merge de relatório (agrupar_em_id).
create table if not exists casa_fin.categoria (
  id uuid primary key default gen_random_uuid(),
  nome text not null,                         -- com o emoji, como no Domus
  pai_id uuid references casa_fin.categoria (id),
  agrupar_em_id uuid references casa_fin.categoria (id),
  investigar boolean not null default false,  -- a worklist "A investigar"
  ordem int not null default 100
);
create unique index if not exists categoria_nome_uq
  on casa_fin.categoria (coalesce(pai_id, '00000000-0000-0000-0000-000000000000'::uuid), nome);

-- ---------- competência ----------

create table if not exists casa_fin.competencia_status (
  competencia date primary key check (extract(day from competencia) = 1),
  faturas text not null default 'pendente' check (faturas in ('completo', 'parcial', 'pendente')),
  extratos text not null default 'pendente' check (extratos in ('completo', 'parcial', 'pendente')),
  fechamento text not null default 'pendente' check (fechamento in ('fechado', 'aguardando', 'pendente')),
  essencialidade text not null default 'pendente' check (essencialidade in ('calculada', 'pendente')),
  motivo text,                                -- ex.: "aguardando extrato da conta-hub"
  atualizado_em timestamptz not null default now()
);

-- ---------- faturas ----------

create table if not exists casa_fin.fatura (
  id uuid primary key default gen_random_uuid(),
  cartao_conta_id uuid not null references casa_fin.cartao_conta (id),
  competencia date not null check (extract(day from competencia) = 1),
  vencimento date not null,
  total_pagar numeric(14, 2) not null,
  consumo numeric(14, 2) not null,
  juros numeric(14, 2) not null default 0,
  multa numeric(14, 2) not null default 0,
  limite_total numeric(14, 2),
  limite_usado numeric(14, 2),
  saldo_aberto numeric(14, 2),                -- parcelas futuras declaradas pelo banco
  -- 'itens': há fatura_item; 'resumo': só cabeçalho + fatura_resumo_categoria (meses antigos)
  granularidade text not null check (granularidade in ('itens', 'resumo')),
  documento_id uuid references casa_fin.documento (id),
  importacao_id uuid not null references casa_fin.importacao (id),
  unique (cartao_conta_id, competencia)
);

create table if not exists casa_fin.fatura_item (
  id uuid primary key default gen_random_uuid(),
  fatura_id uuid not null references casa_fin.fatura (id) on delete cascade,
  origem_chave text not null unique,          -- hash estável, ver §7.4
  cartao_id uuid references casa_fin.cartao (id),
  data_compra date,
  descricao text not null,
  parcela_atual smallint check (parcela_atual > 0),
  parcela_total smallint check (parcela_total > 0),
  valor numeric(14, 2) not null,              -- + débito · − crédito/pagamento
  categoria_id uuid references casa_fin.categoria (id),
  pessoa_id uuid references casa_fin.pessoa (id),   -- null = sem dono
  centro_custo text check (centro_custo in ('familia', 'trabalho', 'divida', 'interno', 'naosei')),
  essencialidade smallint check (essencialidade between 0 and 5),
  essencialidade_motivo text,
  pista text,                                 -- worklist "A investigar"
  importacao_id uuid not null references casa_fin.importacao (id),
  check ((parcela_atual is null) = (parcela_total is null)),
  check (parcela_atual is null or parcela_atual <= parcela_total)
);
create index if not exists fatura_item_fatura_idx on casa_fin.fatura_item (fatura_id);
create index if not exists fatura_item_categoria_idx on casa_fin.fatura_item (categoria_id);

-- Meses sem itens (granularidade = 'resumo'): categoria aproximada do .md.
create table if not exists casa_fin.fatura_resumo_categoria (
  fatura_id uuid not null references casa_fin.fatura (id) on delete cascade,
  categoria_id uuid not null references casa_fin.categoria (id),
  valor numeric(14, 2) not null,
  aproximado boolean not null default true,
  primary key (fatura_id, categoria_id)
);

-- Projeção de parcelas futuras calculada na importação (regra do §1.2-12).
create table if not exists casa_fin.fatura_parcela_futura (
  fatura_id uuid not null references casa_fin.fatura (id) on delete cascade,
  mes date not null check (extract(day from mes) = 1),
  valor numeric(14, 2) not null check (valor >= 0),
  primary key (fatura_id, mes)
);

-- ---------- extratos ----------

create table if not exists casa_fin.lancamento (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null references casa_fin.conta (id),
  origem_chave text not null unique,
  competencia date not null check (extract(day from competencia) = 1),
  data date not null,
  descricao text not null,
  detalhe text,
  valor numeric(14, 2) not null,              -- + entrada · − saída
  categoria_id uuid references casa_fin.categoria (id),
  fluxo text not null check (fluxo in ('receita', 'despesa', 'cartao', 'interno', 'sem_nome')),
  -- quebra do interno em financiamento (explícita; o Domus deduz por LIKE na categoria)
  interno_tipo text check (interno_tipo in
    ('transferencia', 'poupanca', 'emprestimo', 'reembolso', 'outros')),
  par_id uuid references casa_fin.lancamento (id),  -- a outra ponta da transferência
  contraparte text,
  essencialidade smallint check (essencialidade between 0 and 5),
  essencialidade_motivo text,
  importacao_id uuid not null references casa_fin.importacao (id),
  -- trava de sinal: receita nunca sai. Despesa pode entrar positiva (estorno,
  -- rateio recebido), que o fechamento soma na despesa e abate do déficit.
  check (not (fluxo = 'receita' and valor < 0)),
  check ((fluxo = 'interno') = (interno_tipo is not null))
);
create index if not exists lancamento_comp_idx on casa_fin.lancamento (competencia, conta_id);

-- ---------- regras (só leitura na fase 1; a régua viva continua no Domus) ----------

create table if not exists casa_fin.regra_categoria (
  id uuid primary key default gen_random_uuid(),
  padrao text not null,                       -- regex, case-insensitive
  escopo text not null check (escopo in ('fatura', 'extrato', 'ambos')),
  categoria_id uuid not null references casa_fin.categoria (id),
  pessoa_id uuid references casa_fin.pessoa (id),
  centro_custo text check (centro_custo in ('familia', 'trabalho', 'divida', 'interno', 'naosei')),
  ordem int not null,
  fonte text,
  ativa boolean not null default true
);

create table if not exists casa_fin.regra_essencialidade (
  id uuid primary key default gen_random_uuid(),
  padrao text not null,
  nota smallint not null check (nota between 0 and 5),
  motivo text not null,
  ordem int not null unique,
  ativa boolean not null default true
);

-- ---------- overrides (confirmação humana vence regra) ----------

create table if not exists casa_fin.override (
  id uuid primary key default gen_random_uuid(),
  alvo text not null check (alvo in ('fatura_item', 'lancamento')),
  origem_chave text not null,                 -- aponta para a linha mesmo após reimportar
  categoria_id uuid references casa_fin.categoria (id),
  pessoa_id uuid references casa_fin.pessoa (id),
  centro_custo text check (centro_custo in ('familia', 'trabalho', 'divida', 'interno', 'naosei')),
  fluxo text check (fluxo in ('receita', 'despesa', 'cartao', 'interno', 'sem_nome')),
  interno_tipo text check (interno_tipo in
    ('transferencia', 'poupanca', 'emprestimo', 'reembolso', 'outros')),
  essencialidade smallint check (essencialidade between 0 and 5),
  contraparte text,
  nota text,
  fonte text not null,                        -- "Vitor 04/10", arquivo de origem
  criado_em timestamptz not null default now(),
  cancelado_em timestamptz,                   -- sem DELETE: cancela-se
  unique (alvo, origem_chave)
);

-- ---------- leitura do mês ----------

create table if not exists casa_fin.insight (
  id uuid primary key default gen_random_uuid(),
  competencia date not null check (extract(day from competencia) = 1),
  escopo text not null check (escopo in ('consolidado', 'fatura', 'fechamento', 'essencialidade')),
  fatura_id uuid references casa_fin.fatura (id) on delete cascade,
  tipo text not null check (tipo in ('atencao', 'recomendacao', 'nota_positiva', 'nota_kpi', 'status')),
  tom text not null default 'neutro' check (tom in ('alerta', 'positivo', 'neutro')),
  titulo text,
  valor_rotulo text,
  corpo_md text not null,
  ordem int not null,
  origem text not null check (origem in ('domus_md', 'admin')),
  fonte_arquivo text,
  importacao_id uuid references casa_fin.importacao (id),
  atualizado_em timestamptz not null default now(),
  check ((escopo = 'fatura') = (fatura_id is not null))
);
create unique index if not exists insight_posicao_uq on casa_fin.insight
  (competencia, escopo, coalesce(fatura_id, '00000000-0000-0000-0000-000000000000'::uuid), tipo, ordem);

-- =====================================================================
-- FASES 2 A 4 — tabelas criadas agora, vazias, para não haver migração
-- destrutiva depois. Na fase 1 o casa_app só lê (e não há o que ler).
-- =====================================================================

alter table casa_fin.documento
  add column if not exists conta_id uuid references casa_fin.conta (id),
  add column if not exists cartao_conta_id uuid references casa_fin.cartao_conta (id);
alter table casa_fin.importacao
  add column if not exists documento_id uuid references casa_fin.documento (id);

-- ---------- fase 3: ingestão pelo admin ----------

-- Resultado do parser, antes de virar dado: o Vitor revisa e confirma. A
-- promoção para fatura/fatura_item/lancamento é uma função security definer
-- (migration da fase 3), com o mesmo código de carga do ETL.
create table if not exists casa_fin.ingestao_linha (
  id uuid primary key default gen_random_uuid(),
  importacao_id uuid not null references casa_fin.importacao (id) on delete cascade,
  alvo text not null check (alvo in ('fatura', 'fatura_item', 'lancamento', 'contracheque', 'contracheque_rubrica')),
  ordem int not null,
  dados jsonb not null,                       -- a linha parseada + classificação sugerida
  problema text,                              -- ex.: "sem regra de categoria", "duplicada"
  decisao text not null default 'pendente'
    check (decisao in ('pendente', 'aceita', 'editada', 'descartada')),
  unique (importacao_id, alvo, ordem)
);

-- Trilha append-only de toda escrita feita pelo admin (fases 2 a 4), no padrão
-- de vitor_fin_eventos: o casa_app só terá SELECT/INSERT.
create table if not exists casa_fin.evento (
  id uuid primary key default gen_random_uuid(),
  tabela text not null,
  registro_id uuid not null,
  acao text not null,
  ator_email text not null,                   -- da sessão no servidor, nunca do form
  antes jsonb,
  depois jsonb,
  criado_em timestamptz not null default now()
);
create index if not exists evento_criado_idx on casa_fin.evento (criado_em desc);

-- ---------- fase 2: parâmetros e saldos ----------

-- Parâmetros do planejamento: reserva mínima, horizonte da projeção,
-- tolerâncias da conciliação, antecedência dos avisos.
create table if not exists casa_fin.parametro (
  chave text primary key,
  valor jsonb not null,
  descricao text,
  atualizado_em timestamptz not null default now()
);
insert into casa_fin.parametro (chave, valor, descricao) values
  ('reserva_minima', '0', 'R$ que nunca conta como disponível para gastar (decisão: começa em 0)'),
  ('horizonte_meses', '6', 'meses da projeção de caixa (tela de Previsões: 6, a partir do mês seguinte ao último carregado)'),
  ('guardar_por_mes', '0', 'R$ por mês que a tela "Quanto posso gastar" separa antes do livre (editável na tela)'),
  ('conciliacao', '{"tolerancia_pct": 0.01, "tolerancia_min": 5, "janela_dias": 5}', 'sugestão automática previsto × realizado')
on conflict (chave) do nothing;

-- Saldo de conta numa data (ponto de partida da projeção de caixa).
create table if not exists casa_fin.conta_saldo (
  conta_id uuid not null references casa_fin.conta (id),
  data date not null,
  saldo numeric(14, 2) not null,
  fonte text not null check (fonte in ('extrato', 'manual', 'calculado')),
  documento_id uuid references casa_fin.documento (id),
  primary key (conta_id, data)
);

-- ---------- fase 4: dívidas e contratos ----------

-- Um contrato de crédito, ou um compromisso parcelado a pagar ou a receber.
-- Parcelado de cartão NÃO entra aqui: já é projetado de fatura_parcela_futura
-- (v_divida junta os dois na migration da fase 4).
create table if not exists casa_fin.contrato (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in (
    'consignado_folha',        -- descontado no contracheque, nunca passa por extrato
    'emprestimo_pessoal',      -- crédito em conta, parcela debitada/boleto
    'consignado_conta',
    'negociacao_cartao',       -- renegociação/acordo de fatura
    'financiamento_familiar',  -- parcela a parente, sem taxa formal
    'imposto_parcelado',
    'acordo',                  -- acordo entre partes (o acordo 4trip NÃO entra: decisão do Vitor)
    'outro')),
  direcao text not null default 'pagar' check (direcao in ('pagar', 'receber')),
  titular_id uuid not null references casa_fin.pessoa (id),
  instituicao_id uuid references casa_fin.instituicao (id),
  credor text,                                -- quando não é instituição cadastrada
  apelido text not null,
  identificador text,                         -- nº do contrato/ADE, rubrica da folha
  ref_externa text,                           -- referência a outro sistema, se houver
  principal numeric(14, 2) check (principal > 0),    -- valor tomado/liberado
  contratado_em date,
  primeira_parcela date,
  n_parcelas smallint check (n_parcelas > 0),
  valor_parcela numeric(14, 2) check (valor_parcela > 0),
  taxa_mensal numeric(9, 6) check (taxa_mensal >= 0),  -- 0,011 = 1,10% a.m.
  cet_anual numeric(9, 6) check (cet_anual >= 0),
  sistema text check (sistema in ('price', 'sac', 'sem_juros', 'outro')),
  forma_pagamento text check (forma_pagamento in ('folha', 'debito_conta', 'boleto', 'pix', 'fatura')),
  conta_id uuid references casa_fin.conta (id),        -- de onde sai a parcela
  situacao text not null default 'ativo'
    check (situacao in ('ativo', 'quitado', 'renegociado', 'cancelado')),
  quitado_em date,
  substituido_por_id uuid references casa_fin.contrato (id),  -- refinanciamento: trocou de credor/prazo
  observacao text,
  fonte text not null,                        -- "contracheque ago/26", "extrato ADE", "Vitor 04/10"
  documento_id uuid references casa_fin.documento (id),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check ((situacao = 'quitado') = (quitado_em is not null)),
  check (instituicao_id is not null or credor is not null)
);

-- Cronograma: uma linha por parcela, gerada do contrato (price/sac) ou lida do
-- documento. O status (paga/atrasada) vem da conciliação, não é gravado aqui.
create table if not exists casa_fin.contrato_parcela (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references casa_fin.contrato (id) on delete cascade,
  numero smallint not null check (numero > 0),
  vencimento date not null,
  valor numeric(14, 2) not null check (valor > 0),
  amortizacao numeric(14, 2),
  juros numeric(14, 2),
  saldo_apos numeric(14, 2),
  origem text not null default 'calculada' check (origem in ('calculada', 'documento', 'manual')),
  unique (contrato_id, numero)
);

-- Saldo devedor informado por uma fonte numa data (extrato do contrato, app do
-- banco, simulação de quitação do credor). Vence o calculado na simulação.
create table if not exists casa_fin.contrato_posicao (
  contrato_id uuid not null references casa_fin.contrato (id) on delete cascade,
  data date not null,
  saldo_devedor numeric(14, 2) not null check (saldo_devedor >= 0),
  valor_quitacao numeric(14, 2) check (valor_quitacao >= 0),  -- cotação de quitação do credor
  parcelas_restantes smallint,
  fonte text not null,
  documento_id uuid references casa_fin.documento (id),
  primary key (contrato_id, data)
);

-- Contracheque: o consignado em folha só aparece aqui.
create table if not exists casa_fin.contracheque (
  id uuid primary key default gen_random_uuid(),
  pessoa_id uuid not null references casa_fin.pessoa (id),
  competencia date not null check (extract(day from competencia) = 1),  -- da folha
  data_credito date,                          -- competência N cai no início de N+1
  bruto numeric(14, 2) not null,
  descontos numeric(14, 2) not null,
  liquido numeric(14, 2) not null,
  documento_id uuid references casa_fin.documento (id),
  importacao_id uuid references casa_fin.importacao (id),
  unique (pessoa_id, competencia),
  check (liquido = bruto - descontos)
);

create table if not exists casa_fin.contracheque_rubrica (
  id uuid primary key default gen_random_uuid(),
  contracheque_id uuid not null references casa_fin.contracheque (id) on delete cascade,
  codigo text not null,
  descricao text not null,
  natureza text not null check (natureza in ('provento', 'desconto')),
  valor numeric(14, 2) not null check (valor >= 0),
  recorrente boolean not null default true,   -- 13º e férias = false
  parcela_atual smallint,
  parcela_total smallint,
  contrato_id uuid references casa_fin.contrato (id)   -- rubrica de consignado → contrato
);

-- ---------- fase 2: previsões e conciliação ----------

-- Regra que gera previsões (salário todo dia 1, aluguel todo dia 10...).
-- O form "Lançar previsão" grava aqui: uma vez = inicio e fim no mesmo mês;
-- todo mês = fim null; por N meses = fim no N-ésimo mês. "Confirmada" = certeza
-- 'confirmada'; não confirmada = 'provavel'. Remover = ativa false (sem DELETE).
create table if not exists casa_fin.recorrencia (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('receita', 'despesa')),
  descricao text not null,
  valor numeric(14, 2) not null check (valor > 0),
  dia_do_mes smallint check (dia_do_mes between 1 and 31),   -- null = no mês, sem dia certo (o form da tela só pede o mês)
  intervalo_meses smallint not null default 1 check (intervalo_meses > 0),
  inicio date not null,
  fim date,
  certeza text not null default 'confirmada' check (certeza in ('confirmada', 'provavel', 'incerta')),
  categoria_id uuid references casa_fin.categoria (id),
  conta_id uuid references casa_fin.conta (id),
  cartao_conta_id uuid references casa_fin.cartao_conta (id),
  pessoa_id uuid references casa_fin.pessoa (id),
  -- fase 4: o compromisso vira contrato e a recorrência sai da projeção
  contrato_id uuid references casa_fin.contrato (id),
  ativa boolean not null default true,
  check (fim is null or fim >= inicio)
);

-- Lançamento PREVISTO: receita ou despesa futura, avulsa ou gerada por uma
-- recorrência. Separado do realizado (lancamento/fatura_item); a ligação entre
-- os dois é a conciliação. O status (pendente/parcial/realizado/atrasado) é
-- derivado da conciliação, não gravado.
create table if not exists casa_fin.previsto (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('receita', 'despesa')),
  descricao text not null,
  valor numeric(14, 2) not null check (valor > 0),   -- sempre positivo; o tipo dá o sentido
  data_prevista date not null,
  certeza text not null default 'confirmada' check (certeza in ('confirmada', 'provavel', 'incerta')),
  recorrencia_id uuid references casa_fin.recorrencia (id),
  categoria_id uuid references casa_fin.categoria (id),
  conta_id uuid references casa_fin.conta (id),
  cartao_conta_id uuid references casa_fin.cartao_conta (id),
  pessoa_id uuid references casa_fin.pessoa (id),
  observacao text,
  cancelado_em timestamptz,                   -- sem DELETE: cancela-se
  criado_em timestamptz not null default now()
);
create unique index if not exists previsto_recorrencia_uq
  on casa_fin.previsto (recorrencia_id, data_prevista) where recorrencia_id is not null;
create index if not exists previsto_data_idx on casa_fin.previsto (data_prevista);

-- Previsto (ou parcela de contrato) × realizado. Aceita parcial e vários-para-um.
create table if not exists casa_fin.conciliacao (
  id uuid primary key default gen_random_uuid(),
  previsto_id uuid references casa_fin.previsto (id),
  contrato_parcela_id uuid references casa_fin.contrato_parcela (id),
  lancamento_id uuid references casa_fin.lancamento (id),
  fatura_item_id uuid references casa_fin.fatura_item (id),
  contracheque_rubrica_id uuid references casa_fin.contracheque_rubrica (id),
  valor numeric(14, 2) not null check (valor > 0),
  modo text not null check (modo in ('automatica', 'manual')),
  confirmada boolean not null default false,  -- automática só conta depois de confirmada
  criado_em timestamptz not null default now(),
  cancelado_em timestamptz,
  check (num_nonnulls(previsto_id, contrato_parcela_id) = 1),
  check (num_nonnulls(lancamento_id, fatura_item_id, contracheque_rubrica_id) = 1)
);

-- Teto de gasto por mês: por categoria OU por faixa de essencialidade.
create table if not exists casa_fin.orcamento (
  id uuid primary key default gen_random_uuid(),
  competencia date not null check (extract(day from competencia) = 1),
  categoria_id uuid references casa_fin.categoria (id),
  faixa_essencialidade smallint check (faixa_essencialidade between 0 and 5),
  teto numeric(14, 2) not null check (teto >= 0),
  check (num_nonnulls(categoria_id, faixa_essencialidade) = 1)
);
create unique index if not exists orcamento_uq on casa_fin.orcamento
  (competencia, coalesce(categoria_id, '00000000-0000-0000-0000-000000000000'::uuid),
   coalesce(faixa_essencialidade, -1));

-- Simulação de quitação salva (o Vitor compara ao longo do tempo).
create table if not exists casa_fin.simulacao_quitacao (
  id uuid primary key default gen_random_uuid(),
  data_base date not null,
  valor_disponivel numeric(14, 2),            -- quanto ele tem para quitar (opcional)
  parametros jsonb not null,
  resultado jsonb not null,                   -- por contrato: saldo, juros evitados, parcela liberada
  criado_em timestamptz not null default now()
);

-- ---------- fase 2: alertas ----------

create table if not exists casa_fin.alerta_regra (
  tipo text primary key check (tipo in (
    'fatura_vencendo', 'limite_alto', 'juros_ou_multa', 'previsto_atrasado',
    'receita_nao_chegou', 'caixa_negativo_projetado', 'orcamento_estourado',
    'fora_da_regra_novo', 'contrato_terminando', 'parcela_contrato_vencendo',
    'worklist_alta', 'fechamento_nao_confere', 'documento_pendente',
    -- tela de Previsões (fase 2)
    'contas_acima_receita', 'meses_apertados', 'receita_nao_confirmada',
    'parcelas_acima_pct_receita')),
  ativa boolean not null default true,
  parametros jsonb not null default '{}'      -- ex.: {"dias_antes": 3}, {"limite_pct": 90}
);

-- Toda regra nasce ativa; `alerta.tipo` referencia esta tabela, então o tipo
-- precisa existir aqui antes do primeiro alerta. Os quatro últimos são os da
-- tela de Previsões, calculados na leitura sobre a projeção.
insert into casa_fin.alerta_regra (tipo, parametros) values
  ('fatura_vencendo', '{"dias_antes": 3}'),
  ('limite_alto', '{"limite_pct": 90}'),
  ('juros_ou_multa', '{}'),
  ('previsto_atrasado', '{}'),
  ('receita_nao_chegou', '{"dias_depois": 5}'),
  ('caixa_negativo_projetado', '{}'),
  ('orcamento_estourado', '{"avisos_pct": [80, 100]}'),
  ('fora_da_regra_novo', '{}'),
  ('contrato_terminando', '{}'),
  ('parcela_contrato_vencendo', '{"dias_antes": 3}'),
  ('worklist_alta', '{"limite_pct": 10}'),
  ('fechamento_nao_confere', '{}'),
  ('documento_pendente', '{}'),
  ('contas_acima_receita', '{}'),
  ('meses_apertados', '{}'),
  ('receita_nao_confirmada', '{}'),
  ('parcelas_acima_pct_receita', '{"limite_pct": 10}')
on conflict (tipo) do nothing;

create table if not exists casa_fin.alerta (
  id uuid primary key default gen_random_uuid(),
  tipo text not null references casa_fin.alerta_regra (tipo),
  severidade text not null check (severidade in ('info', 'atencao', 'urgente')),
  chave text not null unique,                 -- deduplicação: tipo + alvo + período
  titulo text not null,
  corpo text not null,
  referencia jsonb,                           -- {"tabela": "fatura", "id": "..."}
  criado_em timestamptz not null default now(),
  visto_em timestamptz,
  resolvido_em timestamptz
);
create index if not exists alerta_aberto_idx on casa_fin.alerta (criado_em desc) where resolvido_em is null;

-- ---------- views (security_invoker: a RLS das tabelas vale para quem lê) ----------

-- Item de fatura com override aplicado.
create or replace view casa_fin.v_item with (security_invoker = true) as
select i.id, i.origem_chave, f.id as fatura_id, f.competencia, f.cartao_conta_id,
       cc.titular_id, cc.papel, cc.papel_desde, i.cartao_id, i.data_compra, i.descricao,
       i.parcela_atual, i.parcela_total, i.valor,
       coalesce(o.categoria_id, i.categoria_id) as categoria_id,
       coalesce(o.pessoa_id, i.pessoa_id) as pessoa_id,
       coalesce(o.centro_custo, i.centro_custo) as centro_custo,
       coalesce(o.essencialidade, i.essencialidade) as essencialidade,
       i.essencialidade_motivo, i.pista, (o.id is not null) as tem_override
  from casa_fin.fatura_item i
  join casa_fin.fatura f on f.id = i.fatura_id
  join casa_fin.cartao_conta cc on cc.id = f.cartao_conta_id
  left join casa_fin.override o
    on o.alvo = 'fatura_item' and o.origem_chave = i.origem_chave and o.cancelado_em is null;

-- Lançamento de extrato com override aplicado.
create or replace view casa_fin.v_lancamento with (security_invoker = true) as
select l.id, l.origem_chave, l.conta_id, c.titular_id, l.competencia, l.data, l.descricao,
       l.detalhe, l.valor,
       coalesce(o.categoria_id, l.categoria_id) as categoria_id,
       coalesce(o.fluxo, l.fluxo) as fluxo,
       coalesce(o.interno_tipo, l.interno_tipo) as interno_tipo,
       coalesce(o.contraparte, l.contraparte) as contraparte,
       coalesce(o.essencialidade, l.essencialidade) as essencialidade,
       l.essencialidade_motivo, l.par_id, (o.id is not null) as tem_override
  from casa_fin.lancamento l
  join casa_fin.conta c on c.id = l.conta_id
  left join casa_fin.override o
    on o.alvo = 'lancamento' and o.origem_chave = l.origem_chave and o.cancelado_em is null;

-- Base de gasto (essencialidade, comparativo, filtros cruzados): item > 0 + saída
-- de extrato despesa/sem_nome — a mesma base do build_essencialidade.py.
create or replace view casa_fin.v_gasto with (security_invoker = true) as
select 'fatura'::text as origem, id, origem_chave, competencia, titular_id,
       cartao_conta_id, null::uuid as conta_id, descricao, valor,
       categoria_id, pessoa_id, centro_custo, null::text as fluxo, essencialidade
  from casa_fin.v_item where valor > 0
union all
select 'extrato', id, origem_chave, competencia, titular_id,
       null, conta_id, descricao, -valor,
       categoria_id, null, null, fluxo, essencialidade
  from casa_fin.v_lancamento where valor < 0 and fluxo in ('despesa', 'sem_nome');

-- O cartão do mês (= v_cartao_mes do Domus).
create or replace view casa_fin.v_cartao_mes with (security_invoker = true) as
select competencia,
       sum(total_pagar) as a_pagar, sum(consumo) as consumo,
       sum(juros + multa) as encargos, sum(saldo_aberto) as divida_futura,
       sum(limite_usado) as limite_usado, sum(limite_total) as limite_total
  from casa_fin.fatura group by competencia;

-- O fechamento (= db/fechamento.py). Só faz sentido com competencia_status.fechamento = 'fechado'.
create or replace view casa_fin.v_fechamento with (security_invoker = true) as
with f as (
  select competencia,
    coalesce(sum(valor) filter (where fluxo = 'receita'), 0) as receita,
    coalesce(sum(valor) filter (where fluxo = 'despesa'), 0) as despesa,
    coalesce(sum(valor) filter (where fluxo = 'cartao'), 0) as pagto_cartao,
    coalesce(sum(valor) filter (where fluxo = 'sem_nome' and valor > 0), 0) as cego_in,
    coalesce(sum(valor) filter (where fluxo = 'sem_nome' and valor < 0), 0) as cego_out,
    coalesce(sum(valor) filter (where fluxo = 'interno'), 0) as interno,
    coalesce(sum(valor) filter (where interno_tipo = 'poupanca'), 0) as poupanca,
    coalesce(sum(valor) filter (where interno_tipo = 'emprestimo'), 0) as emprestimo,
    coalesce(sum(valor) filter (where interno_tipo = 'reembolso'), 0) as reembolso,
    coalesce(sum(valor) filter (where interno_tipo = 'transferencia'), 0) as transf_pareada,
    coalesce(sum(valor), 0) as variacao_saldo
  from casa_fin.v_lancamento group by competencia
)
select f.*,
       receita + despesa + pagto_cartao + cego_in + cego_out as deficit_operacional,
       interno - poupanca - emprestimo - reembolso - transf_pareada as financiamento_outros,
       abs((receita + despesa + pagto_cartao + cego_in + cego_out + interno) - variacao_saldo) < 0.02 as confere,
       receita + despesa - coalesce(c.consumo, 0) as resultado_competencia,
       case when abs(despesa) + abs(cego_out) = 0 then 0
            else round(100 * abs(despesa) / (abs(despesa) + abs(cego_out)), 1) end as cobertura
  from f left join casa_fin.v_cartao_mes c using (competencia);

-- ---------- RLS e privilégios ----------

do $$
declare t text;
begin
  foreach t in array array['importacao', 'documento', 'pessoa', 'instituicao', 'conta',
    'cartao_conta', 'cartao', 'categoria', 'competencia_status', 'fatura', 'fatura_item',
    'fatura_resumo_categoria', 'fatura_parcela_futura', 'lancamento', 'regra_categoria',
    'regra_essencialidade', 'override', 'insight',
    -- fases 2 a 4: criadas vazias agora; o casa_app só ganha escrita na migration da fase
    'documento_arquivo', 'ingestao_linha', 'evento', 'parametro', 'conta_saldo',
    'contrato', 'contrato_parcela', 'contrato_posicao', 'contracheque', 'contracheque_rubrica',
    'recorrencia', 'previsto', 'conciliacao', 'orcamento', 'simulacao_quitacao',
    'alerta_regra', 'alerta']
  loop
    execute format('alter table casa_fin.%I enable row level security', t);
    execute format('alter table casa_fin.%I force row level security', t);
    execute format('revoke all on casa_fin.%I from public, anon, authenticated', t);
    if not exists (select 1 from pg_policies where schemaname = 'casa_fin'
                   and tablename = t and policyname = t || '_app_select') then
      execute format('create policy %I on casa_fin.%I for select to casa_app using (true)',
                     t || '_app_select', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'casa_fin'
                   and tablename = t and policyname = t || '_etl_all') then
      execute format('create policy %I on casa_fin.%I for all to casa_etl using (true) with check (true)',
                     t || '_etl_all', t);
    end if;
  end loop;
end
$$;

grant select on all tables in schema casa_fin to casa_app;          -- tabelas + views
grant select, insert, update, delete on all tables in schema casa_fin to casa_etl;
revoke all on all tables in schema casa_fin from public, anon, authenticated;
-- financas_app (acordo 4trip / login do sócio) não recebe nada aqui. O teste
-- de resistência confere que ele é barrado.
