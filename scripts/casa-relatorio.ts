// Leitura dos relatórios HTML do Domus (memory/financeiro/relatorios) para a
// tabela casa_fin.insight e para fatura_item.pista. Só o que é texto escrito à
// mão entra aqui; número, categoria, parcela e "fora da regra" o site calcula
// dos itens. O HTML sai do template da skill brain-invoice: as classes
// (.badge, .att .item, .recs, .person, .fnote, .h-sub) são estáveis desde
// abr/26. Roda no type-stripping do Node: nada de enum nem import sem `.ts`.

export type Tipo =
  | "status"
  | "atencao"
  | "recomendacao"
  | "nota_positiva"
  | "nota_kpi";
export type Tom = "alerta" | "positivo" | "neutro";

export type Texto = {
  tipo: Tipo;
  tom: Tom;
  titulo: string | null; // em nota_kpi é a "vaga": kpi:…, secao:…, sub:…, pessoa:…, parcelas
  valor_rotulo: string | null;
  corpo_md: string;
  ordem: number;
};

export type Pista = { descricao: string; valor: number; pista: string };

export type Arquivo =
  | { competencia: string; escopo: "consolidado" }
  | { competencia: string; escopo: "fatura"; cartao: string };

// 2026-11-fatura-banco-ana.html → fatura de "bancoana" (o
// codigo_origem "Banco/Ana" normalizado por chaveCartao).
export function arquivoRelatorio(nome: string): Arquivo | null {
  const m =
    /^(\d{4})-(\d{2})-(?:(consolidado-familia)|fatura-([a-z]+)-([a-z]+))\.html$/.exec(
      nome,
    );
  if (!m) return null;
  const competencia = `${m[1]}-${m[2]}-01`;
  return m[3]
    ? { competencia, escopo: "consolidado" }
    : { competencia, escopo: "fatura", cartao: `${m[4]}${m[5]}` };
}

export const chaveCartao = (codigoOrigem: string) =>
  codigoOrigem.toLowerCase().replace(/[^a-z]/g, "");

const ENTIDADES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  nbsp: " ",
};

// Fragmento de HTML → texto com **negrito**, que é o único realce dos relatórios.
export function paraMd(html: string): string {
  return html
    .replace(/<\/?(?:b|strong)>/g, "**")
    .replace(/<br\s*\/?>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTIDADES[e])
    .replace(/[ \t\r]*\n[ \t\r]*/g, "\n")
    .replace(/[ \t\r]+/g, " ")
    .replace(/\*\*\*\*/g, "")
    .trim();
}

const real = (s: string) => Number(s.replace(/[^\d,-]/g, "").replace(",", "."));

// Conteúdo do primeiro <div class="…"> a partir de `ini`, casando os divs
// aninhados (as barras dos cards têm div dentro de div).
function divEm(html: string, ini: number): string {
  const abre = html.indexOf(">", ini) + 1;
  let n = 1;
  const re = /<div\b|<\/div>/g;
  re.lastIndex = abre;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    n += m[0] === "</div>" ? -1 : 1;
    if (n === 0) return html.slice(abre, m.index);
  }
  return html.slice(abre);
}

function divsDaClasse(
  html: string,
  classe: RegExp,
): { classe: string; corpo: string }[] {
  const out: { classe: string; corpo: string }[] = [];
  const re = /<div class="([^"]*)"/g;
  for (let m = re.exec(html); m; m = re.exec(html))
    if (classe.test(m[1])) {
      const corpo = divEm(html, m.index);
      out.push({ classe: m[1], corpo });
      re.lastIndex = m.index + corpo.length;
    }
  return out;
}

const tomDe = (classe: string): Tom =>
  /\bred\b/.test(classe)
    ? "alerta"
    : /\bteal\b/.test(classe)
      ? "positivo"
      : "neutro";

const semEmoji = (s: string) => s.replace(/^[^\p{L}\p{N}]+/u, "").trim();

