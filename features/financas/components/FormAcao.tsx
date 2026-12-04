"use client";

import { useActionState } from "react";
import type { Resultado } from "../actions";

type Acao = (prev: Resultado | null, fd: FormData) => Promise<Resultado>;

// Form de uma Server Action com o retorno à vista: o erro (403, 400, 409...)
// aparece ao lado do botão em vez de sumir.
export function FormAcao({
  action,
  children,
  rotulo,
  className = "flex flex-wrap items-end gap-2",
}: {
  action: Acao;
  children?: React.ReactNode;
  rotulo: string;
  className?: string;
}) {
  const [res, enviar, pendente] = useActionState(action, null);
  return (
    <form action={enviar} className={className}>
      {children}
      <button
        type="submit"
        disabled={pendente}
        className="border-input hover:bg-muted rounded-md border px-3 py-1 text-xs font-medium disabled:opacity-50"
      >
        {pendente ? "Gravando…" : rotulo}
      </button>
      {res && !res.ok && (
        <span role="alert" className="text-destructive text-xs">
          {res.erro}
        </span>
      )}
    </form>
  );
}
