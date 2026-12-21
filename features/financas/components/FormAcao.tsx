"use client";

import { startTransition, useActionState, useRef } from "react";
import type { Resultado } from "../actions";

type Acao = (prev: Resultado | null, fd: FormData) => Promise<Resultado>;

// Form de uma Server Action com o retorno à vista: o erro (403, 400, 409...)
// aparece ao lado do botão em vez de sumir.
//
// Envio por onSubmit, não pela prop `action`: com `action`, o React 19 limpa o
// form ao fim de toda action, e um erro de validação apagava o que foi digitado.
// Aqui o form só volta ao padrão quando a gravação deu certo.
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
  const form = useRef<HTMLFormElement>(null);
  const [res, enviar, pendente] = useActionState<Resultado | null, FormData>(
    async (prev, fd) => {
      const r = await action(prev, fd);
      if (r.ok) form.current?.reset();
      return r;
    },
    null,
  );
  return (
    <form
      ref={form}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => enviar(fd));
      }}
    >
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
