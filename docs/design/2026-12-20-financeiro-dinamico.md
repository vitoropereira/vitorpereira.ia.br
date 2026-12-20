# Dados financeiros — decisões de design

Protótipo clicável da página **Dados financeiros** do `/admin`, que leva para
dentro do site os relatórios mensais que hoje saem em HTML estático no Domus
(fichas de fatura, consolidado, fechamento de caixa e essencialidade).

- Protótipo: [`2026-12-20-financeiro-dinamico/prototipo.html`](2026-12-20-financeiro-dinamico/prototipo.html)
  (abrir direto no navegador, sem build)
- Screenshots: [`2026-12-20-financeiro-dinamico/screenshots/`](2026-12-20-financeiro-dinamico/screenshots/)

> **Todos os dados são fictícios.** Pessoas (Ana, Bruno, Clara, Davi), cartões
> ("Cartão 1/2/3"), estabelecimentos e valores são gerados por uma seed no
> próprio HTML. Nada vem dos relatórios reais da família.

## Estrutura

| Camada        | Decisão                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Menu do admin | Grupo **Finanças**: **Dados financeiros** (`/admin/financas`), **Previsões** (próxima fase, já desenhada, selo "próximo") e **Dívidas** (desativado, selo "em breve")                                                                                                                                                                                                                                                                                                                                                                                                            |
| Mês           | É o assunto da página: título grande com ‹ › e, no desktop, uma faixa com os meses carregados e o consumo de cada um (clicável)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Filtros       | Uma barra só: período (mês / 3 meses / tudo), cartão (chips com a cor do cartão), pessoa, categoria e as 7 faixas de essencialidade (5→1, 0, ?)                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Visões        | 8 abas: Consolidado, Por fatura, Fechamento de caixa, Essencialidade, A investigar, Fora da regra, Parcelas futuras, Mês a mês. "A investigar" e "Fora da regra" mostram a contagem. Uma 9ª aba, **Acordo 4trip**, fica separada à direita: é o conteúdo atual de `/admin/financas` (Notas, Parcelas, trilha), sem mudança, numa rota própria, `/admin/financas/acordo-4trip`, com guarda própria (o sócio entra só no acordo e não chega à página da casa); `?aba=acordo` redireciona para ela. Nela somem mês e filtros. O acordo não entra em nenhum KPI, insight ou previsão |
| Estado        | Mês, filtros e aba ficam na URL (hash no protótipo; `searchParams` na página real), então um link abre exatamente a mesma leitura                                                                                                                                                                                                                                                                                                                                                                                                                                                |

## Decisões

1. **Segue o design system do admin**, não o dos relatórios do Domus. Mesmos
   tokens de `app/globals.css` (fundo, borda, `--primary`, raio), Inter,
   números tabulares, tema claro e escuro. Os relatórios usam cabeçalho
   laranja/verde em gradiente e cards com sombra; aqui ficou plano, com borda
   de 1px, como `/admin/financas` e `/admin/fabrica`.
2. **A cor tem um trabalho: a régua de essencialidade.** A ordem verde → azul →
   roxo → laranja → vermelho → cinza-escuro → cinza é a mesma dos emojis dos
   relatórios (🟢🔵🟣🟠🔴⚫⚪), então quem já lê o Domus reconhece. Ela aparece
   na régua do consolidado (com o colchete "cortável" sobre as faixas 1+2), nos
   botões de filtro, no selo de cada lançamento e nas colunas do mês a mês.
   Categoria e cartão têm paletas próprias, usadas só em barras e pontos.
3. **Números do mês numa faixa só** (consumo, a pagar, juros, dívida parcelada),
   com divisórias e variação contra o período anterior, em vez de 4 cards
   iguais.
4. **Insights são clicáveis e levam à prova.** Cada card da "Leitura do mês"
   abre a aba ou o filtro que o sustenta ("5 lançamentos sem dono" → A
   investigar; "Varejo foi o que mais subiu" → filtra Varejo). No protótipo os
   insights são regras simples (maior variação, sem dono, fora da regra, limite
   acima de 90%, cortável, parcela nova); o texto editorial do Domus pode
   entrar como mais um card.
5. **Tudo responde aos filtros, menos o que é número do banco.** Total a pagar e
   o fechamento de caixa vêm de fatura/extrato inteiros. Quando um filtro não
   se aplica, a tela diz isso no lugar (aviso no caixa, rótulo no "A pagar").
6. **Comparação só entre períodos do mesmo tamanho.** "3 meses" contra os 3
   anteriores; se não houver, a tela diz "sem período anterior do mesmo
   tamanho" em vez de comparar 3 meses com 2.
