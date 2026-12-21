import Link from "next/link";
import { FormAcao } from "@/features/financas/components/FormAcao";
import { campo } from "@/features/financas/components/estilos";
import { brl } from "@/features/financas/components/formato";
import { confirmarValores, salvarTetos } from "../actions";
import {
  chaveLinha,
  type Bloco,
  type Linha,
  type MesMontado,
  type MesOrcamento,
  type Situacao,
} from "../orcamento";
import { mesCurto, mesLongo } from "../parametros";
import { Secao } from "./Pecas";

// Orçamento do mês: uma tabela Previsto | Realizado | Diferença, preenchida
// pelo banco. O Vitor só confere e ajusta (forms recolhidos abaixo).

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
      <a
        href={`#ajustar-${l.grupo}-${l.categoriaId}`}
        className="ml-1 text-xs underline underline-offset-2"
      >
        informar valor
      </a>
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

function Linhas({
  bloco,
  situacoes,
}: {
  bloco: Bloco;
  situacoes: Record<string, Situacao>;
}) {
  return (
    <tbody>
      <tr className="border-t">
        <th scope="rowgroup" className="pt-3 pb-1 text-left font-semibold">
          {bloco.titulo}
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
      {/* parcelas é uma linha só: o total do bloco já é ela */}
      {(bloco.id === "parcelas" ? [] : bloco.linhas).map((l) => (
        <tr
          key={`${l.grupo}-${l.categoriaId ?? l.descricao}`}
          className="text-muted-foreground"
        >
          <td className="py-1.5 pl-3 [overflow-wrap:anywhere]">
            <span className="text-foreground">{l.descricao}</span>
            <Selo
              s={situacoes[chaveLinha(l)]}
              entrada={l.grupo === "entrada"}
            />
            <Marca l={l} />
          </td>
          <td className={num}>{brl(l.previsto)}</td>
          <td className={num}>
            {l.realizado == null ? traco : brl(l.realizado)}
          </td>
          <td className={`${num} ${dif}`}>
            <Diferenca linha={l} saida={bloco.saida} />
          </td>
        </tr>
      ))}
    </tbody>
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
              <Linhas key={b.id} bloco={b} situacoes={situacoes} />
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
                    {l.grupo === "excecao_entrada" ? "+" : "−"}
                    {brl(l.previsto)}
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
              <td className={`${num} pt-3`}>{brl(guardar)}</td>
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
        Sugestão do histórico: entradas e fixas que se repetem nos últimos meses
        de extrato; tetos pela média dos 3 últimos meses de fatura.
        &quot;—&quot; = o mês ainda não tem a carga daquela parte. Atrasado = a
        carga já passou do dia em que a conta costuma cair e ela não veio.
      </p>
    </Secao>
  );
}

const rotulo = "text-muted-foreground flex flex-col gap-1 text-xs";
const recolhido =
  "bg-card rounded-lg border p-4 [&_summary]:cursor-pointer [&_summary]:text-sm [&_summary]:font-medium";

export function AjustarEntradasFixas({
  mes,
  linhas,
}: {
  mes: string;
  linhas: Linha[];
}) {
  // entradas primeiro, depois fixas (a leitura vem por valor)
  const editaveis = ["entrada", "fixa"].flatMap((g) =>
    linhas.filter((l) => l.grupo === g && l.categoriaId),
  );
  if (editaveis.length === 0) return null;
  // Entrada "a informar" (a FAB até o contracheque): o ajuste já abre.
  const aInformar = editaveis.some(
    (l) =>
      l.grupo === "entrada" &&
      l.certeza !== "confirmada" &&
      l.realizado == null,
  );
  return (
    <details className={recolhido} open={aInformar}>
      <summary>Ajustar entradas e fixas de {mesCurto(mes)}</summary>
      <FormAcao
        action={confirmarValores}
        rotulo="Salvar valores"
        className="mt-3 flex flex-col items-start gap-3"
      >
        <input type="hidden" name="competencia" value={mes} />
        <p className="text-muted-foreground text-xs">
          Preencha só o que mudou (ex.: o líquido do contracheque). Campo vazio
          fica como está.
        </p>
        <div className="grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {editaveis.map((l) => (
            <label key={`${l.grupo}-${l.categoriaId}`} className={rotulo}>
              {l.descricao}
              <input
                id={`ajustar-${l.grupo}-${l.categoriaId}`}
                name={`valor_${l.grupo === "entrada" ? "receita" : "despesa"}_${l.categoriaId}`}
                inputMode="decimal"
                placeholder={brl(l.previsto)}
                className={campo}
              />
            </label>
          ))}
        </div>
        <label className={rotulo}>
          Vale
          <select name="ate" defaultValue="mes" className={campo}>
            <option value="mes">Só em {mesCurto(mes)}</option>
            <option value="diante">De {mesCurto(mes)} em diante</option>
          </select>
        </label>
      </FormAcao>
    </details>
  );
}

export function AjustarTetos({
  mes,
  linhas,
}: {
  mes: string;
  linhas: Linha[];
}) {
  const variaveis = linhas.filter(
    (l) => l.grupo === "variavel" && l.categoriaId,
  );
  if (variaveis.length === 0) return null;
  return (
    <details className={recolhido}>
      <summary>Ajustar tetos das variáveis de {mesCurto(mes)}</summary>
      <FormAcao
        action={salvarTetos}
        rotulo="Salvar tetos"
        className="mt-3 flex flex-col items-start gap-3"
      >
        <input type="hidden" name="competencia" value={mes} />
        <p className="text-muted-foreground text-xs">
          O teto sugerido é a média dos 3 últimos meses. Preencha só o que
          quiser trocar.
        </p>
        <div className="grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {variaveis.map((l) => (
            <label key={l.categoriaId} className={rotulo}>
              {l.descricao}
              <input
                name={`teto_${l.categoriaId}`}
                inputMode="decimal"
                placeholder={brl(l.previsto)}
                className={campo}
              />
            </label>
          ))}
        </div>
      </FormAcao>
    </details>
  );
}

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
