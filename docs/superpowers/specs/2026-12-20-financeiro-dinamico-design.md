# Financeiro dinâmico — fases 1 a 4 (estudo, PRD e spec técnico)

> **Status:** proposta de 2026-12-20, revisada no mesmo dia duas vezes com as respostas do Vitor
> (rota, acesso, escopo novo, ordem das fases e prazo). Nada implementado neste PR. A migration e
> o ETL descritos aqui são **propostas em texto**: nenhuma escrita no Supabase de produção sai
> deste PR.
>
> | Fase  | Entrega                                                                          | Quando              | Seções |
> | ----- | -------------------------------------------------------------------------------- | ------------------- | ------ |
> | **1** | relatórios dinâmicos, todos os meses no banco (carga pelo ETL a partir do Domus) | 1a dez/26 · 1b jan  | §2–§9  |
> | **2** | previsões, projeção de caixa ("quanto posso gastar") e alertas                   | **em uso em 05/01** | §12    |
> | **3** | subir fatura e extrato pelo admin; o relatório se monta                          | fev/27              | §13    |
> | **4** | dívidas e simulação de quitação                                                  | mar/27              | §14    |
>
> O schema de todas as fases entra **já na migration da fase 1** (tabelas vazias), para que as
> fases seguintes só concedam permissões e adicionem views e código, sem migração destrutiva
> (§7.2, §15).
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

- **Previsões, projeção de caixa e alertas:** fase 2 (§12).
- **Ingestão de documento pelo admin** (upload de PDF/CSV/OFX, parsing, classificação): fase 3
  (§13).
- **Editar dado pela tela** (reclassificar item, confirmar contraparte, escrever a leitura do mês):
  fase 3. Fase 1 é **somente leitura**, e o Domus segue gerando em paralelo.
- **Dívidas (consignado em folha, empréstimos), contracheques e simulação de quitação:** fase 4
  (§14). O schema de todas as fases fica pronto já na fase 1.
- O **acordo 4trip** fora de previsões, dívidas e projeção: ele só muda de rota e de rótulo (§3).
- Acesso de qualquer outra pessoa, inclusive da família. **Um único dono, em todas as fases**
  (decisão do Vitor).
- Gerar os relatórios HTML/MD do Domus a partir do Postgres (o Domus segue gerando os dele).
- Mudar o comportamento do acordo 4trip: ele só muda de rota e de rótulo (§3).
- Recomendação de investimento ou de produto financeiro. As fases 2 e 4 **calculam** (quanto de juros
  cada contrato economiza se quitado, qual o teto de gasto do mês) para a decisão do Vitor; não
  recomenda aplicação, crédito novo nem instituição.

### Personas

| Persona                        | Quer                                                                                            | Acesso                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| **Vitor (dono)**               | abrir o mês, filtrar, comparar meses, ver o que cortar e o que investigar, sem abrir 6 arquivos | tudo da seção nova                                  |
| **Sessão Domus (operador)**    | carregar o mês no banco com garantia de que bate com o relatório                                | só o ETL, local, papel de escrita próprio           |
| **Sócio do acordo (terceiro)** | ver o acordo 4trip                                                                              | **só** o acordo; **nada** da seção nova, nem o link |
| **Demais pessoas da família**  | —                                                                                               | **nenhum** (decisão do Vitor)                       |

---

## 3. Navegação e rotas

**Decidido pelo Vitor (20/12):** `/admin/financas` vira **"Dados financeiros"**, e o que existe
hoje fica numa aba **"Acordo 4trip"**. Como o sócio do acordo já tem a seção `financas` e continua
precisando do acordo, cada aba é uma **rota com guarda própria**: as abas são links entre rotas,
não um `?aba=` dentro de um componente que decide o que mostrar.

| Rota                           | Quem passa                                         | Conteúdo                                                                         |
| ------------------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------- |
| `/admin/financas`              | **dono** (seção `casa` + `CASA_OWNER_EMAIL`, §8.1) | **Dados financeiros**: as visões da fase 1 e, depois, as das fases seguintes     |
| `/admin/financas/acordo-4trip` | seção `financas` (como hoje: dono e sócio)         | **Acordo 4trip**: as abas Notas e Parcelas de hoje, sem mudança de comportamento |

Ordem de decisão no topo de `/admin/financas`, **antes de qualquer query**:

1. sem sessão → `/admin/login`;
2. é o dono → renderiza Dados financeiros;
3. não é o dono mas tem `financas` (o sócio) → `redirect("/admin/financas/acordo-4trip")`, sem
   tocar no banco da casa e sem revelar que existe outra aba;
4. nenhum dos dois → 403.

Consequências:

- `ADMIN_SECTIONS`: `financas` passa a ter rótulo **"Acordo 4trip"** e `href`
  `/admin/financas/acordo-4trip`; entra
  `{ slug: "casa", label: "Dados financeiros", href: "/admin/financas", sensivel: true }`. O slug
  `financas` **não muda** (senão o `ADMIN_ACCESS` de produção quebra).
- As abas "Dados financeiros · Acordo 4trip" só aparecem para o dono. O sócio vê a página do
  acordo como hoje, sem nenhuma aba ou link a mais.
- Links antigos `/admin/financas?aba=notas|parcelas` redirecionam para
  `/admin/financas/acordo-4trip?aba=…` (os dois perfis). Os `revalidatePath("/admin/financas")`
  das Server Actions do acordo passam a apontar para a rota nova.
