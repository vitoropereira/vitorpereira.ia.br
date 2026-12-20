# Financeiro dinâmico — fase 1 (estudo, PRD e spec técnico)

> **Status:** proposta, 2026-12-20. Nada implementado. A migration e o ETL descritos
> aqui são **propostas em texto**: nenhuma escrita no Supabase de produção sai deste PR.
>
> **Repo público.** Este documento não traz nenhum número real da família, final de
> cartão, nome de instituição financeira, nome de dependente nem conta bancária. Os
> exemplos são sintéticos. O mapeamento concreto (contas, cartões, totais de conferência)
> fica fora do git, com a sessão Domus.

---

## 1. Contexto e estudo

### 1.1 O que existe hoje (fora deste repo)

Todo mês o pipeline financeiro do Domus (repo privado, `memory/financeiro/`) gera um
**pacote de relatórios estáticos** (HTML + MD) sobre o dinheiro da casa:

| #   | Relatório                                      | Fonte dos números                           | Texto de leitura                                |
| --- | ---------------------------------------------- | ------------------------------------------- | ----------------------------------------------- |
| 1–3 | **Ficha por fatura** (uma por conta de cartão) | JSON classificado do PDF + SQLite           | escrito à mão no `build_fichas_AAAA_MM.py`      |
| 4   | **Consolidado da casa** (as faturas somadas)   | tabela `fatura` do SQLite + JSON            | escrito à mão no `build_consolidado_AAAA_MM.py` |
| 5   | **Fechamento de caixa**                        | `db/fechamento.py` sobre o SQLite           | escrito à mão no `build_fechamento_AAAA_MM.py`  |
| 6   | **Essencialidade** (escala 1–5)                | `db/build_essencialidade.py` sobre o SQLite | `essencialidade_textos_AAAA_MM.py`              |

Os dados já estão estruturados num **SQLite** (`db/financeiro.db`):

| Tabela        | Conteúdo                                                                                                                                                                 | Observação                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `fatura`      | 1 linha por conta de cartão × competência: total a pagar, consumo, juros, multa, limite total/usado, saldo em aberto (parcelas futuras), vencimento, PDF                 | `UNIQUE(banco, titular, comp)`                                                            |
| `fatura_item` | lançamentos da fatura: cartão (final), data, descrição, parcela x/y, valor (+débito/−crédito), categoria, subcategoria, pessoa, centro de custo, essencialidade + motivo | sem chave natural estável: `ingest_faturas.py` apaga e reinsere a fatura                  |
| `lancamento`  | lançamentos de extrato bancário: conta, titular, comp, data, descrição, detalhe, valor (+entrada/−saída), categoria, **fluxo**, essencialidade + motivo                  | `UNIQUE(conta, data, desc, detalhe, valor)`                                               |
| `regra`       | prevista para regras de categoria                                                                                                                                        | **vazia**: as regras vivem em `scripts/classify.py` e em `categorias-estabelecimentos.md` |
| views         | `v_fluxo_conta`, `v_fluxo_real`, `v_fatura_categoria`, `v_cartao_mes`                                                                                                    |                                                                                           |

Cobertura de meses (verificado no SQLite e no índice do `README.md` em 20/12/2026):

| Competência | Faturas no SQLite                                 | Itens de fatura                  | Extratos                  | Fechamento                          | Essencialidade |
| ----------- | ------------------------------------------------- | -------------------------------- | ------------------------- | ----------------------------------- | -------------- |
| abr–jun/26  | **não** (só `.md`/`.html` de uma conta de cartão) | não                              | não                       | não                                 | não            |
| jul/26      | sim (só cabeçalho)                                | **não** (só no `.md`/`.html`)    | sim (parcial: um titular) | não                                 | não            |
| ago/26      | sim                                               | sim                              | sim                       | sim                                 | sim            |
| set/26      | sim                                               | sim                              | sim                       | sim                                 | sim            |
| out–nov/26  | sim                                               | sim (sem nota de essencialidade) | sim                       | **aguardando extrato da conta-hub** | não            |
| dez/26      | —                                                 | —                                | parcial                   | —                                   | —              |

**Invariante conferido:** para ago–nov, `fatura.consumo = Σ fatura_item.valor onde valor > 0`,
ao centavo, nas 12 faturas. É a primeira checagem do ETL (§7.4).

### 1.2 Regras de negócio que os relatórios já aplicam (e o banco novo tem de preservar)

1. **Competência é a do consumo, não a do emissor.** Uma fatura que o emissor chama de
   "setembro" mas consome de agosto é arquivada como agosto. É o que permite somar as
   faturas sem defasagem.
2. **A fatura é a unidade, não o cartão.** Uma conta de cartão tem vários plásticos
   (físico, adicional, virtual); trocar o plástico não abre série nova.
3. **Fluxo de extrato** (`receita · despesa · cartao · interno · sem_nome`), com três travas:
   - _trava de sinal:_ positivo nunca é despesa, negativo nunca é receita;
   - _entrada sem nome não é receita:_ vai para `sem_nome` (extrato que não identifica a
     contraparte é "PDF cego");
   - _transferência entre contas da casa não é receita nem despesa:_ pareada por valor + data
     (±1 dia, contas diferentes, só quando o valor é único na janela).
4. **O `interno` não é neutro.** O fechamento quebra o interno em _financiamento do mês_:
   resgate de poupança, **empréstimo** (o banco rotula como "transferido da poupança"),
   reembolso de terceiro, transferência pareada e outros.
5. **Déficit operacional ≠ variação do saldo.**
   `déficit = receita + despesa + pagamento de fatura + entrada cega + saída cega`;
   `variação do saldo = Σ valor do mês`. **Trava:** `déficit + Σ interno = variação` (±0,02),
   impresso como ✅/❌.
