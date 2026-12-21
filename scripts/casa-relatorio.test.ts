import { describe, expect, it } from "vitest";
import {
  arquivoRelatorio,
  chaveCartao,
  lerRelatorio,
  paraMd,
} from "./casa-relatorio.ts";

// Relatório fake no formato do template da skill (dados inventados).
const HTML = `<body><div class="wrap">
  <header><div class="top"><div><h1>Relatório</h1></div>
    <div class="badge ok">● Consumo −10% · cartão novo …0000</div></div></header>
  <div class="kpis">
    <div class="kpi"><div class="bar-top t-green"></div><div class="lab">Juros / encargos</div><div class="val">R$ 0,00</div><div class="note c-green">2º mês sem juros</div></div>
  </div>
  <div class="card">
    <h2>🔎 Detalhe por subcategoria</h2>
    <div class="h-sub">Abertura das maiores.</div>
<div style="font-size:14px;font-weight:800;margin:18px 0 14px">🛒 Mercado — as 3 faturas — R$ 100,00</div>
    <div class="barrow"><div class="lbl">🏪 Super</div><div class="track"><div class="fill" style="width:100%">R$ 100,00</div></div></div>
    <div class="fnote" style="background:#eff6ff">Caiu <b>R$ 5,00</b>.</div>
  </div>
  <div class="card">
    <h2>👨‍👩‍👧‍👦 Gasto por pessoa &amp; Casa</h2>
    <div class="people">
      <div class="person"><div class="av">?</div><div class="nm">🕵️ Sem dono</div><div class="vl">R$ 1,00</div><div class="dt">1 lançamento</div></div>
      <div class="person casa"><div class="av">🏠</div><div class="nm">Casa (compartilhado)</div><div class="vl">R$ 2,00</div><div class="dt">Mercado &amp; contas</div></div>
    </div>
  </div>
  <div class="card">
    <h2>🔎 Pontos de atenção</h2>
    <div class="att">
      <div class="item red"><h3>🏨 Hotel em 6×</h3><p><span class="big">R$ 10,00/mês</span><br>Sem dono ainda.</p></div>
      <div class="item">
        <h3>💳 Crédito</h3>
        <p><span class="big">estorno</span><br>Compra <b>cancelada</b>.</p>
      </div>
      <div class="item teal"><h3>📉 Caiu</h3><p>Sem valor em destaque.</p></div>
    </div>
  </div>
  <div class="card">
    <h2>🕵️ A investigar — worklist</h2>
    <table><tbody>
      <tr><td><b>LOJA X &amp; Y</b></td><td>…0000</td><td>01/11</td><td class="num">R$ 1.234,56</td><td>Ninguém sabe</td></tr>
      <tr><td colspan="5">— parcelados —</td></tr>
      <tr><td><b>LOJA Z</b></td><td>…0000</td><td>02/11</td><td class="num">R$ 9,90</td><td>—</td></tr>
      <tr style="font-weight:800"><td>Total</td><td></td><td></td><td class="num">R$ 1.244,46</td><td></td></tr>
    </tbody></table>
  </div>
  <div class="card recs">
    <h2>🎯 Sugestões práticas</h2>
    <ul><li><b>Pagar no dia.</b> Evita juros.</li><li>Cortar delivery.</li></ul>
    <div style="margin-top:16px;background:#ecfdf5">✅ <b>Menor consumo</b> do ano.</div>
  </div>
  <div class="card">
    <h2>🗓️ Parcelas futuras — planejamento</h2>
    <div class="fchart"><div class="fcol"><div class="fv">R$ 1,00</div></div></div>
    <div class="fnote">Reconciliado com o banco.</div>
  </div>
</div></body>`;