- A tela nova não reaproveita nada de `features/financas/` (que é do acordo). Domínio novo em
  `features/casa/`.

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
| `origem`                             | `domus_md` (importado), `automatico` (gerado), `admin` (fase 3)         |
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
- Pronto para as fases seguintes: `documento` e `importacao` existem desde já, e todo dado aponta para a
  importação que o trouxe.

### 7.2 Migration proposta — `supabase/migrations/0005_casa_financeiro.sql`

> Proposta. **Não aplicar sem o OK do Vitor**, pela sessão Domus. Aditiva e idempotente, no padrão
> da `0002`–`0004`. Papéis sem senha aqui (`alter role ... password` ao aplicar).

```sql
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
```

Observações sobre o DDL:

- `force row level security`: nem o dono das tabelas lê sem policy (protege contra um script
  rodando como o dono do schema por engano).
- `casa_etl` tem DELETE porque a reimportação de uma fatura troca os itens dela (§7.4). O
  `casa_app` não tem INSERT/UPDATE/DELETE em nada na fase 1; cada fase concede escrita **tabela a
  tabela** (e coluna a coluna onde couber), com trilha em `evento`, numa migration própria e
  aditiva (§15).
- A `v_fechamento` depende de `interno_tipo`, que o ETL deriva com a mesma regra de
  `fechamento.py` (LIKE na categoria). A checagem do §7.4 prova que os dois dão o mesmo número.
- As tabelas das fases 2 a 4 (bloco "FASES 2 A 4") nascem vazias e com RLS. As views que dependem
  de regra de negócio ainda em aberto (`v_divida`, `v_projecao_caixa`, `v_previsto_status`) entram
  nas migrations das fases 2 e 4: `create or replace view` não destrói nada.
- Validado em Postgres 17 local e descartável: a migration aplica duas vezes seguidas sem erro (35
  tabelas, todas com RLS), e o teste de resistência do §8.3 passa, inclusive nas tabelas das fases
  seguintes.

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
   - abr–jul: **decidido** que a sessão Domus gera os itens a partir dos PDFs (S5). Eles chegam
     pelo SQLite e entram como `granularidade = itens`, com as mesmas checagens. Só se algum mês
     não puder ser gerado, o parser de `.md` carrega o cabeçalho ("Fatos verificados no PDF") e
     as tabelas de categorias e parcelas como `granularidade = resumo`;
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

**O que a primeira versão (P4) faz e o que fica para depois.** Carrega dimensões, faturas,
itens, lançamentos (com `interno_tipo`) e `competencia_status`, e roda C1–C6, C10 e C11 (nada com categoria, dono ou cartão no SQLite fica sem no banco). Ficam para
PRs seguintes: `par_id` das transferências, `override` (os do extrato já estão aplicados no
SQLite, e a C5 prova isso), regras, parcelas futuras com C7 (P7), parsers de `.md` com C8, insights
e C9. Credencial: o ETL lê só `CASA_ETL_DATABASE_URL` (e `CASA_ETL_DATABASE_CA`) do ambiente; quem
roda carrega o arquivo de env antes, e a senha nunca entra no repo.

**Carga mensal depois da fase 1.** Mesmo comando, com o mês novo no SQLite: as checagens valem
mês a mês e a idempotência garante que meses antigos não mudam (salvo correção feita no Domus,
que aparece no diff da simulação).

---

## 8. Segurança

Requisito (confirmado pelo Vitor): **os dados da casa só podem ser vistos pelo Vitor**. Nem o
sócio do acordo, que já acessa `/admin/financas`, nem ninguém da família. O sócio não pode ver
nenhum número, nem saber que a área existe. Vale para todas as fases.

### 8.1 Servidor (aplicação)

1. **Seção nova `casa`**, distinta de `financas`. O sócio tem `financas` e continua só com o
   acordo, agora em `/admin/financas/acordo-4trip` (§3).
2. **`*` não concede `casa`.** Muda `canAccess`: seções marcadas `sensivel: true` no catálogo
   exigem listagem explícita. Hoje `*` dá tudo; sem essa mudança, qualquer e-mail com `*` no
   futuro veria a casa.
3. **Trava de dono**, além da seção: `requireCasaOwner()` = `requireAdmin("casa")` **e**
   `email === CASA_OWNER_EMAIL` (env server-only). Vazar exige errar duas envs diferentes.
   Env vazia = ninguém acessa (nega por padrão).
4. A guarda roda **antes de qualquer query** no topo de `/admin/financas` (na ordem do §3: o
   sócio é redirecionado para o acordo antes de o banco da casa ser tocado) e em todo route
   handler e Server Action da área (`requireCasaOwnerApi()`, que devolve 401/403 como o
   `requireAdminApi`). Isso inclui previsão, conciliação e alerta (fase 2), upload (fase 3) e
   contrato (fase 4).
5. Conexão **separada**: `features/casa/db.ts` com `CASA_DATABASE_URL` (papel `casa_app`),
   server-only. O `env-scope.test.ts` passa a falhar se `CASA_*` ou os módulos de
   `features/casa/{db,queries}` aparecerem em `"use client"` ou como `NEXT_PUBLIC_`.
6. `export const dynamic = "force-dynamic"`; nada de `unstable_cache`/`"use cache"` com dado da
   casa; resposta `Cache-Control: private, no-store`. A área já é `noindex` pelo layout do admin.
7. Filtros e forms validados por zod com whitelist; toda query parametrizada; ids são uuid
   validado. O `ator_email` da trilha vem da sessão, nunca do form.
8. Insight e alerta renderizados como texto (só negrito, parser próprio); sem
   `dangerouslySetInnerHTML`.
