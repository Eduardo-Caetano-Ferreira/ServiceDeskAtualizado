import { useState, useEffect } from 'react';
import { ChevronDown } from 'lucide-react';

const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Região do técnico: lista curta aparece inteira; lista longa vira "Bairros atribuídos (N)" expansível.
// Bairros são separados por " · " (formato gravado pela sincronização com o mapa).
// Com `query`, a lista abre sozinha e os bairros encontrados ganham destaque.
export function RegionBairros({ region, query = '' }) {
  const [manualOpen, setManualOpen] = useState(null); // null = segue a busca
  const q = norm(query);
  const text = (region || '').trim();
  const bairros = text.split(' · ').map((b) => b.trim()).filter(Boolean);
  const matches = q ? bairros.filter((b) => norm(b).includes(q)) : [];

  // Nova busca: volta a abrir/fechar conforme o resultado
  useEffect(() => { setManualOpen(null); }, [q]);

  if (!text) return <>-</>;

  const renderList = (sep) =>
    bairros.map((b, i) => {
      const hit = q && norm(b).includes(q);
      return (
        <span key={`${b}-${i}`}>
          {hit ? (
            <mark className="rounded px-1 py-px bg-amber-300 text-slate-900 font-bold ring-1 ring-amber-500">{b}</mark>
          ) : (
            b
          )}
          {i < bairros.length - 1 ? sep : ''}
        </span>
      );
    });

  if (bairros.length < 6) return <>{renderList(' · ')}</>;

  const open = manualOpen ?? matches.length > 0;
  return (
    <div className="w-full">
      <button
        type="button"
        onClick={() => setManualOpen(!open)}
        className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-red-700 hover:text-red-800"
      >
        Bairros atribuídos ({bairros.length})
        {matches.length > 0 && (
          <span className="normal-case tracking-normal rounded-full bg-amber-300 text-slate-900 px-1.5 py-px">
            {matches.length} encontrado{matches.length > 1 ? 's' : ''}
          </span>
        )}
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <p className="mt-1 leading-relaxed text-slate-600">{renderList(', ')}</p>}
    </div>
  );
}
