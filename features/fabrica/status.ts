// Estações do status.json da fábrica, na ordem do fluxo. É só o nome de tela e
// o reserva quando o arquivo não traz `estacoes[]`; a ordem real vem do arquivo.
const NOMES_ESTACAO: Record<string, string> = {
  pedido: "Pedido (intake)",
  bancada: "Bancada",
  construir: "Construir",
  provar: "Provar",
  revisar: "Revisar",
  porteiro: "Porteiro",
  entrar: "Entrar",
  publicar: "Publicar",
  acompanhar: "Acompanhar",
  relatorio: "Relatório",
};

export type EstacaoFabrica = { id: string; nome: string };

export type ItemFabrica = {
  titulo: string;
  repo: string;
  // Apelido curto do repo (vp, vpc…) que o status.json traz.
  alias?: string;
  n?: number;
  estacao: string;
  // O que destrava o item (ex.: "ok do dono no PR").
  aguarda?: string;
  url?: string;
  pr?: string;
};

export type EventoFabrica = {
  em: string;
  // Tipo do evento (porteiro, volta, no-ar…), que dá a cor na lista.
  tipo: string;
  // O resto da linha: título e veredito, ou o texto pronto do produtor.
  texto: string;
  repo?: string;
  n?: number;
};

// Resumo do repo que o produtor calcula: contagens, data do último deploy e
// saúde ("ok" | "atencao"). Chave ausente vira 0 / null / "".
export type ResumoRepo = {
  ativos: number;
  entregues: number;
  voltas: number;
  ultimoDeploy: string | null;
  saude: string;
};

export type GrupoRepo = {
  alias: string;
  repo: string;
  itens: ItemFabrica[];
  resumo: ResumoRepo;
};

// Últimos 7 dias por tipo de evento, do mais antigo ao mais novo.
export type Historico = Record<string, number[]>;

// Estação onde mais item está parado e quantos.
export type Gargalo = { estacao: string; qtd: number };

export const DIAS_HISTORICO = 7;

export type StatusFabrica = {
  gerado_em?: string;
  estacoes: EstacaoFabrica[];
  itens: ItemFabrica[];
  // Mesmos itens, agrupados por repo (matriz e tabela).
  repos: GrupoRepo[];
  historico: Historico;
  gargalo: Gargalo | null;
  tempoMedioHoras: number | null;
  aguardando_dono: ItemFabrica[];
  semana: Record<string, string | number>;
  eventos: EventoFabrica[];
  erros: string[];
};

export type ResultadoStatus =
  | { erro: "sem-token" | "indisponivel" }
  | {
      erro?: undefined;
      status: StatusFabrica;
      minutosDesde: number | null;
      velho: boolean;
    };

const REPO_PADRAO = "vitoropereira/dev-flow";
const BRANCH_PADRAO = "fabrica-status";
// O robô só publica quando algo muda; sem movimento, uma vez por dia (a virada
// do histórico). Só passar disso, com 1 h de folga, indica parada de verdade.
const LIMITE_VELHO_MIN = 25 * 60;

const ehObjeto = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const lista = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter(ehObjeto) : [];

// Primeiro campo textual presente entre os nomes aceitos: o produtor do JSON
// já variou nomes de campo, e um painel vazio parece saudável.
const primeiro = (o: Record<string, unknown>, ...chaves: string[]): string => {
  for (const k of chaves) {
    const v = o[k];
    if (typeof v === "string" && v) return v;
  }
  return "";
};

// Só https vira link: `javascript:` num href seria XSS vindo do JSON.
const https = (v: string) => (v.startsWith("https://") ? v : undefined);

const numero = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

function item(
  o: Record<string, unknown>,
  repoPadrao = "",
  aliasPadrao = "",
): ItemFabrica {
  return {
    titulo: primeiro(o, "titulo", "title", "nome") || "(sem título)",
    repo: primeiro(o, "repo") || repoPadrao,
    alias: primeiro(o, "alias") || aliasPadrao || undefined,
    n: numero(o.n),
    estacao: primeiro(o, "estacao", "etapa"),
    aguarda: primeiro(o, "aguarda") || undefined,
    url: https(primeiro(o, "url", "link")),
    pr: https(primeiro(o, "pr")),
  };
}

