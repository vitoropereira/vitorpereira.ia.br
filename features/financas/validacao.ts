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

// Aceita "1.234,56", "1234.56" e "1.234". O form é BRL: ponto sozinho em grupos
// de 3 dígitos é milhar (1234), não decimal (1,234).
export const lerDinheiro = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (t === "") return NaN;
  if (t.includes(",")) return Number(t.replace(/\./g, "").replace(",", "."));
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ""));
  return Number(t);
};

const numeroPositivo = z
  .number("Valor inválido")
  .positive("O valor deve ser maior que zero")
  .finite();

const dinheiro = z.preprocess(lerDinheiro, numeroPositivo);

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
  // Aceita "0,07" (teclado pt-BR) além de "0.07".
  aliquota: z.preprocess(
    (v) =>
      typeof v === "string"
        ? v.trim() === ""
          ? undefined
          : v.trim().replace(",", ".")
        : v,
    z.coerce
      .number("Alíquota inválida")
      .min(0, "Alíquota entre 0 e 1")
      .max(1, "Alíquota entre 0 e 1")
      .default(0.07),
  ),
  observacao: textoOpcional,
});

export const notaEdicao = notaNova.extend({ id });

export const pagarImposto = z.object({
  id,
  pago_em: data,
  valor_pago: dinheiro,
});

export const cancelarNota = z.object({ id });

export const parcelaEdicao = z.object({
  id,
  valor: dinheiro,
  vencimento: data,
  observacao: textoOpcional,
});

// Imposto de NF exige a NF; as outras origens nunca levam NF (o select do form
// pode vir preenchido mesmo trocando a origem, então zera aqui).
export const pagamentoNovo = z
  .object({
    pago_em: data,
    valor: dinheiro,
    origem: z.enum(["dinheiro", "imposto_nf", "acordo"], "Origem inválida"),
    nota_id: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : v),
      id.nullish(),
    ),
    observacao: textoOpcional,
  })
  .refine((p) => p.origem !== "imposto_nf" || !!p.nota_id, {
    message: "Escolha a NF do imposto",
  })
  .transform((p) => ({
    ...p,
    nota_id: p.origem === "imposto_nf" ? (p.nota_id ?? null) : null,
  }));

export const cancelarPagamento = z.object({ id });

export type NotaNova = z.infer<typeof notaNova>;
export type ParcelaEdicao = z.infer<typeof parcelaEdicao>;
