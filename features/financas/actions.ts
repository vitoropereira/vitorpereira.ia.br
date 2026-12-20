"use server";

import { revalidatePath } from "next/cache";
import type { ZodType } from "zod";
import { requireAdminApi } from "@/lib/admin/requireAdmin";
import { getFinancasDb, type Query } from "./db";
import {
  atualizarNota,
  atualizarParcela,
  buscarNota,
  buscarPagamento,
  buscarParcela,
  inserirNota,
  inserirPagamento,
  marcarCancelada,
  marcarImpostoPago,
  marcarPagamentoCancelado,
  registrarEvento,
  type NovoEvento,
} from "./queries";
import * as v from "./validacao";

export type Resultado =
  | { ok: true }
  | { ok: false; status: number; erro: string };

const falha = (status: number, erro: string): Resultado => ({
  ok: false,
  status,
  erro,
});

type Antes = unknown;
type Aplicado = {
  entidade: NovoEvento["entidade"];
  entidade_id: string;
  acao: NovoEvento["acao"];
  antes: Antes;
  depois: unknown;
};

// Toda escrita passa por aqui, nesta ordem: sessão e seção, validação, banco.
// A autorização vem antes de tudo (inclusive de abrir conexão): quem não pode
// não gera query nenhuma. O ator do evento é o e-mail da sessão; `ator_email`
// vindo do form nunca é lido (o schema o descarta).
async function executar<S>(
  fd: FormData,
  schema: ZodType<S>,
  aplicar: (q: Query, dados: S) => Promise<Aplicado | null>,
): Promise<Resultado> {
  const admin = await requireAdminApi("financas");
  if (admin instanceof Response) {
    return falha(
      admin.status,
      admin.status === 401 ? "Sessão expirada." : "Sem acesso a esta seção.",
    );
  }

  const dados = schema.safeParse(Object.fromEntries(fd));
  if (!dados.success) {
    return falha(400, dados.error.issues[0]?.message ?? "Dados inválidos.");
  }

  try {
    const db = getFinancasDb();
    const aplicado = await db.transaction(async (q) => {
      const r = await aplicar(q, dados.data);
      if (r) await registrarEvento(q, { ...r, ator_email: admin.email });
      return r;
    });
    if (!aplicado) return falha(404, "Registro não encontrado.");
  } catch (e) {
    // 23505 = unique_violation (NF repetida na mesma data de emissão).
    if ((e as { code?: string }).code === "23505") {
      return falha(409, "Já existe uma NF com esse número e data.");
    }
    // 23503 = foreign_key_violation (NF do pagamento não existe).
    if ((e as { code?: string }).code === "23503") {
      return falha(400, "NF não encontrada.");
    }
    return falha(500, "Não foi possível gravar agora.");
  }

  revalidatePath("/admin/financas/acordo-4trip");
  return { ok: true };
}

export async function criarNota(
  _prev: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.notaNova, async (q, d) => {
    const nota = await inserirNota(q, d);
    return {
      entidade: "nota",
      entidade_id: nota.id,
      acao: "criar",
      antes: null,
      depois: nota,
    };
  });
}

export async function editarNota(
  _prev: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.notaEdicao, async (q, { id, ...d }) => {
    const antes = await buscarNota(q, id);
    if (!antes) return null;
    const depois = await atualizarNota(q, id, d);
    if (!depois) return null;
    return { entidade: "nota", entidade_id: id, acao: "editar", antes, depois };
  });
}

export async function pagarImpostoNota(
  _prev: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.pagarImposto, async (q, d) => {
    const antes = await buscarNota(q, d.id);
    if (!antes) return null;
    const depois = await marcarImpostoPago(q, d.id, d.pago_em, d.valor_pago);
    if (!depois) return null;
    return {
      entidade: "nota",
      entidade_id: d.id,
      acao: "pagar_imposto",
      antes,
      depois,
    };
  });
}

export async function cancelarNota(
  _prev: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.cancelarNota, async (q, d) => {
    const antes = await buscarNota(q, d.id);
    if (!antes) return null;
    // Já cancelada: o update não casa e vira 404, sem evento duplicado.
    const depois = await marcarCancelada(q, d.id);
    if (!depois) return null;
    return {
      entidade: "nota",
      entidade_id: d.id,
      acao: "cancelar",
      antes,
      depois,
    };
  });
}

export async function editarParcela(
  _prev: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.parcelaEdicao, async (q, { id, ...d }) => {
    const antes = await buscarParcela(q, id);
    if (!antes) return null;
    // Pagamento não se edita na parcela: entra como lançamento e a cascata
    // decide o que ele quita.
    const depois = await atualizarParcela(q, id, d);
    if (!depois) return null;
    return {
      entidade: "parcela",
      entidade_id: id,
      acao: "editar",
      antes,
      depois,
    };
  });
}

export async function lancarPagamento(
  _prev: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.pagamentoNovo, async (q, d) => {
    // Imposto de NF cancelada não abate o acordo.
    if (d.nota_id) {
      const nota = await buscarNota(q, d.nota_id);
      if (!nota || nota.cancelada_em) return null;
    }
    const pagamento = await inserirPagamento(q, d);
    return {
      entidade: "pagamento",
      entidade_id: pagamento.id,
      acao: "lancar_pagamento",
      antes: null,
      depois: pagamento,
    };
  });
}

// Lançamento errado se cancela (fica na trilha), nunca se apaga.
export async function cancelarPagamento(
  _prev: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.cancelarPagamento, async (q, d) => {
    const antes = await buscarPagamento(q, d.id);
    if (!antes) return null;
    const depois = await marcarPagamentoCancelado(q, d.id);
    if (!depois) return null;
    return {
      entidade: "pagamento",
      entidade_id: d.id,
      acao: "cancelar",
      antes,
      depois,
    };
  });
}
