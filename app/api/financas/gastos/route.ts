import { gastosApi, responder } from "@/features/casa/api";
import { mesAtual } from "@/features/casa/orcamento";

export const dynamic = "force-dynamic";

// GET /api/financas/gastos?mes=AAAA-MM (sem `mes`: o corrente)
export const GET = (request: Request) =>
  responder(request, (q, mes) => gastosApi(q, mes ?? mesAtual()));
