// Esqueleto genérico do admin enquanto a página responde.
export default function Carregando() {
  return (
    <div
      className="flex flex-col gap-4"
      aria-busy="true"
      aria-label="Carregando"
    >
      <div className="bg-muted h-8 w-40 animate-pulse rounded-md" />
      <div className="bg-muted h-4 w-56 animate-pulse rounded-md" />
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="bg-muted h-4 w-36 animate-pulse rounded-md" />
      ))}
    </div>
  );
}