9. Sem log de linha de dado nem de conteúdo de documento. Erro mostra mensagem genérica.
10. As abas e o link "Dados financeiros" só aparecem para o dono; a decisão é do servidor.
11. **Upload (fase 3):** arquivo de até 4 MB (o limite de corpo de request da Vercel é 4,5 MB),
    tipo conferido pelo conteúdo (assinatura `%PDF`, CSV/OFX parseável), não pela extensão. Senha
    de PDF, quando houver, é usada só em memória e **nunca** gravada. O bucket público não é usado:
    os bytes ficam em `casa_fin.documento_arquivo`, atrás do mesmo papel e da mesma RLS.
12. **Job de alertas (fase 2):** a rota agendada exige um segredo próprio (`CASA_CRON_SECRET`),
    não aceita sessão de usuário e só gera e grava alertas, sem devolver dado na resposta.

### 8.2 Banco (RLS e privilégios)

- Schema `casa_fin` **fora** dos "Exposed schemas" do PostgREST (conferir no painel ao aplicar).
- `anon`, `authenticated` e `PUBLIC` sem USAGE no schema e sem privilégio em nada.
- `financas_app` (o papel que serve o login do sócio) **sem nenhum privilégio** em `casa_fin`, em
  nenhuma fase.
- `casa_etl`: escrita, uso local, nunca na Vercel.
- `casa_app` por fase (cada passo é uma migration aditiva, §15):

| Fase | `casa_app` pode                                                                                                                                                                                                                                                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | SELECT em tudo, nada mais                                                                                                                                                                                                                                                                                     |
| 2    | + INSERT/UPDATE em `previsto`, `recorrencia`, `conciliacao`, `orcamento`, `parametro`, `conta_saldo`; INSERT em `alerta` e `evento`; UPDATE em `alerta` só das colunas `visto_em` e `resolvido_em`                                                                                                            |
| 3    | + INSERT em `documento`, `documento_arquivo`, `importacao`, `ingestao_linha`; UPDATE só de `documento.status/erro`, `importacao.status/resumo`, `ingestao_linha.decisao/dados`; INSERT/UPDATE em `override`, `insight` (`origem = admin`), `regra_categoria`; EXECUTE em `casa_fin.promover_importacao(uuid)` |
| 4    | + INSERT/UPDATE em `contrato`, `contrato_parcela`, `contrato_posicao`, `contracheque`, `contracheque_rubrica`, `simulacao_quitacao`                                                                                                                                                                           |

- **Nunca** UPDATE/DELETE direto do `casa_app` em `fatura`, `fatura_item` e `lancamento`. Dado
  realizado só entra pela função `promover_importacao` (security definer, `search_path` fixo,
  dona de um papel sem login), que reaplica as checagens de reconciliação. Correção humana vai
  para `override`, que não apaga o original.
- **Nenhum DELETE** para o `casa_app`: cancela-se (`cancelado_em`), como no acordo.
- `evento` é append-only: só SELECT e INSERT.
- RLS ligada **e forçada** em todas as tabelas; policies por papel, sem BYPASSRLS; views com
  `security_invoker`.

### 8.3 Testes de resistência (a escrita/leitura não autorizada FALHA)

**Banco** — `supabase/tests/0005_casa_financeiro_resistencia.sql`, no padrão do `0003`: cada caso
negativo executa a operação e dá `raise exception` se ela passar; só `insufficient_privilege`
conta como barrado; tudo em `rollback`. R1–R7 já rodaram contra a migration proposta num
Postgres 17 local (§7.2).

| #   | Quem            | Tenta                                                                                                                                                                                                                                     | Esperado                                   |
| --- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| R1  | `financas_app`  | `select` em `fatura`, `fatura_item`, `lancamento`, `insight`, `contrato`, `contrato_posicao`, `contracheque_rubrica`, `previsto`, `conciliacao`, `alerta`, `documento_arquivo`, `simulacao_quitacao`, `v_gasto`, `v_fechamento`, `v_item` | **barrado**                                |
| R2  | `anon`          | idem                                                                                                                                                                                                                                      | **barrado**                                |
| R3  | `authenticated` | idem                                                                                                                                                                                                                                      | **barrado**                                |
| R4  | `casa_app`      | (fase 1) `insert`/`update`/`delete` em `lancamento`, `override`, `previsto`, `alerta`, `insight`                                                                                                                                          | **barrado**                                |
| R5  | `casa_app`      | `select` nas views                                                                                                                                                                                                                        | passa                                      |
| R6  | `casa_etl`      | `select`/`update` em `public.vitor_fin_notas`                                                                                                                                                                                             | **barrado**                                |
| R7  | `casa_etl`      | `insert` de lançamento `receita` com valor negativo                                                                                                                                                                                       | **barrado** (trava de sinal)               |
| R8  | —               | schema `casa_fin` ausente dos "Exposed schemas"                                                                                                                                                                                           | conferido                                  |
| R9  | `casa_app`      | (fase 3) `update`/`delete` direto em `fatura_item` e `lancamento`                                                                                                                                                                         | **barrado** (só via função)                |
| R10 | `casa_app`      | (fase 2) `update`/`delete` em `evento`                                                                                                                                                                                                    | **barrado**                                |
| R11 | `casa_app`      | (fases 2 e 4) `update alerta set titulo = …`; `delete` em `contrato`/`previsto`                                                                                                                                                           | **barrado** (só `visto_em`/`resolvido_em`) |

