import Link from "next/link";
import { redirect } from "next/navigation";
import { checkAdmin, requireAdmin } from "@/lib/admin/requireAdmin";
import { Aviso } from "@/features/social-metrics/components/SaudeColeta";
import { AbasFinanceiro } from "@/features/casa/components/AbasFinanceiro";
import {
  GuardarESaldo,
  LancarPrevisao,
  PrevisoesLancadas,
} from "@/features/casa/components/Previsoes";
import { casaConfigurado, getCasaDb } from "@/features/casa/db";
import { lerPrevisoes } from "@/features/casa/previsoes";
import { lerProjecao } from "@/features/casa/projecao";
import {
  Alertas,
  QuantoPossoGastar,
} from "@/features/casa/components/QuantoPossoGastar";

// Dado da família, lido a cada request; nunca em cache compartilhado.
export const dynamic = "force-dynamic";

const ACORDO = "/admin/financas/acordo-4trip";

export default async function PrevisoesPage() {
  // Mesma guarda do Dados financeiros, antes de qualquer query: sem sessão →
  // login; só o acordo → redirect sem revelar esta página; resto → 403.
  const casa = await checkAdmin("casa");
  if (!casa.ok) {
    await requireAdmin("financas");
    redirect(ACORDO);
  }

  const dados = casaConfigurado() ? await ler() : null;
  const conteudo =
    dados == null ? (
      <Aviso>Banco não configurado (CASA_DATABASE_URL, papel casa_app).</Aviso>
    ) : dados === "erro" ? (
      // Sem detalhe: a mensagem do pg pode citar dado.
      <Aviso>Não foi possível ler as previsões agora.</Aviso>
    ) : (
      <>
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <QuantoPossoGastar projecao={dados.projecao} />
          <Alertas projecao={dados.projecao} />
        </div>
        <GuardarESaldo dados={dados} />
        <LancarPrevisao horizonte={dados.horizonte} />
        <PrevisoesLancadas previsoes={dados.previsoes} />
      </>
    );

  return (
    <div data-largura="ampla" className="flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-3">
        <Link href="/admin" className="text-xs underline underline-offset-4">
          ← Admin
        </Link>
        <AbasFinanceiro ativa="previsoes" />
        <h1 className="text-2xl font-semibold tracking-tight">Previsões</h1>
      </header>
      {conteudo}
    </div>
  );
}

async function ler() {
  try {
    const q = getCasaDb().query;
    return { ...(await lerPrevisoes(q)), projecao: await lerProjecao(q) };
  } catch {
    return "erro" as const;
  }
}