describe("arquivoRelatorio", () => {
  it("reconhece ficha de fatura e consolidado", () => {
    expect(arquivoRelatorio("2026-11-fatura-banco-ana.html")).toEqual({
      competencia: "2026-11-01",
      escopo: "fatura",
      cartao: "bancoana",
    });
    expect(arquivoRelatorio("2026-11-consolidado-familia.html")).toEqual({
      competencia: "2026-11-01",
      escopo: "consolidado",
    });
  });

  it("ignora o resto da pasta", () => {
    for (const nome of [
      "2026-11-consolidado-familia.md",
      "2026-08-essencialidade.html",
      "2026-08-fechamento-caixa.html",
      "2026-11-passo-a-passo-fabi.md",
    ])
      expect(arquivoRelatorio(nome)).toBeNull();
  });

  it("casa o nome do arquivo com o codigo_origem do cartão", () => {
    expect(chaveCartao("OutroBanco/Bia")).toBe("outrobancobia");
    expect(
      arquivoRelatorio("2026-07-fatura-outrobanco-bia.html"),
    ).toMatchObject({
      cartao: "outrobancobia",
    });
  });
});

describe("paraMd", () => {
  it("guarda o negrito, quebra linha e decodifica entidades", () => {
    expect(paraMd("<b>A &amp; B</b><br>  c &lt;d&gt; <span>e</span>")).toBe(
      "**A & B**\nc <d> e",
    );
  });
});

describe("lerRelatorio", () => {
  const { textos, pistas } = lerRelatorio(HTML);
  const de = (tipo: string) => textos.filter((t) => t.tipo === tipo);
  const vaga = (titulo: string) =>
    textos.find((t) => t.titulo === titulo)?.corpo_md;

  it("lê o selo do cabeçalho sem o marcador", () => {
    expect(de("status").map((t) => t.corpo_md)).toEqual([
      "Consumo −10% · cartão novo …0000",
    ]);
  });

  it("lê os pontos de atenção com tom, valor e corpo, também com quebra de linha entre tags", () => {
    expect(de("atencao")).toEqual([
      {
        tipo: "atencao",
        tom: "alerta",
        titulo: "🏨 Hotel em 6×",
        valor_rotulo: "R$ 10,00/mês",
        corpo_md: "Sem dono ainda.",
        ordem: 1,
      },
      {
        tipo: "atencao",
        tom: "neutro",
        titulo: "💳 Crédito",
        valor_rotulo: "estorno",
        corpo_md: "Compra **cancelada**.",
        ordem: 2,
      },
      {
        tipo: "atencao",
        tom: "positivo",
        titulo: "📉 Caiu",
        valor_rotulo: null,
        corpo_md: "Sem valor em destaque.",
        ordem: 3,
      },
    ]);
  });

  it("lê sugestões em ordem e a nota positiva sem o ✅", () => {
    expect(de("recomendacao").map((t) => [t.ordem, t.corpo_md])).toEqual([
      [1, "**Pagar no dia.** Evita juros."],
      [2, "Cortar delivery."],
    ]);
    expect(de("nota_positiva").map((t) => t.corpo_md)).toEqual([
      "**Menor consumo** do ano.",
    ]);
  });

  it("guarda as notas escritas por vaga", () => {
    expect(vaga("kpi:Juros / encargos")).toBe("2º mês sem juros");
    expect(vaga("secao:Detalhe por subcategoria")).toBe(
      "Abertura das maiores.",
    );
    expect(vaga("sub:🛒 Mercado")).toBe("Caiu **R$ 5,00**.");
    expect(vaga("pessoa:Sem dono")).toBe("1 lançamento");
    expect(vaga("pessoa:Casa")).toBe("Mercado & contas");
    expect(vaga("parcelas")).toBe("Reconciliado com o banco.");
  });

  it("numera a ordem por tipo, sem repetir dentro do tipo", () => {
    for (const tipo of ["nota_kpi", "atencao", "recomendacao"]) {
      const ordens = de(tipo).map((t) => t.ordem);
      expect(ordens).toEqual(ordens.map((_, i) => i + 1));
    }
  });

  it("tira da worklist só as linhas com pista, com o valor em número", () => {
    expect(pistas).toEqual([
      { descricao: "LOJA X & Y", valor: 1234.56, pista: "Ninguém sabe" },
    ]);
  });

  it("relatório sem as seções não quebra", () => {
    expect(lerRelatorio("<html><body>nada</body></html>")).toEqual({
      textos: [],
      pistas: [],
    });
  });
});
