// Esqueleto das telas de Finanças enquanto o banco responde.
const Barra = ({ className }: { className: string }) => (
  <div className={`bg-muted animate-pulse rounded-md ${className}`} />
);

export default function Carregando() {
  return (
    <div
      data-largura="ampla"
      className="flex flex-col gap-4 p-4"
      aria-busy="true"
      aria-label="Carregando"
    >
      <Barra className="h-3 w-16" />
      <div className="flex gap-4">
        <Barra className="h-5 w-32" />
        <Barra className="h-5 w-24" />
        <Barra className="h-5 w-24" />
      </div>
      <Barra className="h-8 w-56" />
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Barra key={i} className="h-8 w-20" />
        ))}
      </div>
      <div className="flex flex-col gap-3 rounded-xl border p-5">
        <Barra className="h-6 w-64" />
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="flex justify-between gap-6">
            <Barra className="h-4 w-48" />
            <Barra className="h-4 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}