7. **"A investigar" é uma lista de trabalho.** Escolher o dono no select tira o
   lançamento da lista e ele passa a contar para a pessoa (no protótipo, só em
   memória).
8. **Fechamento de caixa como livro-razão**: receita, despesa, fatura paga,
   déficit/superávit, depois as fontes que cobriram (reserva, empréstimo,
   reembolso) e a variação do saldo com o "confere".
9. **Mobile**: menu do admin vira gaveta, filtros recolhem num botão com a
   contagem de ativos, abas rolam na horizontal, tabelas escondem colunas
   secundárias (data, categoria, cartão) em vez de rolar de lado.

## Escopo confirmado pelo Vitor (20/12/2026)

- `/admin/financas` vira **Dados financeiros**; o acordo atual vira a aba
  **Acordo 4trip**, que é rota própria (`/admin/financas/acordo-4trip`,
  decidido no spec, PR #120) e não um `?aba=`.
- O acordo 4trip é dinheiro a receber, mas fica fora do gerenciamento
  financeiro: só a aba própria, fora de todo KPI, insight e previsão.
- Só o Vitor vê a página (seção `financas` do `ADMIN_ACCESS`, como hoje).
- Ordem das fases:
  1. relatórios (esta página);
  2. **Previsões**: receitas e despesas futuras, "quanto posso gastar" mês a
     mês e alertas, prontas para a previsão de janeiro/2027;
  3. **Dívidas**: dívidas, consignados e qual quitar primeiro, por último.

## Previsões (fase 2)

Item próprio no menu, fora das abas: é outra pergunta ("quanto posso gastar
daqui pra frente?"), não outra leitura do mês. Mês, filtros e abas somem.
Screenshots `desktop-12-previsoes` e `mobile-08-previsoes`.

1. **Quanto posso gastar**, jan–jun/2027: livre = receita prevista − contas
   previstas − parcelas de cartão já contratadas − o que se quer guardar.
   Uma barra empilhada por mês (contas, parcelas, guardar, livre) e o valor
   livre à direita, verde se cobre o gasto de costume, laranja se não cobre,
   vermelho se negativo.
2. **Gasto de costume** = média do consumo variável (sem parcelas) dos 3
   últimos meses carregados, desenhada como linha tracejada sobre a barra:
   dá para ver na hora se o livre alcança o hábito.
3. **Parcelas entram sozinhas**, vindas da mesma conta da aba Parcelas
   futuras; não se lança parcela à mão.
4. **"Guardar por mês"** é um campo editável; a projeção e os alertas
   recalculam na hora.
5. **Alertas**: mês em que as contas passam da receita; quantos meses sobram
   menos que o costume (um alerta só, com o mês mais apertado, em vez de um
   por mês); mês que depende de receita não confirmada, com o livre sem ela;
   parcelas acima de 10% da receita.
6. **Lançar previsão**: tipo (receita/despesa), descrição, valor, mês de
   início, repetição (uma vez / todo mês / por N meses) e "confirmada". A
   lista embaixo mostra tudo que foi lançado, com Remover.

- **[SUPOSIÇÃO]** Horizonte fixo de 6 meses, a partir do mês seguinte ao
  último carregado. Previsão de receita sem pessoa nem conta de destino.
- Para o schema: precisa de uma tabela de previsões (tipo, valor, início,
  recorrência, nº de meses, confirmada) que hoje não existe no `casa_fin`.

## Suposições (marcadas, para validar)

- **[SUPOSIÇÃO]** Abas em vez de uma página longa como os relatórios: o
  consolidado já é longo sozinho, e cada aba responde uma pergunta.
- **[SUPOSIÇÃO]** Período máximo = meses carregados (5 no protótipo); sem
  seletor de intervalo livre por data.
- **[SUPOSIÇÃO]** O admin hoje é estreito (`max-w-xl`/`max-w-5xl`, sem menu
  lateral). A página nova pede o layout largo com menu; vale levar o menu para
  o `/admin` inteiro, ou só para Finanças.

## Para alinhar com o schema (spec-financeiro)

- `casa_fin.competencia_status` (faturas/extratos/fechamento parciais ou
  pendentes) deve aparecer na faixa de meses e na aba do caixa: mês sem
  extrato não pode mostrar "confere". O protótipo ainda não marca isso.
- `fatura.granularidade = 'resumo'` (fatura sem itens): a aba Por fatura
  precisa de um estado "só temos o resumo do banco" em vez da tabela vazia.
- Papéis `casa_pessoal / trabalho / nao_usar` em `cartao_conta.papel`
  alimentam direto a aba Fora da regra.

## Fora do escopo

Implementação em Next.js, queries, permissões (`requireAdmin("financas")` ou
seção nova), Previsões além do protótipo, Dívidas (só o lugar no menu) e edição de categoria/regra.