// Evento real: {ts, tipo, repo, n, titulo?, veredito?}. Vira uma linha legível.
function evento(e: Record<string, unknown>): EventoFabrica {
  const tipo = primeiro(e, "tipo");
  const titulo = primeiro(e, "titulo");
  const veredito = primeiro(e, "veredito");
  const composto = [titulo, veredito && veredito !== tipo && `(${veredito})`]
    .filter(Boolean)
    .join(" ");
  return {
    em: primeiro(e, "ts", "em", "quando", "data", "at"),
    tipo,
    texto: primeiro(e, "texto", "mensagem", "descricao") || composto,
    repo: primeiro(e, "repo") || undefined,
    n: numero(e.n),
  };
}

function estacoes(v: unknown): EstacaoFabrica[] {
  const lidas: EstacaoFabrica[] = [];
  for (const e of Array.isArray(v) ? v : []) {
    const o = typeof e === "string" ? { id: e } : ehObjeto(e) ? e : null;
    const id = o && primeiro(o, "id", "slug", "estacao");
    if (!o || !id) continue;
    lidas.push({
      id,
      nome: primeiro(o, "nome", "titulo", "label") || NOMES_ESTACAO[id] || id,
    });
  }
  if (lidas.length > 0) return lidas;
  return Object.entries(NOMES_ESTACAO).map(([id, nome]) => ({ id, nome }));
}

// Sempre 7 números ≥ 0: o gráfico não pode quebrar com série curta ou suja.
// Série mais longa fica com os 7 dias mais recentes; mais curta é completada
// com zeros no começo.
function serie(v: unknown): number[] {
  const nums = (Array.isArray(v) ? v : []).map((x) =>
    typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0,
  );
  const ultimos = nums.slice(-DIAS_HISTORICO);
  return [
    ...Array<number>(DIAS_HISTORICO - ultimos.length).fill(0),
    ...ultimos,
  ];
}

function historico(v: unknown): Historico {
  if (!ehObjeto(v)) return {};
  return Object.fromEntries(Object.entries(v).map(([k, s]) => [k, serie(s)]));
}

const RESUMO_VAZIO: ResumoRepo = {
  ativos: 0,
  entregues: 0,
  voltas: 0,
  ultimoDeploy: null,
  saude: "",
};

function resumo(v: unknown): ResumoRepo {
  if (!ehObjeto(v)) return { ...RESUMO_VAZIO };
  const n = (k: string) => Math.max(0, numero(v[k]) ?? 0);
  return {
    ativos: n("ativos"),
    entregues: n("entregues"),
    voltas: n("voltas"),
    ultimoDeploy: primeiro(v, "ultimo_deploy") || null,
    saude: primeiro(v, "saude"),
  };
}

function gargalo(v: unknown): Gargalo | null {
  if (!ehObjeto(v)) return null;
  const estacao = primeiro(v, "estacao", "id");
  const qtd = Math.max(0, numero(v.qtd) ?? 0);
  return estacao ? { estacao, qtd } : null;
}

// `repos` pode vir como lista ({repo, itens}) ou mapa (repo → itens | {itens}).
// `semResumo` recebe os grupos que vieram sem `resumo`, para o chamador
// completar a contagem depois de juntar os itens soltos.
function gruposDosRepos(
  repos: unknown,
  semResumo: Set<GrupoRepo>,
): GrupoRepo[] {
  const grupos: [string, unknown][] = Array.isArray(repos)
    ? repos.filter(ehObjeto).map((r) => [primeiro(r, "repo", "nome"), r])
    : ehObjeto(repos)
      ? Object.entries(repos)
      : [];
  return grupos.map(([repo, g]) => {
    const dentro = ehObjeto(g) ? g.itens : g;
    const alias = ehObjeto(g) ? primeiro(g, "alias") : "";
    const resumoBruto = ehObjeto(g) ? g.resumo : undefined;
    const grupo: GrupoRepo = {
      alias,
      repo,
      itens: lista(dentro).map((o) => item(o, repo, alias)),
      resumo: resumo(resumoBruto),
    };
    if (!ehObjeto(resumoBruto)) semResumo.add(grupo);
    return grupo;
  });
}