**Aplicação** — `app/admin/financas/page.test.tsx`, `app/admin/financas/acordo-4trip/page.test.tsx`
e `lib/admin/*.test.ts`, com fake db que conta chamadas por banco:

| #   | Sessão                                                                                     | Esperado                                                                      |
| --- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| A1  | sem sessão em `/admin/financas`                                                            | redirect para `/admin/login`, **0 queries**                                   |
| A2  | sócio (só `financas`) em `/admin/financas`                                                 | redirect para `/admin/financas/acordo-4trip`, **0 queries no banco da casa**  |
| A3  | e-mail com `*`                                                                             | **não** é dono: mesmo tratamento do A2 (ou 403 sem `financas`), **0 queries** |
| A4  | e-mail com `casa` mas ≠ `CASA_OWNER_EMAIL`                                                 | **403, 0 queries**                                                            |
| A5  | `CASA_OWNER_EMAIL` vazia, e-mail com `casa`                                                | **403, 0 queries**                                                            |
| A6  | dono                                                                                       | renderiza Dados financeiros                                                   |
| A7  | sócio em `/admin/financas/acordo-4trip`                                                    | renderiza o acordo; HTML **não contém** "Dados financeiros"                   |
| A8  | `allowedSections(email, "x:*")`                                                            | não inclui `casa`                                                             |
| A9  | filtro malicioso (`cat=1 or 1=1`, `de=2026-13`)                                            | parâmetro descartado, query parametrizada                                     |
| A10 | sócio chamando as Server Actions/rotas de previsão, conciliação, alerta, upload e contrato | **401/403, 0 escritas**                                                       |
| A11 | rota do job de alertas sem o segredo, ou com sessão do dono mas sem o segredo              | **401, 0 escritas**                                                           |
| A12 | upload de arquivo > 4 MB, extensão `.pdf` com conteúdo não-PDF, mesmo arquivo duas vezes   | recusado; o 2º envio devolve "já enviado" (sha256)                            |

---

## 9. Plano de implementação com datas

**Prazo do Vitor:** "vamos iniciar a previsão do mês em jan/27", ou seja, previsões funcionando
no começo de janeiro. **Marco: segunda-feira, 05/01/2027.**

Para caber no prazo, a fase 1 se divide em duas: **1a** (dados no banco + consolidado e por
fatura) vem antes das previsões, porque a projeção de caixa precisa das faturas e das parcelas
futuras no banco; **1b** (as outras seis visões) vem logo depois do marco. A ordem do Vitor se
mantém (relatórios → previsões → dívidas). Só a parte da fase 1 que a previsão não usa fica para
a segunda semana de janeiro.

Um escopo por PR, cada um com `pnpm lint && pnpm typecheck && pnpm test` verde. "Produção" =
passo que só acontece depois de o SQL ir para a sessão Domus e o Vitor dar OK.

