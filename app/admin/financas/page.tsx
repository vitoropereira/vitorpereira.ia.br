import Link from "next/link";
import { redirect } from "next/navigation";
import { checkAdmin, requireAdmin } from "@/lib/admin/requireAdmin";
import { AbasFinanceiro } from "@/features/casa/components/AbasFinanceiro";

// Dado da família, lido a cada request; nunca em cache compartilhado.
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ aba?: string }> };

const ACORDO = "/admin/financas/acordo-4trip";

export default async function DadosFinanceirosPage({ searchParams }: Props) {
  const { aba } = await searchParams;
  // Link antigo do acordo (`?aba=notas|parcelas`) segue para a rota nova.
  const destinoAcordo =
    aba === "notas" || aba === "parcelas" ? `${ACORDO}?aba=${aba}` : ACORDO;

  // Ordem (spec §3), antes de qualquer query: sem sessão → login; dono →
  // renderiza; quem só tem o acordo → redirect sem revelar esta página;
  // o resto → 403 (o requireAdmin("financas") decide os dois últimos).
  const casa = await checkAdmin("casa");
  if (!casa.ok) await requireAdmin("financas");
  if (!casa.ok || destinoAcordo !== ACORDO) redirect(destinoAcordo);

  return (
    <div data-largura="ampla" className="flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-2">
        <Link href="/admin" className="text-xs underline underline-offset-4">
          ← Admin
        </Link>
        <AbasFinanceiro ativa="casa" />
        <h1 className="text-xl font-semibold">Dados financeiros</h1>
      </header>
      <p className="text-muted-foreground text-sm">
        Os relatórios entram aqui assim que a primeira carga estiver no banco.
      </p>
    </div>
  );
}
