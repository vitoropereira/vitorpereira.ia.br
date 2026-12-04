import { z } from "zod";

// Entrada dos forms. `z.object` descarta chave desconhecida, o que importa:
// `ator_email` (ou qualquer campo forjado no form) nunca chega ao banco. Quem
// grava o autor é a action, com o e-mail da sessão.

const data = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Data inválida");

// Aceita "1.234,56" e "1234.56".
const dinheiro = z.preprocess((v) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (t === "") return NaN;
  return t.includes(",")
    ? Number(t.replace(/\./g, "").replace(",", "."))
    : Number(t);
}, z.number("Valor inválido").positive("O valor deve ser maior que zero").finite());

const textoOpcional = z
  .string()
  .trim()
  .max(500)
  .transform((s) => (s === "" ? null : s))
  .nullish()
  .transform((s) => s ?? null);

const id = z.string().uuid("Registro inválido");

export const notaNova = z.object({
  numero: z.string().trim().min(1, "Informe o número da NF").max(40),
  data_emissao: data,
  valor: dinheiro,
  // Campo em branco vale "não informado" (7%), não zero.
  aliquota: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce
      .number("Alíquota inválida")
      .min(0, "Alíquota entre 0 e 1")
      .max(1, "Alíquota entre 0 e 1")
      .default(0.07),
  ),
  observacao: textoOpcional,
});

export const notaEdicao = notaNova.extend({ id });

export const pagarImposto = z.object({ id, pago_em: data });

export const cancelarNota = z.object({ id });

export const parcelaPagamento = z.object({ id, paga_em: data });

export const parcelaEdicao = z.object({
  id,
  valor: dinheiro,
  vencimento: data,
  observacao: textoOpcional,
});

export type NotaNova = z.infer<typeof notaNova>;
export type ParcelaEdicao = z.infer<typeof parcelaEdicao>;