| PR  | Fase | Escopo                                                                                                                                                                                                                 | Abre      | Produção                                                                               |
| --- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------------------------------------------------------------------------------- |
| P1  | —    | Este spec (#117)                                                                                                                                                                                                       | 20/12     | —                                                                                      |
| P2  | 1a   | Acesso e rotas: seção `casa` `sensivel`, `*` não concede sensível, `requireCasaOwner(Api)`; acordo em `/admin/financas/acordo-4trip` com redirect dos links antigos; `/admin/financas` com a ordem do §3; testes A1–A8 | 21/12     | envs `CASA_OWNER_EMAIL` e seção `casa` no `ADMIN_ACCESS`                               |
| P3  | 1a   | Migration `0005_casa_financeiro.sql` (schema de todas as fases, `casa_app` só leitura) + teste de resistência R1–R8                                                                                                    | 21/12     | **22/12**: aplicar a 0005, senhas dos papéis, conferir "Exposed schemas"               |
| P4  | 1a   | ETL `scripts/casa-etl.ts` + checagens C1–C10 + simulação                                                                                                                                                               | 23/12     | **23/12**: 1ª carga (ago–dez, dez parcial); abr–jul quando o Domus gerar os itens (S5) |
| P5  | 1a   | UI base no design do PR #118: `features/casa/`, filtros, seletor de mês, Consolidado e Por fatura                                                                                                                      | 28/12     | env `CASA_DATABASE_URL` na Vercel                                                      |
| P6  | 2    | Migration `0006` (grants da fase 2, seed dos parâmetros) + previsões, recorrências e saldo inicial das contas (cadastro e lista)                                                                                       | 30/12     | **30/12**: aplicar a 0006                                                              |
| P7  | 2    | Projeção de caixa: `v_projecao_caixa` + tela "Quanto posso gastar" (mês a mês, cenários conservador e base)                                                                                                            | 04/01     | a view vai na 0006 ou numa 0007 aditiva                                                |
| —   | —    | **Marco: previsão de janeiro/27 em uso**                                                                                                                                                                               | **05/01** | —                                                                                      |
| P8  | 2    | Conciliação previsto × realizado (sugestão automática + confirmação) e a visão Previsto × realizado                                                                                                                    | 08/01     | —                                                                                      |
| P9  | 2    | Alertas no admin (selo + lista) e job diário                                                                                                                                                                           | 12/01     | env `CASA_CRON_SECRET` + agendamento                                                   |
| P10 | 1b   | Visões Fechamento, Essencialidade, A investigar, Fora da regra, Parcelas futuras                                                                                                                                       | 15/01     | —                                                                                      |
| P11 | 1b   | Mês a mês + leitura do mês (importada + automática)                                                                                                                                                                    | 19/01     | —                                                                                      |
| —   | 3    | Upload de fatura e extrato (§13), em 5 PRs                                                                                                                                                                             | fev/27    | migration com `promover_importacao`                                                    |
| —   | 4    | Dívidas e simulação de quitação (§14), em 3 PRs                                                                                                                                                                        | mar/27    | migration com `v_divida`                                                               |

**O prazo é realista para o essencial, com três condições:**

1. **Aprovação em até 1 dia útil** para cada passo de produção (0005 em 22/12, carga em 23/12,
   0006 em 30/12). Uma aprovação que escorregue no recesso empurra o marco no mesmo tanto.
2. **O PR #118 (design) mergeado até 26/12**, para o P5 não esperar.
3. **O marco de 05/01 é "previsão em uso"**: cadastrar previsões e recorrências, informar o saldo
   inicial e ver o "quanto posso gastar" de janeiro em diante. A conciliação (08/01) e os alertas
   (12/01) chegam na semana seguinte; até lá, o Vitor marca à mão o que já entrou ou saiu.

**O que não cabe até 05/01:** as visões da fase 1b, o upload e as dívidas. Na projeção de
janeiro, os compromissos fora da folha (empréstimo pessoal, parcela do carro, imposto parcelado)
entram como **recorrências de despesa**. Na fase 4 eles viram contratos, e a recorrência ligada
ao contrato sai da projeção para não contar duas vezes (`recorrencia.contrato_id`).

**Dado realizado em janeiro:** enquanto o upload não existe, o realizado chega pelo ETL a partir
do Domus. Para a conciliação e os alertas de janeiro não esperarem o fim do mês, a proposta é
rodar a carga **toda semana** com os extratos parciais que o Domus já recebe (dezembro já está
assim). A fatura de dezembro (vencimento em 07/01) entra quando o Domus gerar as fichas.

**Critério de pronto da fase 1** (1a + 1b): para cada mês de abr a nov/2026, a tela mostra os
mesmos totais do relatório estático correspondente, conferidos pelo ETL (C1–C10) e por inspeção
na tela renderizada. O Domus continua gerando em paralelo até isso valer (S3).

---

## 10. Decisões e suposições

| #   | Situação     | Decisão / suposição                                                                                                                                                             |
| --- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | **decidido** | `/admin/financas` = "Dados financeiros"; o acordo vira a aba "Acordo 4trip", em rota própria com a guarda de hoje (§3).                                                         |
| S2  | **decidido** | Só o Vitor vê. Nem o sócio nem a família (seção `casa` + `CASA_OWNER_EMAIL`, que só existe na env).                                                                             |
| S3  | **decidido** | O Domus continua gerando em paralelo até o site provar que bate. Até lá, o Domus é a referência e o ETL é a carga.                                                              |
| S4  | **decidido** | Essencialidade de out/nov: esperar o fechamento no Domus. Até lá, "não calculada".                                                                                              |
| S5  | **decidido** | Abr–jul: a sessão Domus gera os itens a partir dos PDFs, e o ETL os carrega como `granularidade = itens`. O parser de `.md` fica só como fallback.                              |
| S6  | **decidido** | Projeto Supabase `hwnpgtdceyixmgriimfw`, schema `casa_fin` separado.                                                                                                            |
| S7  | **decidido** | Ordem: fase 1 relatórios → **fase 2 previsões, projeção e alertas** → fase 3 upload → **fase 4 dívidas e quitação** ("vivi primeiro, depois paga").                             |
| S8  | proposta     | Upload como fase 3: o Domus em paralelo cobre a ingestão até lá, e o upload é a parte mais arriscada. Ele vem antes das dívidas porque deixa a conciliação perto do tempo real. |
| S9  | **decidido** | Avisos só no admin, por enquanto.                                                                                                                                               |
| S10 | **decidido** | Reserva mínima: o campo existe e começa em **zero**.                                                                                                                            |
| S11 | **decidido** | A previsão de salário é pelo **líquido**; o consignado de folha fica fora do caixa.                                                                                             |
| S12 | **decidido** | O acordo 4trip (o Vitor recebe) **fica fora** de previsões, dívidas, projeção e "quanto posso gastar". Continua só como aba própria.                                            |
| S13 | **decidido** | Dezembro/26 aparece em andamento, marcado como **parcial**.                                                                                                                     |
| S14 | **decidido** | Fase 4: o Vitor consegue os comprovantes de ADE (taxa e CET) e o valor de quitação de cada contrato com os credores.                                                            |
| S15 | proposta     | Fase 1 dividida em 1a e 1b para caber no prazo (§9).                                                                                                                            |

## 11. Dúvidas abertas

| #   | Dúvida                                                                                                                                                      | Impacto               |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| D17 | Dividir a fase 1 em 1a/1b (S15) para chegar em 05/01: ok?                                                                                                   | ordem dos PRs         |
| D18 | Carga semanal do ETL em janeiro, com os extratos parciais que o Domus já recebe: ok? Quem roda (a sessão Domus, com a simulação mostrada antes)?            | conciliação e alertas |
| D19 | Upload como fase 3, entre previsões e dívidas (S8): ok?                                                                                                     | plano de fevereiro    |
| D20 | Na projeção, o gasto variável do cartão (mercado, combustível etc.) entra como previsão manual, ou o sistema usa a média dos últimos 3 meses como sugestão? | "quanto posso gastar" |

Respondidas em 20/12 e incorporadas acima: D1 (projeto), D3, D4, D7, D8 (e-mail do dono, só na
env), D9, D10 (acordo fora), D11, D12, D13, D14, D15, D16 (ordem).

---

## 12. Fase 2 — previsões, projeção de caixa e alertas

**Objetivo (palavras do Vitor, resumidas):** lançar as previsões de recebimento e de gasto e ter
ajuda para controlar o dinheiro futuro: o que pode e o que não pode gastar. Os dados ficam salvos,
ele vê no sistema, e o sistema avisa. **Prazo: previsão do mês em uso em 05/01/2027.**

O acordo 4trip não entra em nada desta fase (S12).

### 12.1 Previsto × realizado

- **Previsto** (`previsto`) é a intenção: receita ou despesa futura, com data, valor, certeza
  (`confirmada · provavel · incerta`), conta ou cartão e categoria. Pode ser avulso ("recebimento
  de um projeto em março") ou gerado por uma **recorrência** (`recorrencia`: salário líquido todo dia N,
  aluguel, escola, a parcela de um empréstimo enquanto ele não vira contrato na fase 4), que materializa as ocorrências até o horizonte da projeção, sem duplicar
  (`unique (recorrencia_id, data_prevista)`).
- **Realizado** continua sendo `lancamento` e `fatura_item` (e `contracheque_rubrica` na fase 4). Previsto e
  realizado nunca se misturam numa tabela só.
- **Conciliação** (`conciliacao`) liga um previsto (ou uma parcela de contrato) a um ou mais
  realizados, com valor, o que permite pagamento parcial e vários-para-um.
  - Sugestão automática: mesmo sentido, valor dentro da tolerância (padrão: o maior entre 1% e
    R$ 5), data a até ±5 dias, mesma conta quando informada, **candidato único**. Fica
    `confirmada = false` até o Vitor confirmar; sem candidato único, não sugere.
  - Na fase 4, a parcela de contrato também concilia (o consignado em folha, com a rubrica do
    contracheque pelo `contrato_id`).
- Status do previsto, derivado: `pendente · parcial · realizado · atrasado` (data passou sem
  conciliação) `· cancelado`.
- Visão **Previsto × realizado** por mês: o previsto, o realizado, a diferença e a lista do que
  não chegou ou não foi pago.

- **Cadastro em janeiro:** formulário de previsão (avulsa ou recorrente) e de saldo inicial por
  conta (`conta_saldo`, `fonte = manual`), com trilha em `evento`. Sem DELETE: cancela-se.

### 12.2 Projeção de caixa ("quanto posso gastar")

Mês a mês, do mês corrente até o horizonte (`parametro.horizonte_meses`, padrão 6, como na tela de Previsões):

```
saldo_inicial(m)      = saldo final projetado de m−1   (m0: último conta_saldo de cada conta ativa)
+ entradas(m)         = previsto receita pendente em m   (cenário conservador: só 'confirmada';
                                                          cenário base: + 'provavel')
− compromissos(m)     = previsto despesa pendente em m
                      + (fase 4) parcelas de contrato a pagar em m, EXCETO forma_pagamento = 'folha';
                        recorrência ligada a contrato (recorrencia.contrato_id) sai da soma
                      + fatura com vencimento em m ainda não paga
                      + parcelas de cartão já contratadas que vencem na fatura de m (fatura_parcela_futura)
                      + orçamento de consumo recorrente que vai para o cartão (se cadastrado)
= saldo_final(m)
disponível_para_gastar(m) = saldo_final(m) − reserva_minima − guardar_por_mes   (os dois começam em 0)
```

- **Consignado em folha fica fora do caixa**, porque o salário previsto é o líquido (S11): o
  desconto já aconteceu antes de o dinheiro existir. Ele aparece na visão Dívidas (fase 4), não duas vezes.
- O gasto novo no cartão no mês `m` só sai do caixa no vencimento (`m+1`). A tela mostra os dois
  números: o teto de gasto em conta no mês e o teto de compra no cartão no mês (que pesa no mês
  seguinte).
- **"Pode / não pode":** `disponível_para_gastar` por mês, com semáforo; e os orçamentos
  (`orcamento`, por categoria ou por faixa de essencialidade, ex.: teto para conforto + supérfluo)
  comparados ao realizado do mês corrente.
- O gasto variável do cartão no futuro (mercado, combustível) entra como previsão; a sugestão
  pela média dos últimos meses é a dúvida D20.
- As views `v_projecao_caixa` e `v_previsto_status` entram na migration da fase 2 (`0006`).
- **Tela de Previsões (design do PR #118):** o form "Lançar previsão" grava em `recorrencia`
  (uma vez = início e fim no mesmo mês; todo mês = `fim` nulo; por N meses = `fim` no N-ésimo mês;
  dia opcional). "Confirmada" vira `certeza = 'confirmada'` e "não confirmada" vira `'provavel'`.
  "Remover" é `ativa = false`. O **gasto de costume** é a média de `fatura_item` com `valor > 0`
  e sem parcela (`parcela_total` nulo) dos 3 últimos meses carregados, calculada na view da `0006`.
  O "guardar por mês" é o `parametro.guardar_por_mes`, editável pelo dono na fase 2.

### 12.3 Alertas

Geração em TypeScript, determinística, sobre as views. Roda (a) depois de cada importação ou
edição e (b) num agendamento diário (Vercel Schedules, rota com `CASA_CRON_SECRET`). Cada alerta
tem `chave` de deduplicação (tipo + alvo + período), então rodar de novo não repete aviso.

| Tipo                         | Quando                                                              |
| ---------------------------- | ------------------------------------------------------------------- |
| `fatura_vencendo`            | fatura não paga a N dias do vencimento (padrão 3)                   |
| `parcela_contrato_vencendo`  | (fase 4) parcela de contrato fora da folha a N dias                 |
| `previsto_atrasado`          | despesa prevista com data passada e sem conciliação                 |
| `receita_nao_chegou`         | receita prevista confirmada sem conciliação X dias depois da data   |
| `caixa_negativo_projetado`   | `saldo_final(m) < reserva_minima` em algum mês do horizonte         |
| `orcamento_estourado`        | realizado do mês passou o teto (aviso a 80% e a 100%)               |
| `limite_alto`                | limite do cartão acima de X% (padrão 90%)                           |
| `juros_ou_multa`             | fatura ou extrato com juros, multa ou mora                          |
| `fora_da_regra_novo`         | compra nova no cartão errado                                        |
| `contrato_terminando`        | (fase 4) contrato na última parcela: "libera R$ X/mês a partir de…" |
| `worklist_alta`              | a investigar acima de X% do consumo                                 |
| `fechamento_nao_confere`     | `v_fechamento.confere = false`                                      |
| `documento_pendente`         | documento esperado do mês não chegou (checklist mensal)             |
| `contas_acima_receita`       | contas previstas + parcelas passam da receita prevista no mês       |
| `meses_apertados`            | livre abaixo do gasto de costume (um alerta só, com o pior mês)     |
| `receita_nao_confirmada`     | mês que depende de receita não confirmada (mostra o livre sem ela)  |
| `parcelas_acima_pct_receita` | parcelas de cartão acima de 10% da receita prevista do mês          |

Exibição: um selo com o nº de alertas abertos no `/admin` (só para o dono) e uma lista em
`/admin/financas`, com "visto" e "resolvido". Só no admin, por enquanto (S9).

---

---

## 13. Fase 3 — subir fatura e extrato pelo admin

**Quando:** fevereiro/27, depois das previsões e antes das dívidas (S8). **Objetivo (palavras do Vitor):** subir as faturas e os extratos pelo admin, e o relatório se
monta. É o que o Domus faz hoje por fora (`parse_*` → `classify` → ingest → relatórios), trazido
para dentro do site.

### 13.1 Fluxo

```
[Enviar documento]  tipo (fatura · extrato · contracheque) + conta/cartão + competência (+ senha do PDF, se houver)
      │ guarda de dono · ≤ 4 MB · conteúdo conferido · sha256 (já enviado? para aqui)
      ▼
documento (recebido) + documento_arquivo
      │ parser da instituição/formato → linhas
      │ classificação: overrides → regra_categoria → regra_essencialidade (primeira que casa vence)
      │ pareamento de transferência interna (extrato) · projeção de parcelas (fatura)
      ▼
importacao (em_revisao) + ingestao_linha  ← problemas marcados: sem regra, duplicada, fora da regra
      │ tela de revisão: o Vitor aceita, edita (categoria, pessoa, pista) ou descarta cada linha;
      │ identificar um estabelecimento pode criar regra_categoria para os próximos meses
      ▼
promover_importacao(id)  — security definer, uma transação:
      reaplica as checagens (Σ itens = total declarado, parcelas ≈ saldo em aberto, trava de sinal)
      grava fatura/fatura_item/lancamento/contracheque com origem_chave · evento · documento importado
      ▼
competencia_status atualizado · alertas e insights automáticos recalculados · relatório pronto
```

### 13.2 Parsers

- Um parser por **instituição × formato**, portado dos scripts do Domus (`parse_inter.py`,
  `parse_mp.py`, `extratos/parse.py`, `parse_bb_pdf.py`, `parse_inter_extrato.py`), com as
  armadilhas já documentadas lá (o total do cartão exclui créditos; antecipação × contratos
  gêmeos; prefixo de adquirente não é categoria; beneficiário preenchido no Pix no crédito).
- O Domus usa `pdftotext -layout`, que não existe na Vercel. Proposta: extrair texto com posição
  via pdf.js (`unpdf`) em TypeScript e reconstruir as colunas. Alternativa: função Python na
  Vercel reaproveitando os parsers, se o layout não reconstruir bem.
- **Teste de ouro sem dado no git:** um script local roda cada parser contra os PDFs reais do
  Domus e compara com o SQLite (mesmas checagens C1–C3 do ETL). No repo, só fixtures sintéticas.
- Formato novo ou layout que mudou (como já aconteceu com o PDF da conta-hub em set/26): o parser
  falha alto, o documento vai para `falhou` com o motivo, e nada é gravado.

### 13.3 O que muda na tela

- Botão "Enviar documento" e uma lista de documentos do mês, com o status de cada um.
- Tela de revisão da importação: totais declarado × lido, linhas com problema primeiro.
- A worklist "A investigar" ganha formulário (categoria, pessoa, pista) que grava `override` e,
  se ele quiser, cria a regra.
- A leitura do mês pode ser escrita no admin (`insight.origem = admin`), ao lado dos insights
  automáticos.

### 13.4 Fonte da verdade

O Domus continua gerando em paralelo até o site provar que bate (S3). Durante esse período, o
mês enviado pelo admin é **conferido** contra o SQLite do Domus com as mesmas checagens C1–C3 do
ETL, e a carga do ETL não sobrescreve uma importação de `fonte = upload` (a `origem_chave` acusa
o conflito e a simulação para). Quando os meses enviados pelo admin baterem com o Domus, a
decisão de desligar o pacote estático é do Vitor.

---

## 14. Fase 4 — dívidas e simulação de quitação

**Quando:** março/27, por último ("vivi primeiro, depois paga"). **Objetivo:** controle das
dívidas e ideias de como pagá-las, inclusive **qual consignado quitar primeiro**. O acordo 4trip
não entra (S12).

### 14.1 Dívidas

Cadastro em `contrato`, um por contrato: tipo (consignado em folha, empréstimo pessoal,
consignado em conta, negociação de cartão, financiamento familiar, imposto parcelado),
credor, principal, data, nº de parcelas, valor da parcela, taxa mensal, CET, sistema
(Price/SAC/sem juros), forma de pagamento, situação e o contrato que o substituiu em caso de
refinanciamento. O cronograma fica em `contrato_parcela`; o saldo devedor informado por uma
fonte, em `contrato_posicao`.

- **Parcelado de cartão** não vira contrato: já sai das faturas (`fatura_parcela_futura`). A view
  `v_divida` junta os dois.
- Os compromissos que a fase 2 cadastrou como recorrência de despesa viram contrato; a
  recorrência ganha `contrato_id` e sai da projeção, que passa a ler o cronograma do contrato.
- Visão **Dívidas**: total devido (nominal e a valor presente), parcela mensal somada por forma
  de pagamento (a da folha separada da que sai do caixa), data de fim de cada contrato, gráfico
  de quando cada parcela acaba e quanto a casa respira a cada término ("em mês tal, libera R$ X
  por mês").
- **Carga inicial** pelo ETL a partir do Domus (contracheques, comprovantes de ADE com taxa e CET,
  que o Vitor consegue — S14). A
  partir daí, o cadastro e o upload de contracheque mantêm tudo em dia. Os números ficam no
  banco, nunca no repo.

### 14.2 Simulação de quitação antecipada

É **cálculo para a decisão do Vitor**: não recomenda produto, investimento nem crédito novo.

Para cada contrato ativo, na data-base:

| Grandeza                   | Como                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Parcelas restantes `n`     | do cronograma, conciliado com o que já foi pago                                                                                       |
| Nominal restante           | `n × parcela`                                                                                                                         |
| Saldo de quitação estimado | valor presente das parcelas restantes à taxa do contrato: `PMT × (1 − (1+i)^−n) / i` (Price); no SAC, soma das amortizações restantes |
| Saldo de quitação usado    | **a cotação do credor** (`contrato_posicao.valor_quitacao`), se houver e for recente; senão, o estimado, marcado como estimativa      |
| **Juros evitados**         | `nominal restante − saldo de quitação`                                                                                                |
| Juros evitados por R$ 1    | `juros evitados ÷ saldo de quitação`                                                                                                  |
| Alívio mensal              | a parcela que deixa de sair (e, no consignado em folha, a margem que volta)                                                           |
| Meses de alívio por R$ 1   | `parcela ÷ saldo de quitação`                                                                                                         |

- Taxa usada: o **CET** quando cadastrado (inclui IOF e seguro), senão a taxa mensal. Sem
  nenhuma das duas, a taxa implícita é calculada de principal, parcela e prazo (TIR por Newton) e
  marcada como inferida. Contrato sem juros (financiamento familiar) tem juros evitados zero e só
  aparece pelo alívio mensal.
- **Comparativo lado a lado**, com duas ordenações que ele escolhe:
  - **maior taxa primeiro**: a que mais reduz juros por real usado;
  - **maior alívio mensal por real**: a que mais libera caixa por mês.
    As duas coincidem quando a taxa domina e divergem quando um contrato curto e barato libera
    muita parcela. A tela mostra as duas, sem escolher por ele.
- Com um **valor disponível** informado, a simulação distribui o valor pela ordenação escolhida
  (quita inteiro enquanto cabe e mostra o que sobra) e mostra o efeito em juros totais, na parcela
  mensal e na data em que a última dívida acaba.
- A redução proporcional de juros na liquidação antecipada é garantida pelo CDC (art. 52, §2º),
  e o desconto é calculado pela taxa do contrato. Mesmo assim, a cotação do credor é o número que
  vale. A tela diz isso.
- Simulação salva em `simulacao_quitacao` (data-base, parâmetros, resultado) para comparar ao longo
  do tempo.
- Cálculo em funções puras de TypeScript, com teste de propriedade: o saldo Price com `i = 0` é
  `n × PMT`; os juros evitados nunca são negativos; o valor presente decresce com a taxa.

- **Ideias para pagar as dívidas**, como cálculo e não como conselho: quanto o cortável do mês
  (faixas 1 + 2 da essencialidade) cobriria de cada contrato; em que mês a projeção de caixa da
  fase 2 abre folga para quitar o contrato X; o efeito da quitação na projeção.

---

## 15. Migrations por fase (sempre aditivas)

| Migration | Fase | Conteúdo                                                                                                                                                                            |
| --------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0005`    | 1    | schema de **todas** as fases, RLS forçada, `casa_app` só leitura, `casa_etl`, seed dos parâmetros (`reserva_minima = 0`, `guardar_por_mes = 0`, horizonte 6) e das regras de alerta |
| `0006`    | 2    | grants da fase 2 (previsões, recorrências, conciliação, orçamento, parâmetros, saldo, alertas); views `v_projecao_caixa`, `v_previsto_status`                                       |
| `0007`    | 3    | grants da fase 3; função `promover_importacao` (security definer)                                                                                                                   |
| `0008`    | 4    | grants da fase 4; view `v_divida`                                                                                                                                                   |

Nenhuma delas apaga ou altera coluna existente: as tabelas já nascem na `0005`, e o que muda
depois é permissão, view e função.
