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

// ---------------------------------------------------------------------------
// Orçamento do mês: um form com um campo por linha (`teto_<categoria>` ou
// `valor_<tipo>_<categoria>`). Campo vazio = não mexe. A chave do campo só
// vira dado depois de passar no uuid; nada além de categoria e valor chega ao
// banco.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const preenchidos = (raw: unknown, prefixo: string) =>
  Object.entries((raw ?? {}) as Record<string, unknown>)
    .filter(
      ([k, v]) =>
        k.startsWith(prefixo) && typeof v === "string" && v.trim() !== "",
    )
    .map(([k, v]) => [k.slice(prefixo.length), v] as const);

export const tetos = z.preprocess(
  (raw) => ({
    competencia: (raw as Record<string, unknown>)?.competencia,
    itens: preenchidos(raw, "teto_").map(([categoria_id, teto]) => ({
      categoria_id,
      teto,
    })),
  }),
  z.object({
    competencia: mes.transform((m) => `${m}-01`),
    itens: z
      .array(
        z.object({
          categoria_id: z.string().regex(UUID, "Categoria inválida"),
          teto: z.preprocess(
            lerDinheiro,
            z
              .number("Valor inválido")
              .min(0, "Não pode ser negativo")
              .max(1e9, "Valor alto demais"),
          ),
        }),
      )
      .min(1, "Preencha ao menos um teto")
      .max(200),
  }),
);

export const valores = z.preprocess(
  (raw) => ({
    competencia: (raw as Record<string, unknown>)?.competencia,
    ate: (raw as Record<string, unknown>)?.ate,
    itens: preenchidos(raw, "valor_").map(([chave, valor]) => ({
      tipo: chave.split("_")[0],
      categoria_id: chave.split("_").slice(1).join("_"),
      valor,
    })),
  }),
  z
    .object({
      competencia: mes,
      ate: z.enum(["mes", "diante"], "Escolha até quando vale"),
      itens: z
        .array(
          z.object({
            tipo: z.enum(["receita", "despesa"], "Tipo inválido"),
            categoria_id: z.string().regex(UUID, "Categoria inválida"),
            valor: valorPositivo,
          }),
        )
        .min(1, "Preencha ao menos um valor")
        .max(100),
    })
    .transform((d) => ({
      inicio: `${d.competencia}-01`,
      fim: d.ate === "mes" ? `${d.competencia}-01` : null,
      itens: d.itens,
    })),
);

export const excecao = z.object({
  id: z.string().uuid("Registro inválido"),
  valor: valorPositivo,
});

// Linha do Realizado; categoria vazia = a linha "sem categoria".
export const linhaRealizado = z.object({
  competencia: mes.transform((m) => `${m}-01`),
  grupo: z.enum(["entrada", "fixa", "variavel"], "Linha inválida"),
  categoria_id: z.preprocess(
    (v) => (v === "" ? null : v),
    z.string().regex(UUID, "Categoria inválida").nullable(),
  ),
});

export const realizado = linhaRealizado.extend({
  valor: z.preprocess(
    lerDinheiro,
    z
      .number("Valor inválido")
      .min(0, "Não pode ser negativo")
      .max(1e9, "Valor alto demais"),
  ),
});
