import { Fragment } from "react";
import Link from "next/link";
import { FormAcao } from "@/features/financas/components/FormAcao";
import { brl } from "@/features/financas/components/formato";
import {
  confirmarValores,
  corrigirRealizado,
  salvarExcecao,
  salvarGuardar,
  salvarTetos,
  voltarRealizado,
} from "../actions";
import {
  chaveLinha,
  type Bloco,
  type Linha,
  type MesMontado,
  type MesOrcamento,
  type Situacao,
} from "../orcamento";
import { mesAnterior, mesCurto, mesLongo } from "../parametros";
import { Secao } from "./Pecas";
import { ValorEditavel } from "./ValorEditavel";

// Orçamento do mês: uma tabela Previsto | Realizado | Diferença, preenchida
// pelo banco. O Vitor só confere e ajusta, clicando no próprio número.

const num =
  "py-1.5 pl-2 text-right text-xs whitespace-nowrap tabular-nums sm:text-sm";
// No celular a Diferença sai: Previsto e Realizado cabem sem rolar de lado.
const dif = "hidden sm:table-cell";
const traco = <span className="text-muted-foreground">—</span>;

export function SeletorMes({
  meses,
  mes,
  atual,
}: {
  meses: MesOrcamento[];
  mes: string;
  atual: string;
}) {
  return (
    <nav aria-label="Mês do orçamento" className="-mx-4 overflow-x-auto px-4">
      <ul className="flex gap-1.5">
        {meses.map((m) => (
          <li key={m.mes}>
            <Link
              href={`/admin/financas/previsoes?mes=${m.mes}`}
              aria-current={m.mes === mes ? "page" : undefined}
              className={`block rounded-md border px-2.5 py-1 text-xs whitespace-nowrap ${
                m.mes === mes
                  ? "bg-foreground text-background border-foreground"
                  : "hover:bg-muted"
              }`}
            >
              {mesCurto(m.mes)}
              {m.mes === atual && " · atual"}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// Diferença = realizado − previsto. Ruim é gastar mais ou receber menos.
function Diferenca({
  linha,
  saida,
}: {
  linha: { previsto: number; realizado: number | null };
  saida: boolean;
}) {
  if (linha.realizado == null) return traco;
  const d = Math.round((linha.realizado - linha.previsto) * 100) / 100;
  if (d === 0) return <span className="text-muted-foreground">0</span>;
  const ruim = saida ? d > 0 : d < 0;
  return (
    <span className={ruim ? "text-destructive" : "text-(--ok)"}>
      {d > 0 ? "+" : "−"}
      {brl(Math.abs(d))}
    </span>
  );
}

function Marca({ l }: { l: Linha }) {
  if (
    l.grupo === "entrada" &&
    l.certeza !== "confirmada" &&
    l.realizado == null
  )
    return (
      <span className="text-muted-foreground ml-1 text-xs">(a informar)</span>
    );
  if (
    l.grupo === "parcela" &&
    l.certeza !== "confirmada" &&
    l.realizado == null
  )
    return (
      <span className="text-muted-foreground ml-1 text-xs">(estimativa)</span>
    );
  if (l.editado && l.sugerido != null && l.sugerido !== l.previsto)
    return (
      <span className="text-muted-foreground ml-1 text-xs">
        (ajustado; sugestão {brl(l.sugerido)})
      </span>
    );
  return null;
}

// Status da conciliação ao lado do nome. Entrada fala em receber; o resto, em pagar.
function Selo({ s, entrada }: { s?: Situacao; entrada: boolean }) {
  if (!s) return null;
  const [texto, cor] = {
    ok: [entrada ? "recebido" : "pago", "text-(--ok)"],
    parcial: ["parcial", "text-amber-600"],
    pendente: [entrada ? "a receber" : "a pagar", "text-muted-foreground"],
    atrasado: [entrada ? "não chegou" : "atrasado", "text-destructive"],
  }[s.status];
  return (
    <span className={`ml-1.5 text-xs ${cor}`}>
      · {texto}
      {s.nota && <span className="text-muted-foreground"> ({s.nota})</span>}
    </span>
  );
}

// O Previsto: teto nas variáveis, valor confirmado em entradas e fixas.
// Cartão (total das faturas) e linhas sem categoria não têm o que gravar.
function Previsto({ l, mes }: { l: Linha; mes: string }) {
  if (!l.categoriaId) return brl(l.previsto);
  if (l.grupo === "variavel")
    return (
      <ValorEditavel
        rotulo={`Previsto de ${l.descricao}`}
        valor={l.previsto}
        campo={`teto_${l.categoriaId}`}
        fixos={{ competencia: mes }}
        action={salvarTetos}
        nota={`Teto só de ${mesCurto(mes)}.`}
      />
    );
  const tipo = l.grupo === "entrada" ? "receita" : "despesa";
  return (
    <ValorEditavel
      rotulo={`Previsto de ${l.descricao}`}
      valor={l.previsto}
      campo={`valor_${tipo}_${l.categoriaId}`}
      fixos={{ competencia: mes }}
      action={confirmarValores}
      mesDoEscopo={mesCurto(mes)}
    />
  );
}

const chaveRealizado = (l: Linha, mes: string) => ({
  competencia: mes,
  grupo: l.grupo,
  categoria_id: l.categoriaId ?? "",
});

function Realizado({ l, mes }: { l: Linha; mes: string }) {
  if (l.realizado == null) return traco;
  if (l.grupo === "parcela") return brl(l.realizado);
  return (
    <ValorEditavel
      rotulo={`Realizado de ${l.descricao}`}
      valor={l.realizado}
      campo="valor"
      fixos={chaveRealizado(l, mes)}
      action={corrigirRealizado}
      alerta={`Este valor veio do extrato (${brl(l.realizadoOrigem ?? l.realizado)}). Quer trocar mesmo assim?`}
    />
  );
}

function Corrigido({ l, mes }: { l: Linha; mes: string }) {
  if (l.realizadoOrigem == null) return null;
  return (
    <tr>
      <td colSpan={4} className="pb-1.5 pl-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-amber-600">
            realizado ajustado à mão · valor do extrato:{" "}
            {brl(l.realizadoOrigem)}
          </span>
          <FormAcao action={voltarRealizado} rotulo="Voltar ao original">
            {Object.entries(chaveRealizado(l, mes)).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
          </FormAcao>
        </div>
      </td>
    </tr>
  );
}

function Linhas({
  mes,
  bloco,
  situacoes,
}: {
  mes: string;
  bloco: Bloco;
  situacoes: Record<string, Situacao>;
}) {
  return (
    <tbody>
      <tr className="border-t">
        <th scope="rowgroup" className="pt-3 pb-1 text-left font-semibold">
          {bloco.titulo}
          {/* o detalhe é por mês de consumo: o anterior ao do vencimento */}
          {bloco.id === "parcelas" && bloco.total.realizado != null && (
            <Link
              href={`/admin/financas?mes=${mesAnterior(mes)}`}
              className="ml-2 text-xs font-normal underline underline-offset-4"
            >
              ver compras
            </Link>
          )}
        </th>
        <td className={`${num} pt-3 font-semibold`}>
          {brl(bloco.total.previsto)}
        </td>
        <td className={`${num} pt-3 font-semibold`}>
          {bloco.total.realizado == null ? traco : brl(bloco.total.realizado)}
        </td>
        <td className={`${num} ${dif} pt-3 font-semibold`}>
          <Diferenca linha={bloco.total} saida={bloco.saida} />
        </td>
      </tr>
      {bloco.linhas.map((l) => (
        <Fragment key={`${l.grupo}-${l.categoriaId ?? l.descricao}`}>
          <tr className="text-muted-foreground">
            <td className="py-1.5 pl-3 [overflow-wrap:anywhere]">
              <span className="text-foreground">{l.descricao}</span>
              <Selo
                s={situacoes[chaveLinha(l)]}
                entrada={l.grupo === "entrada"}
              />
              <Marca l={l} />
            </td>
            <td className={num}>
              <Previsto l={l} mes={mes} />
            </td>
            <td className={num}>
              <Realizado l={l} mes={mes} />
            </td>
            <td className={`${num} ${dif}`}>
              <Diferenca linha={l} saida={bloco.saida} />
            </td>
          </tr>
          <Corrigido l={l} mes={mes} />
        </Fragment>
      ))}
    </tbody>
  );
}

// O resultado do mês no topo. Vale o realizado quando o mês está todo
// carregado; antes disso, o previsto.
function AvisoSobra({ sobra }: { sobra: MesMontado["sobra"] }) {
  const v = sobra.realizado ?? sobra.previsto;
  const base = sobra.realizado == null ? "Pelo previsto" : "Pelo realizado";
  return (
    <p
      role="status"
      className={`rounded-md border px-3 py-2 text-sm font-medium ${
        v < 0
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "border-(--ok)/40 bg-(--ok)/10 text-(--ok)"
      }`}
    >
      {v < 0
        ? `⚠️ ${base}, faltam ${brl(-v)} neste mês.`
        : v > 0
          ? `✅ ${base}, sobram ${brl(v)} neste mês.`
          : `✅ ${base}, o mês fecha no zero.`}
    </p>
  );
}

export function TabelaMes({
  mes,
  montado,
  situacoes = {},
}: {
  mes: string;
  montado: MesMontado;
  situacoes?: Record<string, Situacao>;
}) {
  const { blocos, excecoes, guardar, sobra } = montado;
  return (
    <Secao titulo={`Orçamento de ${mesLongo(mes)}`}>
      <AvisoSobra sobra={sobra} />
      {montado.avisos.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {montado.avisos.map((a) => (
            <li key={a} className="border-l-2 border-amber-500 pl-2">
              {a}
            </li>
          ))}
        </ul>
      )}
      <div>
        <table className="w-full text-sm">
          <thead className="text-muted-foreground text-xs">
            <tr>
              <th className="py-1 text-left font-normal">
                <span className="sr-only">Linha</span>
              </th>
              <th className="py-1 pl-2 text-right font-normal">Previsto</th>
              <th className="py-1 pl-2 text-right font-normal">Realizado</th>
              <th className={`${dif} py-1 pl-2 text-right font-normal`}>
                Diferença
              </th>
            </tr>
          </thead>
          {blocos.map((b) =>
            b.linhas.length > 0 ? (
              <Linhas key={b.id} mes={mes} bloco={b} situacoes={situacoes} />
            ) : null,
          )}
          {excecoes.length > 0 && (
            <tbody>
              <tr className="border-t">
                <th
                  scope="rowgroup"
                  colSpan={4}
                  className="pt-3 pb-1 text-left font-semibold"
                >
                  Exceções lançadas
                </th>
              </tr>
              {excecoes.map((l) => (
                <tr key={l.recorrenciaId} className="text-muted-foreground">
                  <td className="py-1.5 pl-3 [overflow-wrap:anywhere]">
                    <span className="text-foreground">{l.descricao}</span>
                    <Selo
                      s={situacoes[chaveLinha(l)]}
                      entrada={l.grupo === "excecao_entrada"}
                    />
                  </td>
                  <td className={num}>
                    <ValorEditavel
                      rotulo={`Previsto de ${l.descricao}`}
                      valor={l.previsto}
                      sinal={l.grupo === "excecao_entrada" ? "+" : "−"}
                      campo="valor"
                      fixos={{ id: l.recorrenciaId ?? "" }}
                      action={salvarExcecao}
                      nota="Vale para todos os meses desta exceção."
                    />
                  </td>
                  <td className={num}>{traco}</td>
                  <td className={`${num} ${dif}`}>{traco}</td>
                </tr>
              ))}
            </tbody>
          )}
          <tbody>
            <tr className="border-t">
              <th scope="row" className="pt-3 pb-1 text-left font-semibold">
                Guardar
              </th>
              <td className={`${num} pt-3`}>
                <ValorEditavel
                  rotulo="Guardar por mês"
                  valor={guardar}
                  campo="valor"
                  action={salvarGuardar}
                  nota="Vale para todos os meses."
                />
              </td>
              <td className={`${num} pt-3`}>
                {sobra.realizado == null ? traco : brl(guardar)}
              </td>
              <td className={`${num} ${dif} pt-3`} />
            </tr>
            <tr className="border-t-2">
              <th
                scope="row"
                className="pt-3 text-left text-base font-semibold"
              >
                Sobra
              </th>
              <td
                className={`${num} pt-3 text-base font-semibold ${sobra.previsto < 0 ? "text-destructive" : ""}`}
              >
                {brl(sobra.previsto)}
              </td>
              <td className={`${num} pt-3 text-base font-semibold`}>
                {sobra.realizado == null ? traco : brl(sobra.realizado)}
              </td>
              <td className={`${num} ${dif} pt-3 text-base font-semibold`}>
                <Diferenca linha={sobra} saida={false} />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground text-xs">
        Clique num valor sublinhado para editar. Sugestão do histórico: entradas
        e fixas que se repetem nos últimos meses de extrato; tetos pela média
        dos 3 últimos meses de extrato. Cartão: a fatura inteira, no mês em que
        vence; antes de ela chegar, parcelas já contratadas mais a média das
        compras. &quot;—&quot; = o mês ainda não tem a carga daquela parte.
        Atrasado = a carga já passou do dia em que a conta costuma cair e ela
        não veio.
      </p>
    </Secao>
  );
}

const recolhido =
  "bg-card rounded-lg border p-4 [&_summary]:cursor-pointer [&_summary]:text-sm [&_summary]:font-medium";

export function Recolhido({
  titulo,
  children,
}: {
  titulo: string;
  children: React.ReactNode;
}) {
  return (
    <details className={recolhido}>
      <summary>{titulo}</summary>
      <div className="mt-3 flex flex-col gap-4">{children}</div>
    </details>
  );
}
