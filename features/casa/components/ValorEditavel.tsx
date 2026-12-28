"use client";

import { useState } from "react";
import { FormAcao } from "@/features/financas/components/FormAcao";
import { campo as estiloCampo } from "@/features/financas/components/estilos";
import { brl } from "@/features/financas/components/formato";
import type { Resultado } from "../actions";

// Número da tabela que vira campo no clique: Enter salva, Esc cancela.
export function ValorEditavel({
  rotulo,
  valor,
  sinal = "",
  campo,
  fixos = {},
  action,
  mesDoEscopo,
  nota,
  alerta,
}: {
  rotulo: string;
  valor: number;
  sinal?: string;
  campo: string;
  fixos?: Record<string, string>;
  action: (prev: Resultado | null, fd: FormData) => Promise<Resultado>;
  mesDoEscopo?: string; // pergunta "só este mês" ou "em diante"
  nota?: string;
  alerta?: string;
}) {
  // null = nunca abriu; ao fechar, o foco volta para o número
  const [aberto, setAberto] = useState<boolean | null>(null);
  if (!aberto)
    return (
      <button
        type="button"
        autoFocus={aberto === false}
        aria-label={`${rotulo}: ${sinal}${brl(valor)}. Editar`}
        onClick={() => setAberto(true)}
        className="hover:text-foreground cursor-pointer underline decoration-dotted underline-offset-4"
      >
        {sinal}
        {brl(valor)}
      </button>
    );
  return (
    <div
      // no celular a coluna é estreita demais: a edição vira um painel no topo
      className="text-foreground max-sm:bg-card flex justify-end whitespace-normal max-sm:fixed max-sm:inset-x-4 max-sm:top-4 max-sm:z-50 max-sm:rounded-lg max-sm:border max-sm:p-4 max-sm:shadow-lg"
      onKeyDown={(e) => {
        if (e.key === "Escape") setAberto(false);
      }}
    >
      <FormAcao
        action={async (prev, fd) => {
          const r = await action(prev, fd);
          if (r.ok) setAberto(false);
          return r;
        }}
        rotulo={alerta ? "Trocar mesmo assim" : "Salvar"}
        className="flex w-full flex-col items-stretch gap-1.5 text-left sm:w-44"
      >
        {Object.entries(fixos).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <p className="text-sm font-medium sm:hidden">{rotulo}</p>
        {alerta && (
          <p role="alert" className="text-xs text-amber-600">
            {alerta}
          </p>
        )}
        <input
          name={campo}
          inputMode="decimal"
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          defaultValue={valor.toFixed(2).replace(".", ",")}
          aria-label={rotulo}
          className={`${estiloCampo} w-full text-right`}
        />
        {mesDoEscopo && (
          <select
            name="ate"
            defaultValue="mes"
            aria-label="Vale até quando"
            className={`${estiloCampo} w-full`}
          >
            <option value="mes">Só em {mesDoEscopo}</option>
            <option value="diante">De {mesDoEscopo} em diante</option>
          </select>
        )}
        {nota && <p className="text-muted-foreground text-xs">{nota}</p>}
        <button
          type="button"
          onClick={() => setAberto(false)}
          className="text-muted-foreground order-last text-xs underline underline-offset-2"
        >
          Cancelar
        </button>
      </FormAcao>
    </div>
  );
}
