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

| Camada        | Decisão                                                                                                                                                                                                                                                                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Menu do admin | Grupo **Finanças**: **Dados financeiros** (`/admin/financas`) e dois itens desativados marcando as próximas fases: **Importar arquivos** e **Previsões & dívidas**, ambos "em breve"                                                                                                                                                                                   |
| Mês           | É o assunto da página: título grande com ‹ › e, no desktop, uma faixa com os meses carregados e o consumo de cada um (clicável)                                                                                                                                                                                                                                        |
| Filtros       | Uma barra só: período (mês / 3 meses / tudo), cartão (chips com a cor do cartão), pessoa, categoria e as 7 faixas de essencialidade (5→1, 0, ?)                                                                                                                                                                                                                        |
| Visões        | 8 abas: Consolidado, Por fatura, Fechamento de caixa, Essencialidade, A investigar, Fora da regra, Parcelas futuras, Mês a mês. "A investigar" e "Fora da regra" mostram a contagem. Uma 9ª aba, **Acordo 4trip**, fica separada à direita: é o conteúdo atual de `/admin/financas` (Notas, Parcelas, trilha), sem mudança, em `?aba=acordo`; nela somem mês e filtros |
| Estado        | Mês, filtros e aba ficam na URL (hash no protótipo; `searchParams` na página real), então um link abre exatamente a mesma leitura                                                                                                                                                                                                                                      |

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
  **Acordo 4trip**.
- Só o Vitor vê a página (seção `financas` do `ADMIN_ACCESS`, como hoje).
- Próximas fases, ainda sem desenho, já com lugar no menu:
  - fase 2, **Importar arquivos**: subir faturas e extratos pelo admin;
  - fase 3, **Previsões & dívidas**: recebimentos futuros, dívidas e
    consignados (qual quitar primeiro), quanto posso gastar e alertas.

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
seção nova), as fases 2 e 3 (só o lugar no menu) e edição de categoria/regra.
