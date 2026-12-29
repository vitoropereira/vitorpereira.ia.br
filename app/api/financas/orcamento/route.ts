import { orcamentoApi, responder } from "@/features/casa/api";

export const dynamic = "force-dynamic";

// GET /api/financas/orcamento?mes=AAAA-MM (sem `mes`: o corrente)
export const GET = (request: Request) => responder(request, orcamentoApi);
