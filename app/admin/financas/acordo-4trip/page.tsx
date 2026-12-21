import Link from "next/link";
import { requireAdmin } from "@/lib/admin/requireAdmin";
import { AbasFinanceiro } from "@/features/casa/components/AbasFinanceiro";
import { Aviso } from "@/features/social-metrics/components/SaudeColeta";
import { Notas } from "@/features/financas/components/Notas";
import { Parcelas } from "@/features/financas/components/Parcelas";
import { Trilha } from "@/features/financas/components/Trilha";
import { financasConfigurado, getFinancasDb } from "@/features/financas/db";
import {
  listarEventos,
  listarNotas,
  listarPagamentos,
  listarParcelas,
} from "@/features/financas/queries";

// Dinheiro de agora, lido a cada request.
export const dynamic = "force-dynamic";
// Junto do banco (sa-east-1): em iad1 cada consulta cruza o continente.
export const preferredRegion = "gru1";

type Props = { searchParams: Promise<{ aba?: string }> };

export default async function AcordoPage({ searchParams }: Props) {
  // Antes de qualquer query: sem sessão ou sem a seção, o banco não é tocado.
  const admin = await requireAdmin("financas");

  const { aba } = await searchParams;
  const ativa = aba === "parcelas" ? "parcelas" : "notas";
  const agora = new Date();

  let dados: Awaited<ReturnType<typeof carregar>> | null = null;
  let erro: string | null = null;
  if (!financasConfigurado()) {
    erro = "Banco não configurado (FINANCAS_DATABASE_URL, papel financas_app).";
  } else {
    try {
      dados = await carregar();
    } catch {
      erro = "Não foi possível ler os dados financeiros agora.";
    }
  }

  return (
    <div data-largura="ampla" className="flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-2">
        <Link href="/admin" className="text-xs underline underline-offset-4">
          ← Admin
        </Link>
        {admin.sections.includes("casa") && <AbasFinanceiro ativa="acordo" />}
        <h1 className="text-xl font-semibold">Acordo 4trip</h1>
        <nav aria-label="Abas" className="flex gap-2 text-sm">
          {(
            [
              ["notas", "Notas"],
              ["parcelas", "Parcelas"],
            ] as const
          ).map(([slug, rotulo]) => (
            <Link
              key={slug}
              href={`/admin/financas/acordo-4trip?aba=${slug}`}
              aria-current={ativa === slug ? "page" : undefined}
              className={`rounded-md border px-3 py-1 ${ativa === slug ? "bg-muted font-semibold" : ""}`}
            >
              {rotulo}
            </Link>
          ))}
        </nav>
      </header>

      {erro && <Aviso>{erro}</Aviso>}
      {dados && (
        <>
          {ativa === "notas" ? (
            <Notas notas={dados.notas} agora={agora} />
          ) : (
            <Parcelas
              parcelas={dados.parcelas}
              pagamentos={dados.pagamentos}
              notas={dados.notas}
              agora={agora}
            />
          )}
          <Trilha eventos={dados.eventos} />
        </>
      )}
    </div>
  );
}

async function carregar() {
  const db = getFinancasDb();
  const [notas, parcelas, pagamentos, eventos] = await Promise.all([
    listarNotas(db.query),
    listarParcelas(db.query),
    listarPagamentos(db.query),
    listarEventos(db.query, 20),
  ]);
  return { notas, parcelas, pagamentos, eventos };
}
