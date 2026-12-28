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
import {
  confirmarValor,
  desfazerRealizado,
  gravarExcecao,
  gravarRealizado,
  gravarTeto,
} from "./orcamento";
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
  // Uma gravação ou várias (o form do orçamento salva o mês inteiro de uma
  // vez): cada uma vira um evento, tudo na mesma transação.
  aplicar: (q: Query, dados: S) => Promise<Aplicado | Aplicado[] | null>,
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
      for (const e of r == null ? [] : Array.isArray(r) ? r : [r])
        await registrarEvento(q, { ...e, ator_email: admin.email });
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

// Teto das variáveis do mês: um upsert por categoria preenchida.
export async function salvarTetos(
  _p: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.tetos, async (q, d) => {
    const feitos: Aplicado[] = [];
    for (const i of d.itens) {
      const r = await gravarTeto(q, d.competencia, i.categoria_id, i.teto);
      if (!r) return null;
      feitos.push({
        tabela: "orcamento",
        registro_id: r.id,
        acao: r.antes == null ? "criar" : "editar",
        antes: r.antes == null ? null : { teto: r.antes },
        depois: {
          competencia: d.competencia,
          categoria_id: i.categoria_id,
          teto: r.depois,
        },
      });
    }
    return feitos;
  });
}

// Valor confirmado de entradas e fixas: recorrência com a categoria, só no
// mês ou daqui em diante. Substitui a sugestão do histórico na leitura.
export async function confirmarValores(
  _p: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.valores, async (q, d) => {
    const feitos: Aplicado[] = [];
    for (const i of d.itens) {
      const r = await confirmarValor(q, {
        tipo: i.tipo,
        categoriaId: i.categoria_id,
        valor: i.valor,
        inicio: d.inicio,
        fim: d.fim,
      });
      if (!r) return null;
      for (const x of r.removidas)
        feitos.push({
          tabela: "recorrencia",
          registro_id: x.id,
          acao: "remover",
          antes: { valor: x.valor },
          depois: null,
        });
      feitos.push({
        tabela: "recorrencia",
        registro_id: r.id,
        acao: r.antes == null ? "criar" : "editar",
        antes: r.antes == null ? null : { valor: r.antes },
        depois: { ...i, inicio: d.inicio, fim: d.fim, descricao: r.descricao },
      });
    }
    return feitos;
  });
}

export async function salvarExcecao(
  _p: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.excecao, async (q, { id, valor }) => {
    const r = await gravarExcecao(q, id, valor);
    if (!r) return null;
    return {
      tabela: "recorrencia",
      registro_id: id,
      acao: "editar",
      antes: { valor: r.antes },
      depois: { valor: r.depois },
    };
  });
}

// Correção à mão do Realizado: a trilha guarda o valor da carga na hora.
export async function corrigirRealizado(
  _p: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.realizado, async (q, { valor, ...k }) => {
    const r = await gravarRealizado(q, k, valor);
    if (!r) return null;
    return {
      tabela: "realizado_ajuste",
      registro_id: r.id,
      acao: "editar",
      antes: { valor: r.antes, origem: r.origem },
      depois: { ...k, valor },
    };
  });
}

export async function voltarRealizado(
  _p: Resultado | null,
  fd: FormData,
): Promise<Resultado> {
  return executar(fd, v.linhaRealizado, async (q, k) => {
    const r = await desfazerRealizado(q, k);
    if (!r) return null;
    return {
      tabela: "realizado_ajuste",
      registro_id: r.id,
      acao: "remover",
      antes: { ...k, valor: r.antes },
      depois: null,
    };
  });
}
