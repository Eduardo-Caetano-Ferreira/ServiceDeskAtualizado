import { ClipboardPaste, ExternalLink, MapPin } from 'lucide-react';
import { isMapsLink, normalizeMapsLink } from '../lib/formUx';

/**
 * Link do Google Maps do endereço do cliente (obrigatório em todas as O.S.).
 * Aceita o link curto (maps.app.goo.gl) ou o completo do Maps; "Colar" lê da área de transferência.
 * O campo se chama `locMaps` para funcionar com o handleChange e a validação de cada tela.
 */
export function MapsLinkField({ value, onChange, inputClass = '', labelClass = '', label = 'Link do Maps (endereço do cliente) *', required = true }) {
  const set = (v) => onChange({ target: { name: 'locMaps', value: v } });
  const valid = isMapsLink(value);

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) set(normalizeMapsLink(text));
    } catch {
      /* sem permissão da área de transferência: o operador cola com Ctrl+V */
    }
  };

  return (
    <div className="mt-4">
      <label htmlFor="locMaps" className={labelClass || 'block text-sm font-semibold mb-1.5'}>
        <span className="inline-flex items-center gap-1.5"><MapPin size={14} /> {label}</span>
      </label>
      <div className="flex gap-2">
        <input
          id="locMaps"
          type="text"
          name="locMaps"
          value={value || ''}
          onChange={onChange}
          onBlur={() => { const n = normalizeMapsLink(value); if (n !== value) set(n); }}
          placeholder="https://maps.app.goo.gl/..."
          autoComplete="off"
          aria-required={required}
          className={`${inputClass} flex-1 min-w-0`}
        />
        <button
          type="button"
          onClick={paste}
          title="Colar o link copiado"
          className="shrink-0 inline-flex items-center gap-1 px-3 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50"
        >
          <ClipboardPaste size={14} /> Colar
        </button>
        {valid && (
          <a
            href={normalizeMapsLink(value)}
            target="_blank"
            rel="noopener noreferrer"
            title="Abrir no Maps para conferir"
            className="shrink-0 inline-flex items-center gap-1 px-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-bold hover:bg-emerald-100"
          >
            <ExternalLink size={14} /> Abrir
          </a>
        )}
      </div>
      {value && !valid && (
        <p className="mt-1 text-[11px] font-semibold text-red-600">Cole um link válido do Google Maps (maps.app.goo.gl ou google.com/maps).</p>
      )}
    </div>
  );
}
