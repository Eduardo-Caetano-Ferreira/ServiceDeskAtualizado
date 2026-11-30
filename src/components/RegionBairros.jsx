import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

// Região do técnico: lista curta aparece inteira; lista longa vira "Bairros atribuídos (N)" expansível.
// Bairros são separados por " · " (formato gravado pela sincronização com o mapa).
export function RegionBairros({ region }) {
  const [open, setOpen] = useState(false);
  const text = (region || '').trim();
  if (!text) return <>-</>;
  const bairros = text.split(' · ').map((b) => b.trim()).filter(Boolean);
  if (bairros.length < 6) return <>{text}</>;
  return (
    <div className="w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-red-700 hover:text-red-800"
      >
        Bairros atribuídos ({bairros.length})
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <p className="mt-1 leading-relaxed text-slate-600">{bairros.join(', ')}</p>}
    </div>
  );
}