function normalizar(bruto: unknown): StatusFabrica | null {
  // Sem `estacoes` o arquivo não é um status da fábrica: melhor "indisponível"
  // do que renderizar um painel zerado que parece saudável.
  if (!ehObjeto(bruto) || !Array.isArray(bruto.estacoes)) return null;
  const semana: Record<string, string | number> = {};
  if (ehObjeto(bruto.semana)) {
    for (const [k, v] of Object.entries(bruto.semana)) {
      if (typeof v === "string" || typeof v === "number") semana[k] = v;
    }
  }
  const semResumo = new Set<GrupoRepo>();
  const repos = gruposDosRepos(bruto.repos, semResumo);
  const soltos = lista(bruto.itens).map((o) => item(o));
  // Item solto também entra na matriz e na tabela, no grupo do próprio repo.
  for (const it of soltos) {
    // Item solto sem apelido cai no grupo do mesmo repo, com ou sem apelido:
    // senão o repo aparece em duas linhas na matriz e na tabela.
    const g = repos.find(
      (r) => r.repo === it.repo && (!it.alias || r.alias === it.alias),
    );
    // Mesmo item nas duas listas (repos e itens) não conta em dobro.
    const repetido =
      it.n !== undefined &&
      repos.some((r) =>
        r.itens.some((x) => x.repo === it.repo && x.n === it.n),
      );
    if (repetido) continue;
    if (g) {
      g.itens.push(it);
    } else {
      const novo: GrupoRepo = {
        alias: it.alias ?? "",
        repo: it.repo,
        itens: [it],
        resumo: resumo(undefined),
      };
      semResumo.add(novo);
      repos.push(novo);
    }
  }
  // Grupo sem `resumo` (status v1 ou repo só de itens soltos) conta os itens
  // que tem: senão "EM ANDAMENTO" mostra 0 com o kanban cheio.
  for (const g of repos) {
    if (semResumo.has(g)) g.resumo.ativos = g.itens.length;
  }
  const tempo = numero(bruto.tempo_medio_horas);
  return {
    gerado_em:
      typeof bruto.gerado_em === "string" ? bruto.gerado_em : undefined,
    estacoes: estacoes(bruto.estacoes),
    itens: repos.flatMap((g) => g.itens),
    repos,
    historico: historico(bruto.historico),
    gargalo: gargalo(bruto.gargalo),
    tempoMedioHoras: tempo !== undefined && tempo >= 0 ? tempo : null,
    aguardando_dono: lista(bruto.aguardando_dono).map((o) => item(o)),
    semana,
    eventos: lista(bruto.eventos).map(evento),
    // Repo que a fábrica não conseguiu ler: {repo, erro}.
    erros: (Array.isArray(bruto.erros) ? bruto.erros : [])
      .map((e) =>
        typeof e === "string"
          ? e
          : ehObjeto(e)
            ? [primeiro(e, "repo"), primeiro(e, "erro", "mensagem")]
                .filter(Boolean)
                .join(": ")
            : "",
      )
      .filter(Boolean),
  };
}

export async function carregarStatus(
  now: Date = new Date(),
): Promise<ResultadoStatus> {
  const token = process.env.FACTORY_GITHUB_TOKEN;
  if (!token) return { erro: "sem-token" };

  const repo = process.env.FACTORY_STATUS_REPO || REPO_PADRAO;
  const branch = process.env.FACTORY_STATUS_BRANCH || BRANCH_PADRAO;
  const url = `https://api.github.com/repos/${repo}/contents/status.json?ref=${encodeURIComponent(branch)}`;

  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      cache: "no-store",
    });
    if (!res.ok) return { erro: "indisponivel" };
    const status = normalizar(await res.json());
    if (!status) return { erro: "indisponivel" };

    const geradoMs = status.gerado_em ? Date.parse(status.gerado_em) : NaN;
    const minutosDesde = Number.isNaN(geradoMs)
      ? null
      : Math.max(0, Math.floor((now.getTime() - geradoMs) / 60_000));
    return {
      status,
      minutosDesde,
      // Sem data não dá para provar que está fresco.
      velho: minutosDesde === null || minutosDesde > LIMITE_VELHO_MIN,
    };
  } catch {
    // A mensagem de rede pode citar host; não vai pra tela.
    return { erro: "indisponivel" };
  }
}
