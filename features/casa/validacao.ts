import { z } from "zod";
import { lerDinheiro } from "@/features/financas/validacao";

// Entrada dos forms de Previsões. `z.object` descarta chave desconhecida:
// `ativa`, `contrato_id`, `fonte` ou `ator_email` forjados no form nunca
// chegam ao banco (e o grant por coluna da 0006 também os barraria).

const mes = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Mês inválido");

const valorPositivo = z.preprocess(
  lerDinheiro,
  z
    .number("Valor inválido")
    .positive("O valor deve ser maior que zero")
    .max(1e9, "Valor alto demais"),
);

export const previsaoNova = z
  .object({
    tipo: z.enum(["receita", "despesa"], "Tipo inválido"),
    descricao: z.string().trim().min(1, "Informe a descrição").max(120),
    valor: valorPositivo,
    inicio: mes,
    repete: z.enum(["uma", "mensal", "meses"], "Repetição inválida"),
    meses: z.preprocess(
      (v) => (v === "" || v == null ? undefined : v),
      z.coerce
        .number()
        .int()
        .min(2, "De 2 a 60 meses")
        .max(60, "De 2 a 60 meses")
        .optional(),
    ),
    // checkbox: ausente = não confirmada
    confirmada: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
  })
  .refine((d) => d.repete !== "meses" || d.meses != null, {
    message: "Informe por quantos meses",
  })
  .transform((d) => ({
    tipo: d.tipo,
    descricao: d.descricao,
    valor: d.valor,
    inicio: `${d.inicio}-01`,
    fim: fimDe(d.inicio, d.repete, d.meses),
    certeza: d.confirmada ? ("confirmada" as const) : ("provavel" as const),
  }));

// "uma vez" termina no próprio mês; "por N meses" no N-ésimo; "todo mês" não termina.
export function fimDe(
  inicio: string,
  repete: "uma" | "mensal" | "meses",
  meses?: number,
): string | null {
  if (repete === "mensal") return null;
  const n = repete === "uma" ? 1 : (meses ?? 1);
  const k =
    Number(inicio.slice(0, 4)) * 12 + Number(inicio.slice(5, 7)) - 1 + n - 1;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}-01`;
}

export const remocao = z.object({ id: z.string().uuid("Registro inválido") });

export const guardar = z.object({
  valor: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? 0 : lerDinheiro(v)),
    z.number("Valor inválido").min(0, "Não pode ser negativo").max(1e9),
  ),
});

// Saldo pode ser negativo (cheque especial).
export const saldo = z.object({
  conta_id: z.string().uuid("Conta inválida"),
  saldo: z.preprocess(
    lerDinheiro,
    z.number("Saldo inválido").finite().min(-1e9).max(1e9),
  ),
});
