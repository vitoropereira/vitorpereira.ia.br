import Link from "next/link";
import { redirect } from "next/navigation";
import { checkAdmin, requireAdmin } from "@/lib/admin/requireAdmin";
import { Aviso } from "@/features/social-metrics/components/SaudeColeta";
import { AbasFinanceiro } from "@/features/casa/components/AbasFinanceiro";
import {
  AjustarEntradasFixas,
  AjustarTetos,
  Recolhido,
  SeletorMes,
  TabelaMes,
} from "@/features/casa/components/Orcamento";
import {
  GuardarESaldo,
  LancarPrevisao,
  PrevisoesLancadas,
} from "@/features/casa/components/Previsoes";
import { casaConfigurado, getCasaDb } from "@/features/casa/db";
import { alertasDe } from "@/features/casa/alertas";
import { Alertas } from "@/features/casa/components/Alertas";
import { conciliar, lerOrcamento, montarMes } from "@/features/casa/orcamento";
import { lerPrevisoes } from "@/features/casa/previsoes";

// Dado da família, lido a cada request; nunca em cache compartilhado.
export const dynamic = "force-dynamic";
// Junto do banco (sa-east-1): em iad1 cada consulta cruza o continente.
export const preferredRegion = "gru1";

const ACORDO = "/admin/financas/acordo-4trip";

export default async function PrevisoesPage({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string }>;
}) {
  // Mesma guarda do Dados financeiros, antes de qualquer query: sem sessão →
  // login; só o acordo → redirect sem revelar esta página; resto → 403.
  const casa = await checkAdmin("casa");
  if (!casa.ok) {
    await requireAdmin("financas");
    redirect(ACORDO);
  }

  // O mês da URL só vira parâmetro de query depois de achado na lista do banco.
  const { mes } = await searchParams;
  const dados = casaConfigurado() ? await ler(mes) : null;
  const conteudo =
    dados == null ? (
      <Aviso>Banco não configurado (CASA_DATABASE_URL, papel casa_app).</Aviso>
    ) : dados === "erro" ? (
      // Sem detalhe: a mensagem do pg pode citar dado.
      <Aviso>Não foi possível ler o orçamento agora.</Aviso>
    ) : (
      <>
        <Alertas alertas={dados.alertas} />
        <SeletorMes
          meses={dados.orcamento.meses}
          mes={dados.orcamento.mes}
          atual={dados.orcamento.atual}
        />
        <TabelaMes
          mes={dados.orcamento.mes}
          montado={montarMes(dados.orcamento.linhas, dados.previsoes.guardar)}
          situacoes={conciliar(
            dados.orcamento.mes,
            dados.orcamento.linhas,
            dados.orcamento.base,
          )}
        />
        <AjustarEntradasFixas
          mes={dados.orcamento.mes}
          linhas={dados.orcamento.linhas}
        />
        <AjustarTetos
          mes={dados.orcamento.mes}
          linhas={dados.orcamento.linhas}
        />
        <Recolhido titulo="Exceções (IPVA, viagem, avulso)">
          <LancarPrevisao
            horizonte={dados.orcamento.meses
              .map((m) => m.mes)
              .filter((m) => m >= dados.orcamento.atual)}
          />
          <PrevisoesLancadas previsoes={dados.previsoes.previsoes} />
        </Recolhido>
        <Recolhido titulo="Guardar e saldo em conta">
          <GuardarESaldo dados={dados.previsoes} />
        </Recolhido>
      </>
    );

  return (
    <div data-largura="ampla" className="flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-3">
        <Link href="/admin" className="text-xs underline underline-offset-4">
          ← Admin
        </Link>
        <AbasFinanceiro ativa="previsoes" />
        <h1 className="text-2xl font-semibold tracking-tight">
          Orçamento do mês
        </h1>
      </header>
      {conteudo}
    </div>
  );
}

async function ler(mes: string | undefined) {
  try {
    const q = getCasaDb().query;
    const [previsoes, orcamento] = await Promise.all([
      lerPrevisoes(q),
      lerOrcamento(q, mes),
    ]);
    return {
      previsoes,
      orcamento,
      alertas: await alertasDe(q, orcamento, previsoes.guardar),
    };
  } catch {
    return "erro" as const;
  }
}