6. **Dois resultados:** _caixa_ (o pagamento de fatura do mês é a fatura do mês anterior) e
   _competência_ (`receita + despesa − consumo de cartão do mês`).
7. **Cobertura da despesa** = `|despesa| / (|despesa| + |saída cega|)`.
8. **Essencialidade** 5 essencial · 4 necessário · 3 importante · 2 conforto · 1 supérfluo ·
   **0 juros/multa (fora da escala de propósito)** · `null` = não classificável. Base do mês =
   itens de fatura com valor > 0 **+** saídas de extrato com fluxo `despesa` ou `sem_nome`.
   **Cortável = faixas 1 + 2.** Régua = lista ordenada de regex (primeira que casa vence), com
   reserva por categoria quando nenhum nome casa.
9. **Centro de custo** do item de fatura: `familia · trabalho · divida · interno · naosei`.
10. **Regra de uso dos cartões** (decisão de 05/10/2026): cada conta de cartão tem um **papel**
    (`casa_pessoal`, `trabalho`, `nao_usar`). "Fora da regra" = item cujo centro de custo não
    bate com o papel da conta; juros/pagamentos (`interno`) e dívida renegociada (`divida`)
    ficam fora; parcela com `x > 1` é "parcela antiga — fica até acabar".
11. **Worklist "A investigar"** = categoria "🕵️ Não sei (a investigar)" (`centro_custo = naosei`).
    Nada é chutado: some da lista quando alguém identifica e cadastra. Cada item pode ter uma
    **pista** (texto livre).
12. **Parcelas futuras** projetadas a partir dos itens parcelados: parcelas _distintas_ do mesmo
    contrato no mesmo ciclo = antecipação (vale a maior); _iguais_ = contratos gêmeos; crédito
    "CRED PARC LOJ" tira o contrato da projeção. **Reconciliação:** Σ projeção ≈ `saldo_aberto`
    declarado pelo banco (tolerância R$ 2).
13. **Override humano vence regra.** Contraparte confirmada pelo Vitor (extrato cego) e
    classificação por lançamento (fatura) moram em `overrides/*.json` e são aplicadas depois das
    regras.
14. **Merge de categorias para relatório** (ex.: "Assinaturas" e "Assinaturas / contas" viram uma
    só; "Trabalho / SaaS" e "Trabalho / educação" viram "Trabalho" no consolidado).

### 1.3 O que existe hoje neste repo (`/admin/financas`)

- Rota `app/admin/financas/page.tsx`, abas `Notas` e `Parcelas` (`?aba=`), Server Actions em
  `features/financas/actions.ts`. É o **controle de NF/imposto e parcelas do acordo 4trip**.
- **Auth:** `requireAdmin("financas")` (`lib/admin/requireAdmin.ts`): `supabase.auth.getUser()`
  valida a sessão e a env `ADMIN_ACCESS` (`email:secao1|secao2,...`) diz quais seções cada
  e-mail vê. `*` libera **todas** as seções.
- **Banco:** conexão `pg` direta com o papel `financas_app` (`FINANCAS_DATABASE_URL`), sem
  BYPASSRLS; tabelas `public.vitor_fin_{notas,parcelas,pagamentos,eventos}` com RLS, REVOKE de
  `anon`/`authenticated`, sem DELETE, trilha append-only (migrations `0003`, `0004`, testes de
  resistência em `supabase/tests/`).
- **Quem acessa:** o PR #110 registra "criar o usuário do parceiro". Ou seja, **o sócio do acordo
  (terceiro) tem a seção `financas` no `ADMIN_ACCESS`** e loga nesta mesma página.

**Consequência de segurança (a decisão que mais pesa neste spec):** os dados da família **não
podem** ficar atrás de `requireAdmin("financas")` nem ser lidos pelo papel `financas_app`. Se
ficassem, o terceiro veria tudo com a sessão que ele já tem. Ver §8.

---

## 2. Objetivo, não-objetivos e personas

### Objetivo

Transformar o pacote mensal estático num **relatório dinâmico** dentro do admin: todos os meses
num banco Postgres, uma tela com filtros (período, cartão, titular, pessoa, categoria,
essencialidade, fluxo), separação por mês, comparativo mês a mês, worklists e a "leitura do mês",
**com o mesmo número que o relatório estático dá** para cada mês já publicado.

### Não-objetivos (fase 1)

- **Ingestão de documento pelo admin** (upload de PDF/CSV/OFX, parsing, classificação). O schema
  fica pronto; o fluxo é fase 2.
- **Editar dado pela tela** (reclassificar item, confirmar contraparte, escrever a leitura do mês).
  Fase 1 é **somente leitura**; a fonte da verdade continua sendo o Domus.
- **Dívida fora de cartão** (consignado em folha, empréstimos), contracheques, saldo de
  investimentos, `STATUS.md`. Listados como pendência de fase 2 (§11).
- Acesso de outra pessoa da família. Fase 1 é **um único dono**.
- Gerar os relatórios HTML/MD do Domus a partir do Postgres (o Domus segue gerando os dele).
- Qualquer coisa do acordo 4trip além do rótulo.

### Personas

| Persona                        | Quer                                                                                            | Acesso                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| **Vitor (dono)**               | abrir o mês, filtrar, comparar meses, ver o que cortar e o que investigar, sem abrir 6 arquivos | tudo da seção nova                                  |
| **Sessão Domus (operador)**    | carregar o mês no banco com garantia de que bate com o relatório                                | só o ETL, local, papel de escrita próprio           |
| **Sócio do acordo (terceiro)** | ver o acordo 4trip                                                                              | **só** o acordo; **nada** da seção nova, nem o link |

---

## 3. Navegação e rotas

Suposição a confirmar (S1): a área continua em `/admin/financas`, mas **com duas seções de acesso
diferentes**, porque um terceiro já tem a atual.

