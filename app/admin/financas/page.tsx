import Link from "next/link";
import { redirect } from "next/navigation";
import { checkAdmin, requireAdmin } from "@/lib/admin/requireAdmin";
import { Aviso } from "@/features/social-metrics/components/SaudeColeta";
import { AbasFinanceiro } from "@/features/casa/components/AbasFinanceiro";
import { Consolidado } from "@/features/casa/components/Consolidado";
import { PorFatura } from "@/features/casa/components/PorFatura";
import { casaConfigurado, getCasaDb } from "@/features/casa/db";
import { CORES_FAIXA } from "@/features/casa/faixas";
import {
  href,
  lerParametros,
  mesCurto,
  mesLongo,
  type Aba,
} from "@/features/casa/parametros";
import {
  lerConsolidado,
  listarFaturas,
  listarItens,
  listarMeses,
} from "@/features/casa/queries";

// Dado da família, lido a cada request; nunca em cache compartilhado.
export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ aba?: string; mes?: string; cartao?: string }>;
};

const ACORDO = "/admin/financas/acordo-4trip";

const ABAS: [Aba, string][] = [
  ["consolidado", "Consolidado"],
  ["fatura", "Por fatura"],
];

export default async function DadosFinanceirosPage({ searchParams }: Props) {
  const sp = await searchParams;
  // Link antigo do acordo (`?aba=notas|parcelas`) e `?aba=acordo` do design
  // seguem para a rota própria do acordo.
  const destinoAcordo =
    sp.aba === "notas" || sp.aba === "parcelas"
      ? `${ACORDO}?aba=${sp.aba}`
      : sp.aba === "acordo"
        ? ACORDO
        : null;

  // Ordem (spec §3), antes de qualquer query: sem sessão → login; dono →
  // renderiza; quem só tem o acordo → redirect sem revelar esta página;
  // o resto → 403 (o requireAdmin("financas") decide os dois últimos).
  const casa = await checkAdmin("casa");
  if (!casa.ok) {
    await requireAdmin("financas");
    redirect(destinoAcordo ?? ACORDO);
  }
  if (destinoAcordo) redirect(destinoAcordo);

  let conteudo: React.ReactNode;
  let cabecalhoMes: React.ReactNode = null;
  if (!casaConfigurado()) {
    conteudo = (
      <Aviso>Banco não configurado (CASA_DATABASE_URL, papel casa_app).</Aviso>
    );
  } else {
    try {
      const r = await carregar(sp);
      cabecalhoMes = r.cabecalho;
      conteudo = r.conteudo;
    } catch {
      // Sem detalhe na tela nem no log: a mensagem do pg pode citar dado.
      conteudo = (
        <Aviso>Não foi possível ler os dados financeiros agora.</Aviso>
      );
    }
  }

  return (
    <div
      data-largura="ampla"
      className={`flex flex-col gap-4 p-4 ${CORES_FAIXA}`}
    >
      <header className="flex flex-col gap-3">
        <Link href="/admin" className="text-xs underline underline-offset-4">
          ← Admin
        </Link>
        <AbasFinanceiro ativa="casa" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            Dados financeiros
          </h1>
          {cabecalhoMes}
        </div>
      </header>
      {conteudo}
    </div>
  );
}

async function carregar(sp: { aba?: string; mes?: string; cartao?: string }) {
  const q = getCasaDb().query;
  const meses = await listarMeses(q);
  if (meses.length === 0)
    return {
      cabecalho: null,
      conteudo: (
        <p className="text-muted-foreground text-sm">
          Nenhum mês carregado ainda. A carga vem do ETL (pnpm casa:etl).
        </p>
      ),
    };

  const p = lerParametros(
    sp,
    meses.map((m) => m.mes),
  );
  const i = meses.findIndex((m) => m.mes === p.mes);
  const anterior = meses[i - 1]?.mes ?? null;
  const seguinte = meses[i + 1]?.mes ?? null;
  const mesAnterior =
    anterior ??
    (() => {
      const [a, m] = p.mes.split("-").map(Number);
      return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
    })();
  const parcial = meses[i].parcial;

  const cabecalho = (
    <nav aria-label="Mês" className="flex items-center gap-3">
      <SetaMes destino={anterior} aba={p.aba} rotulo="Mês anterior">
        ‹
      </SetaMes>
      <span className="text-lg font-semibold">
        {mesLongo(p.mes)}
        {parcial && (
          <span className="text-muted-foreground ml-2 rounded border px-1.5 py-0.5 align-middle text-xs font-normal">
            parcial
          </span>
        )}
      </span>
      <SetaMes destino={seguinte} aba={p.aba} rotulo="Mês seguinte">
        ›
      </SetaMes>
    </nav>
  );

  let visao: React.ReactNode;
  if (p.aba === "fatura") {
    const faturas = await listarFaturas(q, p.mes);
    const escolhida =
      faturas.find((f) => f.id === p.cartao) ??
      faturas.find((f) => f.granularidade === "itens") ??
      faturas[0] ??
      null;
    const itens =
      escolhida?.granularidade === "itens"
        ? await listarItens(q, escolhida.id)
        : [];
    visao = (
      <PorFatura
        faturas={faturas}
        escolhida={escolhida}
        itens={itens}
        mes={p.mes}
        mesAnterior={mesAnterior}
      />
    );
  } else {
    visao = (
      <Consolidado
        dados={await lerConsolidado(q, p.mes)}
        mes={p.mes}
        mesAnterior={mesAnterior}
      />
    );
  }

  const conteudo = (
    <>
      <nav
        aria-label="Meses carregados"
        className="hidden grid-flow-col gap-1 md:grid"
      >
        {meses.map((m) => (
          <Link
            key={m.mes}
            href={href({ mes: m.mes, aba: p.aba })}
            aria-current={m.mes === p.mes ? "page" : undefined}
            className={`flex flex-col items-center border-b-2 py-1 text-xs ${m.mes === p.mes ? "border-primary font-semibold" : "border-muted text-muted-foreground"}`}
          >
            {mesCurto(m.mes)}
            <span className="text-sm tabular-nums">
              {m.consumo.toLocaleString("pt-BR", {
                style: "currency",
                currency: "BRL",
                maximumFractionDigits: 0,
              })}
            </span>
          </Link>
        ))}
      </nav>
      <nav
        aria-label="Visões"
        className="flex gap-4 overflow-x-auto border-b text-sm"
      >
        {ABAS.map(([aba, rotulo]) => (
          <Link
            key={aba}
            href={href({ mes: p.mes, aba })}
            aria-current={p.aba === aba ? "page" : undefined}
            className={`-mb-px border-b-2 px-1 pb-2 whitespace-nowrap ${p.aba === aba ? "border-foreground font-semibold" : "text-muted-foreground border-transparent"}`}
          >
            {rotulo}
          </Link>
        ))}
      </nav>
      {visao}
    </>
  );
  return { cabecalho, conteudo };
}

function SetaMes({
  destino,
  aba,
  rotulo,
  children,
}: {
  destino: string | null;
  aba: Aba;
  rotulo: string;
  children: React.ReactNode;
}) {
  const cls =
    "flex size-8 items-center justify-center rounded-full border text-lg";
  return destino ? (
    <Link
      href={href({ mes: destino, aba })}
      aria-label={rotulo}
      className={cls}
    >
      {children}
    </Link>
  ) : (
    <span aria-hidden className={`${cls} text-muted-foreground opacity-40`}>
      {children}
    </span>
  );
}
