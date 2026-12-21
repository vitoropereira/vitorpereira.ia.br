import { brl } from "@/features/financas/components/formato";
import { mesCurto } from "../parametros";
import { calcularAlertas, tomDoLivre, type Projecao } from "../projecao";
import { Secao } from "./Pecas";

// Design #118, Previsões: uma barra empilhada por mês (contas, parcelas,
// guardar, livre) e o costume como linha tracejada no ponto em que o livre
// teria de chegar para cobri-lo.

const PARTES = [
  ["contas", "Contas previstas", "bg-slate-600 dark:bg-slate-400"],
  ["parcelas", "Parcelas de cartão", "bg-orange-500"],
  ["guardar", "Guardar", "bg-sky-600"],
  ["livre", "Livre para gastar", "bg-emerald-600"],
] as const;

const COR_LIVRE = {
  cobre: "text-(--ok)",
  curto: "text-orange-600 dark:text-orange-400",
  negativo: "text-destructive",
};

const COR_ALERTA = {
  grave: "border-destructive",
  atencao: "border-orange-500",
  info: "border-sky-600",
};

export function QuantoPossoGastar({ projecao }: { projecao: Projecao }) {
  const { meses, costume } = projecao;
  if (meses.length === 0) return null;
  const semReceita = meses.every((m) => m.receita === 0);
  const fixo = (m: (typeof meses)[number]) => m.contas + m.parcelas + m.guardar;
  const escala = Math.max(
    1,
    ...meses.map((m) =>
      Math.max(
        m.receita,
        fixo(m) + Math.max(m.livre, 0),
        fixo(m) + (costume ?? 0),
      ),
    ),
  );
  const largura = (v: number) => `${(Math.max(v, 0) / escala) * 100}%`;

  return (
    <Secao
      titulo="Quanto posso gastar"
      sub="Receita prevista − contas previstas − parcelas já contratadas − o que você quer guardar. O que sobra é o limite do mês para cartão e débito. A linha tracejada é o seu gasto variável de costume."
    >
      {semReceita && (
        <p className="text-sm">
          Nenhuma receita prevista ainda. Lance o salário e as outras entradas
          abaixo para ver quanto sobra em cada mês.
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {meses.map((m) => {
          const tom = tomDoLivre(m.livre, costume);
          return (
            <li
              key={m.mes}
              className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[3.5rem_1fr_auto]"
            >
              <span className="text-sm font-semibold">{mesCurto(m.mes)}</span>
              <div
                className="relative order-last col-span-2 h-6 sm:order-none sm:col-span-1"
                aria-hidden
              >
                <div className="flex h-full overflow-hidden rounded-sm">
                  {PARTES.map(([k, , cor]) => (
                    <div
                      key={k}
                      className={cor}
                      style={{ width: largura(m[k]) }}
                    />
                  ))}
                </div>
                {costume != null && (
                  <div
                    className="border-foreground absolute -top-1 -bottom-1 border-l-2 border-dashed"
                    style={{ left: largura(fixo(m) + costume) }}
                  />
                )}
              </div>
              <span className="text-right text-xs leading-tight">
                <span
                  className={`block text-sm font-semibold tabular-nums ${COR_LIVRE[tom]}`}
                >
                  {brl(m.livre)}
                </span>
                <span className="text-muted-foreground">
                  receita {brl(m.receita)}
                </span>
              </span>
              {/* Leitor de tela: a barra é decorativa; o detalhe vai em texto. */}
              <span className="sr-only">
                {`${mesCurto(m.mes)}: contas ${brl(m.contas)}, parcelas ${brl(m.parcelas)}, guardar ${brl(m.guardar)}, livre ${brl(m.livre)}.`}
              </span>
            </li>
          );
        })}
      </ul>
      <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {PARTES.map(([k, rotulo, cor]) => (
          <li key={k} className="flex items-center gap-1.5">
            <span className={`inline-block size-2.5 rounded-sm ${cor}`} />
            {rotulo}
          </li>
        ))}
        {costume != null && (
          <li className="flex items-center gap-1.5">
            <span className="border-foreground inline-block h-3 border-l-2 border-dashed" />
            Gasto de costume ({brl(costume)}, média dos {projecao.costumeMeses}{" "}
            últimos meses)
          </li>
        )}
      </ul>
    </Secao>
  );
}

export function Alertas({ projecao }: { projecao: Projecao }) {
  const alertas = calcularAlertas(projecao);
  return (
    <Secao titulo="Alertas" sub="Recalculados a cada previsão lançada.">
      {alertas.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nenhum alerta para os próximos meses.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {alertas.map((a) => (
            <li key={a.tipo} className={`border-l-2 pl-3 ${COR_ALERTA[a.tom]}`}>
              <p className="text-sm font-semibold">{a.titulo}</p>
              <p className="text-muted-foreground text-xs">{a.texto}</p>
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}