| Rota                    | Seção (`ADMIN_ACCESS`)   | Conteúdo                                                               |
| ----------------------- | ------------------------ | ---------------------------------------------------------------------- |
| `/admin/financas`       | `financas` (como hoje)   | **Acordo 4trip** (abas Notas e Parcelas, sem mudança de comportamento) |
| `/admin/financas/dados` | **`casa`** (nova) + dono | **Dados financeiros** (tudo deste spec)                                |

- `ADMIN_SECTIONS`: o rótulo de `financas` passa a ser **"Acordo 4trip"**; entra
  `{ slug: "casa", label: "Dados financeiros", href: "/admin/financas/dados" }`. O slug
  `financas` **não muda** (senão o `ADMIN_ACCESS` de produção quebra).
- O cabeçalho de `/admin/financas` ganha a navegação "Acordo 4trip · Dados financeiros", e o link
  "Dados financeiros" só é renderizado quando o servidor confirmou que o usuário é o dono (§8.1).
  Para o terceiro, a página é idêntica à de hoje.
- A tela nova não reaproveita nada de `features/financas/` (que é do acordo). Domínio novo em
  `features/casa/`.

Por que rota separada e não aba (`?aba=dados`) na mesma página: a página atual carrega as quatro
consultas do acordo antes de renderizar; uma aba exigiria duas guardas diferentes no mesmo
componente, e um erro de condição vaza. Rota própria = guarda própria no topo, 0 query antes.

---

## 4. Visões

Todas as visões respeitam os filtros globais (§5) e mostram, no topo, o **período ativo** e a
**situação do mês** (completo · faturas sem extrato · aguardando documento X), vinda de
`competencia_status`.

### 4.1 Consolidado (visão inicial)

Equivale ao `AAAA-MM-consolidado-familia`:

- KPIs: **total a pagar**, **consumo**, **encargos** (juros + multa), **limite usado %** e livre,
  **dívida parcelada** (Σ `saldo_aberto`); cada um com o delta vs. mês anterior.
- Faturas do ciclo: a pagar, vencimento, % de limite por conta de cartão.
- Categorias (donut + tabela) com **merge de relatório** aplicado e drill-down em subcategorias
  (a soma das subcategorias fecha na mãe).
- Por pessoa (Casa, cada membro, **"sem dono"**).
- Comparativo de categorias vs. mês anterior (valor, delta, % ou "novo"/"sumiu").
- Parcelas futuras somadas (gráfico por mês + tabela), com a reconciliação contra o banco.
- Worklist e Fora da regra em resumo (link para as visões 4.5 e 4.6).
- Leitura do mês (§6).

### 4.2 Por fatura

Equivale às fichas `AAAA-MM-fatura-<conta>`: tudo do 4.1 restrito a uma conta de cartão, mais
**por cartão (final)**, assinaturas e recorrentes, contratos parcelados (parcela x/y, valor,
restante) e os números exatos do banco (cabeçalho).

### 4.3 Fechamento de caixa

Equivale ao `AAAA-MM-fechamento-caixa`, **só para meses com extrato completo**:

- O quadro: receita própria, despesa em conta, pagamento de fatura, entrada cega, saída cega
  → **déficit operacional** → financiamento (poupança, empréstimo, reembolso, outros) →
  **variação do saldo** com o selo ✅ confere / ❌ não fecha.
- Resultado por competência e cobertura da despesa.
- Por conta (entradas, saídas, líquido, n).
- Despesa em conta por categoria; consumo de cartão por categoria.
- Mês sem extrato completo: a visão mostra o motivo (de `competencia_status`) em vez de números
  incompletos que pareçam finais.

### 4.4 Essencialidade

Equivale ao `AAAA-MM-essencialidade`:

- Totais e % por faixa (5…1, 0, n/c), **cortável (1+2)** em destaque, essencial + necessário.
- Uma lista por faixa, agrupada por descrição (item, onde, n×, motivo, valor).
- n/c separado ("não dá para julgar o que não se sabe o que é").
- Comparativo de faixas vs. mês anterior.
- A régua (tabela de regras, só leitura).
- Mês sem nota gravada: "essencialidade não calculada para este mês" (suposição S4).

### 4.5 Worklist "A investigar"

Todos os itens de fatura com categoria de investigação (e, opcionalmente, saídas de extrato
`sem_nome`), com conta, final do cartão, data, parcela, valor e **pista**. Ordem: avulsos por
data, parcelados no fim. Totais e % do consumo; evolução do total da worklist mês a mês.

### 4.6 Fora da regra

Por conta de cartão: papel, nº de lançamentos, total fora da regra, **novo (mover)** vs.
**parcela antiga**; e a lista item a item (lançamento, data, categoria, valor, por quê, para onde
iria). A regra só vale a partir de `papel_desde` da conta (05/10/2026); antes disso a visão
avisa que a regra não estava em vigor.

### 4.7 Parcelas futuras

Projeção por mês (somada e por conta), lista de contratos (descrição, parcela atual/total, valor,
nº de gêmeos, restante) e reconciliação `Σ projeção × saldo_aberto do banco` por fatura.

### 4.8 Comparativo mês a mês

Série temporal no período filtrado: consumo, a pagar, encargos, dívida parcelada, limite %,
déficit (quando houver fechamento), cortável, worklist. Tabela categoria × mês (heatmap) com
merge de relatório. É a visão que não existe nos relatórios estáticos e o principal ganho do
banco.

---

## 5. Filtros

Estado nos **query params** (link compartilhável consigo mesmo, back/forward funciona,
Server Component lê direto). Validados no servidor com zod; valor fora da whitelist é
descartado, nunca interpolado em SQL.

