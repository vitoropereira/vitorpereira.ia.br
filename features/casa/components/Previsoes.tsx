import { FormAcao } from "@/features/financas/components/FormAcao";
import { campo } from "@/features/financas/components/estilos";
import { brl, dataBR } from "@/features/financas/components/formato";
import {
  lancarPrevisao,
  removerPrevisao,
  salvarGuardar,
  salvarSaldo,
} from "../actions";
import { mesCurto } from "../parametros";
import type { DadosPrevisoes, Previsao } from "../previsoes";

const rotulo = "text-muted-foreground flex flex-col gap-1 text-xs";

export function quando(p: Previsao): string {
  if (p.fim === p.inicio) return mesCurto(p.inicio);
  if (p.fim == null) return `todo mês desde ${mesCurto(p.inicio)}`;
  return `de ${mesCurto(p.inicio)} a ${mesCurto(p.fim)}`;
}

export function GuardarESaldo({ dados }: { dados: DadosPrevisoes }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs">
        O que você quer guardar sai da sobra de cada mês. O saldo em conta é o
        ponto de partida do caixa.
      </p>
      <FormAcao action={salvarGuardar} rotulo="Salvar">
        <label className={rotulo}>
          Guardar por mês (R$)
          <input
            name="valor"
            inputMode="decimal"
            defaultValue={
              dados.guardar ? String(dados.guardar).replace(".", ",") : ""
            }
            placeholder="0"
            className={campo}
          />
        </label>
      </FormAcao>
      {dados.contas.length > 0 && (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {dados.contas.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{c.apelido}</span>
              <span>
                {c.saldo == null
                  ? "sem saldo registrado"
                  : `${brl(c.saldo)} em ${dataBR(c.data)}${c.fonte === "manual" ? " (informado)" : " (extrato)"}`}
              </span>
              <FormAcao action={salvarSaldo} rotulo="Atualizar">
                <input type="hidden" name="conta_id" value={c.id} />
                <input
                  name="saldo"
                  inputMode="decimal"
                  placeholder="saldo de hoje"
                  aria-label={`Saldo de hoje em ${c.apelido}`}
                  className={`${campo} w-36`}
                />
              </FormAcao>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function LancarPrevisao({ horizonte }: { horizonte: string[] }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs">
        Só para o que foge do comum (IPVA, viagem, um avulso). Entradas, fixas,
        parcelas e variáveis já entram sozinhas.
      </p>
      <FormAcao
        action={lancarPrevisao}
        rotulo="Adicionar exceção"
        className="group flex flex-wrap items-end gap-3"
      >
        <label className={rotulo}>
          Tipo
          <select name="tipo" defaultValue="despesa" className={campo}>
            <option value="despesa">Despesa</option>
            <option value="receita">Receita</option>
          </select>
        </label>
        <label className={`${rotulo} min-w-48 flex-1`}>
          Descrição
          <input
            name="descricao"
            required
            maxLength={120}
            placeholder="Ex.: Seguro do carro"
            className={campo}
          />
        </label>
        <label className={rotulo}>
          Valor (R$)
          <input
            name="valor"
            required
            inputMode="decimal"
            className={`${campo} w-32`}
          />
        </label>
        <label className={rotulo}>
          A partir de
          <select name="inicio" defaultValue={horizonte[0]} className={campo}>
            {horizonte.map((m) => (
              <option key={m} value={m}>
                {mesCurto(m)}
              </option>
            ))}
          </select>
        </label>
        <label className={rotulo}>
          Repete
          <select name="repete" defaultValue="uma" className={campo}>
            <option value="uma">Só uma vez</option>
            <option value="mensal">Todo mês</option>
            <option value="meses">Por N meses</option>
          </select>
        </label>
        {/* Só aparece com "Por N meses"; sem JS, via :has no próprio form. */}
        <label
          className={`${rotulo} hidden group-has-[option[value=meses]:checked]:flex`}
        >
          Nº de meses
          <input
            name="meses"
            type="number"
            min={2}
            max={60}
            className={`${campo} w-20`}
          />
        </label>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" name="confirmada" defaultChecked />
          Confirmada
        </label>
      </FormAcao>
    </div>
  );
}

export function PrevisoesLancadas({ previsoes }: { previsoes: Previsao[] }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">Lançados à mão</h3>
      {previsoes.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nada lançado à mão.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-muted-foreground text-left text-xs">
            <tr>
              <th className="py-2 pr-3 font-normal">Descrição</th>
              <th className="hidden py-2 pr-3 font-normal sm:table-cell">
                Quando
              </th>
              <th className="py-2 pr-3 text-right font-normal">Valor</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {previsoes.map((p) => (
              <tr key={p.id} className="border-t">
                <td className="py-2 pr-3 [overflow-wrap:anywhere]">
                  {p.descricao}
                  {p.certeza !== "confirmada" && (
                    <span className="text-muted-foreground ml-1 text-xs">
                      (a confirmar)
                    </span>
                  )}
                  <span className="text-muted-foreground block text-xs sm:hidden">
                    {quando(p)}
                  </span>
                </td>
                <td className="hidden py-2 pr-3 sm:table-cell">{quando(p)}</td>
                <td
                  className={`py-2 pr-3 text-right whitespace-nowrap tabular-nums ${p.tipo === "receita" ? "text-(--ok)" : ""}`}
                >
                  {p.tipo === "receita" ? "+" : "−"}
                  {brl(p.valor)}
                </td>
                <td className="py-2 text-right">
                  <FormAcao
                    action={removerPrevisao}
                    rotulo="Remover"
                    className="flex justify-end gap-2"
                  >
                    <input type="hidden" name="id" value={p.id} />
                  </FormAcao>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
