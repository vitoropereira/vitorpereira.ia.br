"use server";

import { revalidatePath } from "next/cache";
import type { ZodType } from "zod";
import { requireAdminApi } from "@/lib/admin/requireAdmin";
import { getCasaDb, type Query } from "./db";
import {
  buscarPrevisao,
  desativarPrevisao,
  gravarGuardar,
  gravarSaldo,
  inserirPrevisao,
  registrarEvento,
  type NovoEvento,
} from "./previsoes";
import * as v from "./validacao";

export type Resultado =
  | { ok: true }
  | { ok: false; status: number; erro: string };

const falha = (status: number, erro: string): Resultado => ({
  ok: false,
  status,
  erro,
});

type Aplicado = Omit<NovoEvento, "ator_email">;

// Mesma ordem do acordo (features/financas/actions.ts): sessão e seção `casa`
// (dono), validação, banco. Quem não pode não abre conexão. O ator da trilha é
// o e-mail da sessão, nunca um campo do form.
async function executar<S>(
  fd: FormData,
  schema: ZodType<S>,
  aplicar: (q: Query, dados: S) => Promise<Aplicado | null>,
): Promise<Resultado> {
  const admin = await requireAdminApi("casa");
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
    const aplicado = await getCasaDb().transaction(async (q) => {
      const r = await aplicar(q, dados.data);
      if (r) await registrarEvento(q, { ...r, ator_email: admin.email });
      return r;
    });
    if (!aplicado) return falha(404, "Registro não encontrado.");
  } catch (e) {
    // 42501: a RLS barrou (ex.: saldo de extrato já gravado hoje nessa conta).
    if ((e as { code?: string }).code === "42501") {
      return falha(403, "O banco recusou a gravação.");
    }
    // Sem a mensagem do pg na tela: ela pode citar dado.
    return falha(500, "Não foi possível gravar agora.");
  }

  revalidatePath("/admin/financas/previsoes");
  return { ok: true };
}

export async function lancarPrevisao(
  _p: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.previsaoNova, async (q, d) => {
    const nova = await inserirPrevisao(q, d);
    return {
      tabela: "recorrencia",
      registro_id: nova.id,
      acao: "criar",
      antes: null,
      depois: nova,
    };
  });
}

export async function removerPrevisao(
  _p: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.remocao, async (q, { id }) => {
    const antes = await buscarPrevisao(q, id);
    if (!antes || !(await desativarPrevisao(q, id))) return null;
    return {
      tabela: "recorrencia",
      registro_id: id,
      acao: "remover",
      antes,
      depois: null,
    };
  });
}

export async function salvarGuardar(
  _p: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.guardar, async (q, { valor }) => {
    const r = await gravarGuardar(q, valor);
    if (!r) return null;
    return {
      tabela: "parametro",
      registro_id: null,
      chave: "guardar_por_mes",
      acao: "editar",
      antes: r.antes,
      depois: r.depois,
    };
  });
}

export async function salvarSaldo(
  _p: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.saldo, async (q, d) => {
    const r = await gravarSaldo(q, d.conta_id, d.saldo);
    if (!r) return null;
    return {
      tabela: "conta_saldo",
      registro_id: d.conta_id,
      acao: "editar",
      antes: null,
      depois: { data: r.data, saldo: d.saldo, fonte: "manual" },
    };
  });
}