| Filtro          | Param        | Valores                                                                                                    | Aplica em        |
| --------------- | ------------ | ---------------------------------------------------------------------------------------------------------- | ---------------- |
| Período         | `de`, `ate`  | `AAAA-MM`; padrão = último mês com faturas                                                                 | todas            |
| Mês único       | `mes`        | atalho para `de = ate`                                                                                     | todas            |
| Visão           | `visao`      | `consolidado · fatura · fechamento · essencialidade · investigar · fora-da-regra · parcelas · comparativo` | —                |
| Conta de cartão | `cartao`     | id de `cartao_conta` (multi)                                                                               | itens de fatura  |
| Final do cartão | `final`      | id de `cartao` (multi)                                                                                     | itens de fatura  |
| Titular         | `titular`    | id de `pessoa` (dono da conta/cartão)                                                                      | fatura e extrato |
| Pessoa          | `pessoa`     | id de `pessoa` ou `sem-dono` (multi)                                                                       | itens de fatura  |
| Categoria / sub | `cat`, `sub` | id de `categoria` (multi)                                                                                  | fatura e extrato |
| Essencialidade  | `ess`        | faixas `0..5`, `nc`; atalho `cortavel` = 1,2                                                               | base de gasto    |
| Fluxo           | `fluxo`      | `receita · despesa · cartao · interno · sem_nome` (multi)                                                  | extrato          |
| Centro de custo | `cc`         | `familia · trabalho · divida · interno · naosei`                                                           | itens de fatura  |
| Origem          | `origem`     | `fatura · extrato`                                                                                         | base de gasto    |

Filtro que não se aplica à visão ativa aparece desabilitado com o motivo (ex.: `fluxo` na visão
"Por fatura"), em vez de ser ignorado em silêncio.

---

## 6. Leitura do mês (insights)

Hoje os textos são escritos à mão em scripts Python e saem nas seções "Leitura do mês",
"Pontos de atenção", "Recomendações", "O que fazer" e nas notas de KPI de cada `.md`.

### 6.1 Como guardar

Tabela `casa_fin.insight` (§7.2), uma linha por bloco de texto:

| Campo                                | Exemplo de uso                                                          |
| ------------------------------------ | ----------------------------------------------------------------------- |
| `competencia`                        | mês a que o texto se refere                                             |
| `escopo`                             | `consolidado · fatura · fechamento · essencialidade`                    |
| `fatura_id`                          | quando `escopo = fatura`                                                |
| `tipo`                               | `atencao · recomendacao · nota_positiva · nota_kpi · status`            |
| `tom`                                | `alerta · positivo · neutro` (hoje: `red`, `teal`, vazio)               |
| `titulo`, `valor_rotulo`, `corpo_md` | a estrutura que os `att_items` já têm: título, valor em destaque, texto |
| `ordem`                              | posição                                                                 |
| `origem`                             | `domus_md` (importado), `automatico` (gerado), `admin` (fase 2)         |
| `fonte_arquivo`                      | o `.md` de onde veio                                                    |

`corpo_md` aceita **só** negrito (`**…**`) e quebra de linha. A tela renderiza como texto, com o
negrito convertido por parser próprio: nenhum HTML vindo do banco chega ao DOM (os `.md` atuais
já têm `<b>` convertido; o ETL converte o que restar e descarta outras tags).

### 6.2 Como exibir

- Card "Leitura do mês" no topo de cada visão, com os insights do escopo correspondente; o
  consolidado mostra os do consolidado, a ficha mostra os da fatura etc.
- Selo de origem: **"escrito"** (veio do Domus) vs. **"automático"**.
- Período com vários meses: um bloco por mês, recolhível, do mais recente para o mais antigo.

### 6.3 Insights automáticos (fase 1, calculados na leitura, não gravados)

Regras determinísticas sobre as views, para meses sem texto escrito e para o comparativo:
maior alta e maior queda de categoria vs. mês anterior; variação do consumo; encargos ≠ 0;
limite > 90%; worklist como % do consumo e variação; total fora da regra "novo"; cortável vs.
déficit (quando houver fechamento); `confere = false` no fechamento (alerta). Cada regra é uma
função pura com teste.

---

## 7. Dados

### 7.1 Princípios

- **Schema próprio `casa_fin`**, não `public`: o projeto Supabase é compartilhado com outras apps,
  e um schema fora da lista "Exposed schemas" do PostgREST não é alcançável pela API REST/GraphQL
  nem se um GRANT escapar.
- **Dinheiro em `numeric(14,2)`**, nunca `real` (o SQLite usa `REAL`; o ETL arredonda a 2 casas e
  confere a soma).
- **Competência como `date`** (sempre dia 1), não texto: ordena, compara e filtra por intervalo.
- **Sinal preservado** como no Domus: item de fatura `+` débito / `−` crédito; extrato `+` entrada /
  `−` saída.
- **Chave de origem estável** (`origem_chave`) em toda linha importada, para o ETL ser idempotente
  e para override apontar para a linha mesmo depois de reimportar.
- **Override separado do dado importado**: a reimportação nunca apaga uma confirmação humana; as
  views aplicam `coalesce(override, importado)`.
- Pronto para fase 2: `documento` e `importacao` existem desde já, e todo dado aponta para a
  importação que o trouxe.

### 7.2 Migration proposta — `supabase/migrations/0005_casa_financeiro.sql`

> Proposta. **Não aplicar sem o OK do Vitor**, pela sessão Domus. Aditiva e idempotente, no padrão
> da `0002`–`0004`. Papéis sem senha aqui (`alter role ... password` ao aplicar).