export function lerRelatorio(html: string): {
  textos: Texto[];
  pistas: Pista[];
} {
  const textos: Texto[] = [];
  const conta = new Map<Tipo, number>();
  const add = (t: Omit<Texto, "ordem">) => {
    if (!t.corpo_md) return;
    const ordem = (conta.get(t.tipo) ?? 0) + 1;
    conta.set(t.tipo, ordem);
    textos.push({ ...t, ordem });
  };
  const kpi = (titulo: string, corpo: string, valor: string | null = null) =>
    add({
      tipo: "nota_kpi",
      tom: "neutro",
      titulo,
      valor_rotulo: valor,
      corpo_md: corpo,
    });

  const badge = /<div class="badge[^"]*">([\s\S]*?)<\/div>/.exec(html);
  if (badge)
    add({
      tipo: "status",
      tom: "neutro",
      titulo: null,
      valor_rotulo: null,
      corpo_md: paraMd(badge[1]).replace(/^●\s*/, ""),
    });

  for (const k of divsDaClasse(html, /^kpi$/)) {
    const lab = /<div class="lab">([\s\S]*?)<\/div>/.exec(k.corpo);
    const nota = /<div class="note[^"]*">([\s\S]*?)<\/div>/.exec(k.corpo);
    if (lab && nota) kpi(`kpi:${paraMd(lab[1])}`, paraMd(nota[1]));
  }

  const pistas: Pista[] = [];
  for (const card of divsDaClasse(html, /^card\b/)) {
    const h2 = /<h2>([\s\S]*?)<\/h2>/.exec(card.corpo);
    if (!h2) continue;
    const secao = semEmoji(paraMd(h2[1]));
    const sub = /<div class="h-sub"[^>]*>([\s\S]*?)<\/div>/.exec(card.corpo);
    if (sub) kpi(`secao:${secao}`, paraMd(sub[1]));

    if (/^Pontos de atenção/.test(secao))
      for (const it of divsDaClasse(card.corpo, /^item\b/)) {
        const h3 = /<h3>([\s\S]*?)<\/h3>/.exec(it.corpo);
        const p = /<p>([\s\S]*?)<\/p>/.exec(it.corpo)?.[1] ?? "";
        const big =
          /<span class="big">([\s\S]*?)<\/span>\s*(?:<br\s*\/?>)?/.exec(p);
        add({
          tipo: "atencao",
          tom: tomDe(it.classe),
          titulo: h3 ? paraMd(h3[1]) : null,
          valor_rotulo: big ? paraMd(big[1]) : null,
          corpo_md: paraMd(big ? p.replace(big[0], "") : p),
        });
      }

    if (/^Sugestões/.test(secao)) {
      for (const li of card.corpo.matchAll(/<li>([\s\S]*?)<\/li>/g))
        add({
          tipo: "recomendacao",
          tom: "neutro",
          titulo: null,
          valor_rotulo: null,
          corpo_md: paraMd(li[1]),
        });
      const fim = card.corpo.indexOf("</ul>");
      const pos = fim < 0 ? -1 : card.corpo.indexOf("<div", fim);
      if (pos >= 0)
        add({
          tipo: "nota_positiva",
          tom: "positivo",
          titulo: null,
          valor_rotulo: null,
          corpo_md: paraMd(divEm(card.corpo, pos)).replace(/^✅\s*/, ""),
        });
    }

    if (/^Detalhe por subcategoria/.test(secao)) {
      const re =
        /<div style="font-size:14px;font-weight:800[^"]*">([\s\S]*?)<\/div>([\s\S]*?)<div class="fnote"[^>]*>([\s\S]*?)<\/div>/g;
      for (const m of card.corpo.matchAll(re))
        kpi(`sub:${paraMd(m[1]).split(" — ")[0]}`, paraMd(m[3]));
    }

    if (/^Gasto por pessoa/.test(secao))
      for (const p of divsDaClasse(card.corpo, /^person\b/)) {
        const nm = /<div class="nm">([\s\S]*?)<\/div>/.exec(p.corpo);
        const dt = /<div class="dt">([\s\S]*?)<\/div>/.exec(p.corpo);
        if (nm && dt)
          kpi(
            `pessoa:${semEmoji(paraMd(nm[1])).replace(/\s*\(compartilhado\)$/, "")}`,
            paraMd(dt[1]),
          );
      }

    if (/^Parcelas futuras/.test(secao)) {
      const f = /<div class="fnote"[^>]*>([\s\S]*?)<\/div>/.exec(card.corpo);
      if (f) kpi("parcelas", paraMd(f[1]));
    }

    if (/^A investigar/.test(secao))
      for (const tr of card.corpo.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
        const td = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(
          (x) => x[1],
        );
        const desc = td.length === 5 ? /<b>([\s\S]*?)<\/b>/.exec(td[0]) : null;
        const pista = td.length === 5 ? paraMd(td[4]) : "";
        if (desc && pista && pista !== "—")
          pistas.push({
            descricao: paraMd(desc[1]),
            valor: real(td[3]),
            pista,
          });
      }
  }
  return { textos, pistas };
}