```sql
-- Dados financeiros da casa (fase 1: leitura) do /admin/financas/dados.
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
  fonte text not null check (fonte in ('domus_sqlite', 'domus_md', 'domus_regras', 'upload')),
  descricao text,
  sha256 text,                           -- do arquivo-fonte (SQLite, .md, PDF)
  iniciada_em timestamptz not null default now(),
  concluida_em timestamptz,
  status text not null default 'em_andamento'
    check (status in ('em_andamento', 'ok', 'falhou', 'simulada')),
  resumo jsonb,                          -- contagens e resultado das checagens
  ator text not null                     -- quem rodou (e-mail ou "domus-etl")
);

-- Documento de origem (fatura PDF, extrato, contracheque). Fase 1 só registra
-- metadados; o arquivo segue no Domus. Fase 2: storage_path em bucket privado.
create table if not exists casa_fin.documento (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('fatura', 'extrato', 'contracheque', 'outro')),
  formato text not null check (formato in ('pdf', 'csv', 'ofx', 'xlsx', 'json', 'md')),
  competencia date,
  nome_arquivo text not null,
  sha256 text unique,
  storage_path text,
  recebido_em timestamptz not null default now(),
  importacao_id uuid references casa_fin.importacao (id)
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
  -- trava de sinal
  check (not (fluxo = 'receita' and valor < 0)),
  check (not (fluxo = 'despesa' and valor > 0)),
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
    'regra_essencialidade', 'override', 'insight']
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
```

Observações sobre o DDL:

- `force row level security`: nem o dono das tabelas lê sem policy (protege contra um script
  rodando como o dono do schema por engano).
- `casa_etl` tem DELETE porque a reimportação de uma fatura troca os itens dela (§7.4). O
  `casa_app` não tem INSERT/UPDATE/DELETE em nada; a fase 2 concede escrita **tabela a tabela**
  (`override`, `insight`) com trilha, em migration própria.
- A `v_fechamento` depende de `interno_tipo`, que o ETL deriva com a mesma regra de
  `fechamento.py` (LIKE na categoria). A checagem do §7.4 prova que os dois dão o mesmo número.
- Fase 2 sem migration destrutiva: `documento.storage_path`, `importacao.fonte = 'upload'`,
  `insight.origem = 'admin'`, `override` já existem.

### 7.3 Mapeamento SQLite → Postgres

| SQLite                                           | Postgres                                                                                                                | Regra                                                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fatura.banco` + `titular`                       | `cartao_conta.codigo_origem` (`"banco/titular"`)                                                                        | dimensão criada na 1ª carga; papel e `papel_desde` vêm do cadastro de cartões                                                                                   |
| `fatura.comp` (`AAAA-MM`)                        | `fatura.competencia` (`AAAA-MM-01`)                                                                                     |                                                                                                                                                                 |
| `fatura.pdf`                                     | `documento` (`tipo = fatura`, `nome_arquivo`, `sha256` do PDF)                                                          | o PDF não sobe na fase 1                                                                                                                                        |
| `fatura_item.cartao`                             | `cartao.final` (4 últimos dígitos)                                                                                      | o SQLite tem formatos mascarados e curtos; o ETL extrai só os 4 últimos                                                                                         |
| `fatura_item.parcela_x/y`                        | `parcela_atual/total`                                                                                                   |                                                                                                                                                                 |
| `fatura_item.categoria` + `subcategoria`         | `categoria` (mãe) + `categoria` (filha, `pai_id`)                                                                       | merge de relatório vira `agrupar_em_id`                                                                                                                         |
| `fatura_item.pessoa`                             | `pessoa` (`"Casa"` → `tipo = coletivo`; `"—"` → `null`)                                                                 |                                                                                                                                                                 |
| `fatura_item.essencial` / `_nota`                | `essencialidade` / `essencialidade_motivo`                                                                              | `null` = n/c                                                                                                                                                    |
| `lancamento.conta`                               | `conta.codigo_origem`                                                                                                   |                                                                                                                                                                 |
| `lancamento.fluxo`                               | `fluxo`                                                                                                                 |                                                                                                                                                                 |
| (derivado)                                       | `lancamento.interno_tipo`                                                                                               | regra do `fechamento.py`: `Empréstimo` → emprestimo; `Aplica`/`poupan` → poupanca; reembolso de terceiro → reembolso; `pareada` → transferencia; resto → outros |
| `overrides/AAAA-MM.json` (extrato)               | `override` (`alvo = lancamento`)                                                                                        | chave conta + data + valor → `origem_chave`                                                                                                                     |
| `scripts/overrides/*.json` (fatura)              | `override` (`alvo = fatura_item`)                                                                                       |                                                                                                                                                                 |
| `regras_essencialidade.REGRAS`                   | `regra_essencialidade`                                                                                                  | exportado do módulo Python, ordem preservada                                                                                                                    |
| `classify.py` / `categorias-estabelecimentos.md` | `regra_categoria`                                                                                                       | idem                                                                                                                                                            |
| só no `.md`                                      | `fatura` (`granularidade = resumo`), `fatura_resumo_categoria`, `fatura_parcela_futura`, `fatura_item.pista`, `insight` | ver §7.4 passo 5                                                                                                                                                |

### 7.4 ETL

**Onde e como roda.** Script `scripts/casa-etl.ts` neste repo, no padrão dos CLIs de autoria
(type-stripping do Node, imports com `.ts`, sem `enum`). Lê o SQLite com **`node:sqlite`**
(embutido no Node 26, sem dependência nova) e escreve com `pg` (já instalado). Recebe os caminhos
por argumento; não edita nada no Domus.

```bash
node scripts/casa-etl.ts --sqlite <domus>/memory/financeiro/db/financeiro.db \
  --domus <domus>/memory/financeiro --mapa <caminho fora do git>.json   # simulação (padrão)
node scripts/casa-etl.ts ... --apply                                      # grava
```

- Credencial: `CASA_ETL_DATABASE_URL` (papel `casa_etl`) no `.env.local` **deste repo**, uso local.
  **Nunca na Vercel.**
- `--mapa`: JSON local, fora do git, com os nomes de exibição (instituições, contas, apelidos),
  papel/`papel_desde` de cada conta de cartão, usuário de cada final e a `competencia_status`.
  Mantém o repo público sem nenhum dado real.
- **Padrão é simulação:** roda tudo numa transação, imprime o diff (inseridas, atualizadas,
  removidas por tabela) e o resultado das checagens, e dá `rollback`. Só `--apply` dá `commit`.
  A primeira aplicação em produção passa pela sessão Domus, com OK do Vitor.

**Chave de origem (idempotência).** O SQLite não tem chave estável para item de fatura (o
`ingest_faturas.py` apaga e reinsere) e tem duplicatas legítimas (contratos gêmeos: mesma
descrição, data, parcela e valor). Por isso:

```
origem_chave = sha256(tipo | conta_ou_cartao_conta | competencia | data | descricao
                      | detalhe_ou_parcela | valor_em_centavos | n-ésima ocorrência desse conjunto)
```

A ordinal é a posição dentro do grupo idêntico, na ordem do `id` do SQLite. Mesmo dado, mesma
chave; dois gêmeos, duas chaves.

**Passos** (uma transação; qualquer checagem falha → `rollback` e saída ≠ 0):

1. Abre `importacao` (`fonte = domus_sqlite`, `sha256` do `.db`).
2. **Dimensões:** upsert de `pessoa`, `instituicao`, `conta`, `cartao_conta`, `cartao`, `categoria`
   a partir dos valores distintos do SQLite + `--mapa`. Valor do SQLite sem entrada no mapa
   aborta com a lista do que falta (não inventa nome).
3. **Faturas:** upsert por `(cartao_conta_id, competencia)`. Itens: por fatura, calcula as chaves,
   insere as novas, atualiza as que mudaram e apaga as que sumiram **daquela fatura**. Override
   não é tocado (aponta por chave).
4. **Extratos:** upsert por `origem_chave`; remove órfãos só nas `(conta, competencia)` presentes
   no SQLite. Deriva `interno_tipo`; resolve `par_id` pelo pareamento já gravado (mesmo valor
   oposto, ±1 dia, outra conta, ambos `transferencia`).
5. **O que só existe nos `.md`** (`fonte = domus_md`, um parser por formato, com teste e fixture
   sintética):
   - abr–jun: cabeçalho da fatura ("Fatos verificados no PDF") → `fatura` com
     `granularidade = resumo`; tabela de categorias → `fatura_resumo_categoria` (`aproximado`);
     tabela de parcelas futuras → `fatura_parcela_futura`;
   - jul: cabeçalho já vem do SQLite; categorias e parcelas do `.md` (`granularidade = resumo`)
     — **a menos que** a sessão Domus gere os itens de julho (dúvida D3);
   - "🕵️ A investigar": coluna **Pista** → `fatura_item.pista` (casando por descrição + valor);
   - "Leitura do mês", "Pontos de atenção", "Recomendações", "O que fazer" e notas de KPI →
     `insight` (substitui as linhas `origem = domus_md` daquela competência e escopo; não toca
     `origem = admin`).
6. **Parcelas futuras** dos meses com itens: porta para TS a `projecao()` do `fichas_core.py`
   (antecipação × gêmeos × "CRED PARC LOJ"), com teste contra os casos documentados.
7. **Regras e overrides:** exporta `REGRAS` e as regras de categoria dos módulos Python do Domus
   (`python3 -I -c 'import json, regras_essencialidade as r; print(json.dumps(r.REGRAS))'`, só
   leitura) e os `overrides/*.json`.
8. **Checagens contra o SQLite e contra os bancos** (todas obrigatórias):

| #   | Checagem                                                                                                                                                          | Tolerância |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| C1  | por fatura: `consumo = Σ itens com valor > 0`                                                                                                                     | 0,01       |
| C2  | por fatura: nº de itens e `Σ valor` iguais aos do SQLite                                                                                                          | 0 / 0,01   |
| C3  | por (conta, competência): nº e `Σ valor` de lançamentos iguais aos do SQLite                                                                                      | 0 / 0,01   |
| C4  | `v_cartao_mes` = `v_cartao_mes` do SQLite, mês a mês                                                                                                              | 0,01       |
| C5  | `v_fechamento` = `python3 db/fechamento.py AAAA-MM --json` (déficit, financiamento, variação, `confere`, resultado por competência, cobertura) nos meses fechados | 0,02       |
| C6  | essencialidade: total por faixa = mesmo SQL do `build_essencialidade.py` no SQLite, nos meses calculados                                                          | 0,01       |
| C7  | `Σ fatura_parcela_futura ≈ saldo_aberto` declarado pelo banco, por fatura                                                                                         | 2,00       |
| C8  | cabeçalho dos meses só-`.md`: total a pagar, limite e saldo em aberto batem com o que o `.md` declara                                                             | 0,01       |
| C9  | `overrides` com alvo único (chave aponta para exatamente 1 linha)                                                                                                 | 0          |
| C10 | **idempotência:** a segunda execução seguida termina com 0 inserções, 0 atualizações e 0 remoções                                                                 | 0          |

O resumo das checagens é gravado em `importacao.resumo` e impresso. Os **valores esperados**
(totais por mês) **não** vão para fixtures versionadas; o ETL os obtém do SQLite e dos scripts do
Domus em tempo de execução.

**Carga mensal depois da fase 1.** Mesmo comando, com o mês novo no SQLite: as checagens valem
mês a mês e a idempotência garante que meses antigos não mudam (salvo correção feita no Domus,
que aparece no diff da simulação).

---

## 8. Segurança

Requisito: **os dados da família só podem ser vistos pelo Vitor.** O terceiro que já acessa
`/admin/financas` **não pode** ver nada, nem a existência dos números.

### 8.1 Servidor (aplicação)

1. **Seção nova `casa`**, distinta de `financas`. O sócio tem `financas` e continua só com o
   acordo.
2. **`*` não concede `casa`.** Muda `canAccess`: seções marcadas `sensivel: true` no catálogo
   exigem listagem explícita. Hoje `*` dá tudo; sem essa mudança, qualquer e-mail com `*` no
   futuro veria a casa.
3. **Trava de dono**, além da seção: `requireCasaOwner()` = `requireAdmin("casa")` **e**
   `email === CASA_OWNER_EMAIL` (env server-only). Vazar exige errar duas envs diferentes.
   Env vazia = ninguém acessa (nega por padrão).
4. Chamada **antes de qualquer query**, no topo da page e de todo route handler/Server Action da
   seção (`requireCasaOwnerApi()` devolvendo 401/403, como `requireAdminApi`).
5. Conexão **separada**: `features/casa/db.ts` com `CASA_DATABASE_URL` (papel `casa_app`, só
   SELECT), server-only. O `env-scope.test.ts` passa a falhar se `CASA_*` ou os módulos de
   `features/casa/{db,queries}` aparecerem em `"use client"` ou como `NEXT_PUBLIC_`.
6. `export const dynamic = "force-dynamic"`; nada de `unstable_cache`/`"use cache"` com dado da
   casa; resposta `Cache-Control: private, no-store`. A área já é `noindex` pelo layout do admin.
7. Filtros validados por zod com whitelist; toda query parametrizada; ids de filtro são uuid
   validado, nunca nome livre.
8. Insight renderizado como texto (só negrito, parser próprio); sem `dangerouslySetInnerHTML`.
9. Sem log de linha de dado. Erro mostra mensagem genérica, como a página atual.
10. O link "Dados financeiros" no `/admin` e na navegação de `/admin/financas` só aparece para o
    dono (a decisão é do servidor, a partir de `allowedSections` + trava de dono).

### 8.2 Banco (RLS e privilégios)

- Schema `casa_fin` **fora** dos "Exposed schemas" do PostgREST (checar no painel ao aplicar).
- `anon`, `authenticated` e `PUBLIC` sem USAGE no schema e sem privilégio em nada.
- `financas_app` (o papel que serve o login do sócio) **sem nenhum privilégio** em `casa_fin`.
- `casa_app`: só SELECT. `casa_etl`: escrita, uso local, nunca na Vercel.
- RLS ligada **e forçada** em todas as tabelas; policies por papel, sem BYPASSRLS; views com
  `security_invoker`.

### 8.3 Testes de resistência (a escrita/leitura não autorizada FALHA)

**Banco** — `supabase/tests/0005_casa_financeiro_resistencia.sql`, no padrão do `0003`: cada caso
negativo executa a operação e dá `raise exception` se ela passar; só `insufficient_privilege`
conta como barrado; tudo em `rollback`.

| #   | Quem            | Tenta                                                                                            | Esperado                              |
| --- | --------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------- |
| R1  | `financas_app`  | `select` em `casa_fin.fatura`, `fatura_item`, `lancamento`, `insight`, `v_gasto`, `v_fechamento` | **barrado**                           |
| R2  | `anon`          | `select` em `casa_fin.fatura` e `v_item`                                                         | **barrado**                           |
| R3  | `authenticated` | idem                                                                                             | **barrado**                           |
| R4  | `casa_app`      | `insert`/`update`/`delete` em `fatura_item`, `override`, `insight`                               | **barrado**                           |
| R5  | `casa_app`      | `select` em todas as views                                                                       | passa                                 |
| R6  | `casa_etl`      | `select`/`update` em `public.vitor_fin_notas`                                                    | **barrado**                           |
| R7  | `casa_etl`      | `insert` de lançamento `receita` com valor negativo                                              | **barrado** (check da trava de sinal) |
| R8  | qualquer papel  | schema `casa_fin` ausente de `pgrst.db_schemas`                                                  | conferido                             |

**Aplicação** — `app/admin/financas/dados/page.test.tsx` e `lib/admin/*.test.ts`, com fake db que
conta chamadas:

| #   | Sessão                                                    | Esperado                                                            |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------- |
| A1  | sem sessão                                                | redirect para `/admin/login`, **0 queries**                         |
| A2  | e-mail com `financas` (o sócio)                           | **403, 0 queries**                                                  |
| A3  | e-mail com `*`                                            | **403, 0 queries**                                                  |
| A4  | e-mail com `casa` mas ≠ `CASA_OWNER_EMAIL`                | **403, 0 queries**                                                  |
| A5  | `CASA_OWNER_EMAIL` vazia, e-mail com `casa`               | **403, 0 queries**                                                  |
| A6  | dono                                                      | renderiza                                                           |
| A7  | sócio em `/admin/financas`                                | HTML **não contém** "Dados financeiros" nem `/admin/financas/dados` |
| A8  | `allowedSections(email, "x:*")`                           | não inclui `casa`                                                   |
| A9  | query com filtro malicioso (`cat=1 or 1=1`, `de=2026-13`) | parâmetro descartado, query parametrizada                           |

---

## 9. Plano de implementação (PRs)

Um escopo por PR. Cada PR com `pnpm lint && pnpm typecheck && pnpm test` verde.

| PR    | Escopo                                                                                                                                                                                                                                | Depende de | Aplicação em produção                                                               |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| **1** | Este spec                                                                                                                                                                                                                             | —          | —                                                                                   |
| **2** | Acesso: seção `casa` com `sensivel`, `*` não concede sensível, `requireCasaOwner(Api)`, rótulo "Acordo 4trip", página `/admin/financas/dados` vazia (só a guarda) + testes A1–A8; `CASA_*` no `.env.example` e no `env-scope.test.ts` | 1          | env `CASA_OWNER_EMAIL` + seção `casa` no `ADMIN_ACCESS` (Vitor)                     |
| **3** | Migration `0005_casa_financeiro.sql` + teste de resistência R1–R8                                                                                                                                                                     | 1          | **SQL à sessão Domus → OK do Vitor**; senhas dos papéis; conferir "Exposed schemas" |
| **4** | ETL `scripts/casa-etl.ts`: chave de origem, dimensões, faturas, extratos, parsers de `.md` (fixtures sintéticas), `projecao()` em TS, checagens C1–C10, simulação padrão                                                              | 3          | 1ª carga: simulação mostrada ao Vitor, depois `--apply`                             |
| **5** | UI: `features/casa/` (db, queries, filtros zod), visão Consolidado + Por fatura + filtros, com o design da sessão `design-financeiro`                                                                                                 | 2, 4       | env `CASA_DATABASE_URL` na Vercel                                                   |
| **6** | Visões Fechamento, Essencialidade, A investigar, Fora da regra, Parcelas futuras                                                                                                                                                      | 5          | —                                                                                   |
| **7** | Comparativo mês a mês + leitura do mês (insights importados + automáticos)                                                                                                                                                            | 5          | —                                                                                   |

PRs 2 e 3 são independentes entre si; 5 só abre depois que 4 provou os números.

**Critério de pronto da fase 1:** para cada mês de ago a nov/2026, a tela mostra os mesmos
totais do relatório estático correspondente (a pagar, consumo, encargos, limite, parcelado,
categorias; e, em ago/set, déficit, variação do saldo, cobertura e faixas de essencialidade),
conferidos pelo ETL (C1–C10) e por inspeção na tela renderizada.

---

## 10. Suposições adotadas (a confirmar)

| #   | Suposição                                                                                                                                                                                                                        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | A tela nova fica sob `/admin/financas` como **"Dados financeiros"**, em rota própria (`/admin/financas/dados`) com seção própria, e o que existe vira **"Acordo 4trip"**. Aba na mesma página foi descartada por segurança (§3). |
| S2  | **Só o Vitor** vê os dados da casa (seção `casa` + `CASA_OWNER_EMAIL`).                                                                                                                                                          |
| S3  | O Domus continua **fonte da verdade** na fase 1; o Postgres é réplica de leitura recarregável.                                                                                                                                   |
| S4  | Mês sem nota de essencialidade gravada no SQLite aparece como "não calculado" (o ETL não aplica a régua por conta própria).                                                                                                      |
| S5  | Meses abr–jul entram com `granularidade = resumo` (cabeçalho + categorias aproximadas + parcelas do `.md`), sem itens.                                                                                                           |
| S6  | O banco é o mesmo projeto Supabase onde estão as `vitor_fin_*`, em schema separado.                                                                                                                                              |
| S7  | Fase 2 = ingestão mensal pelo admin (upload) e edição de override/insight; schema já preparado.                                                                                                                                  |

## 11. Dúvidas

| #   | Dúvida                                                                                                                                                                                                                                  | Impacto                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| D1  | **Qual projeto Supabase?** A sessão pai citou `hwnpgtdceyixmgriimfw`; o repo documenta o Supabase pessoal do site como `qzczyicspbizosjogmlq` (migrations 0001/0002), que também hospeda outras apps. Onde estão as `vitor_fin_*` hoje? | onde aplicar a 0005; tamanho do "vizinho" no mesmo banco |
| D2  | Rota própria `/admin/financas/dados` (recomendado) ou outro lugar?                                                                                                                                                                      | PR 2                                                     |
| D3  | Abr–jul: aceitar só resumo (S5) ou a sessão Domus gera os itens desses meses a partir dos PDFs (parsers já existem)?                                                                                                                    | qualidade do comparativo antes de agosto                 |
| D4  | Essencialidade de out/nov: esperar o fechamento no Domus (S4) ou o ETL aplicar a régua exportada?                                                                                                                                       | visão 4.4 nesses meses                                   |
| D5  | Fase 1 inclui algo de dívida fora do cartão (consignado em folha, empréstimos) e contracheques? Hoje fora (§2).                                                                                                                         | schema: tabela de contrato de dívida                     |
| D6  | A cônjuge vai acessar algum dia? Se sim, com quais visões? (O README do Domus cita isso como gatilho de migração.)                                                                                                                      | modelo de acesso por pessoa                              |
| D7  | Dezembro: lançamentos parciais já existem no SQLite. Mostrar mês em andamento ou só meses fechados?                                                                                                                                     | `competencia_status`                                     |
| D8  | `CASA_OWNER_EMAIL`: qual e-mail de login do admin é o do Vitor? (não registrar no repo)                                                                                                                                                 | env                                                      |

### Para desenhar a fase 2 (o que precisa saber)

1. **Fonte da verdade depois da fase 2:** o Domus continua gerando o SQLite e o Postgres replica,
   ou o Postgres vira a fonte e o Domus passa a ler dele? Edição pela tela com o Domus como fonte
   gera conflito (a próxima carga sobrescreve).
2. **Onde roda o parsing de PDF:** no admin (função na Vercel, PDF sobe para bucket privado) ou
   no Domus local (o admin só recebe o JSON classificado)? Fatura tem senha? Extrato da conta-hub
   continua só em PDF cego?
3. **Classificação de desconhecidos:** a worklist vira formulário (categoria, pessoa, pista) que
   grava `override` e, opcionalmente, cria `regra_categoria`?
4. **Leitura do mês:** continua escrita pelo Domus/Claude, passa a ser escrita no admin, ou
   gerada por LLM a partir das views (com revisão)?
5. **Retenção** dos PDFs no Storage e quem mais (se alguém) pode baixar.
6. **Alertas** (fatura vencendo, limite > 90%, fora da regra novo): só na tela ou notificação?
