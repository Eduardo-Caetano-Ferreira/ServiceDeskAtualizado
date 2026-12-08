import { ClipboardPaste, ExternalLink, MapPin } from 'lucide-react';
import { isUrlLike, normalizeMapsLink } from '../lib/formUx';

/**
 * Link do Maps do endereço do cliente (obrigatório em todas as O.S.).
 * Aceita qualquer link ou referência (maps.app.goo.gl, google.com/maps, coordenadas, outro site…).
 * Quando o link não é encontrado, o operador marca "Não encontrei" e o script sai com "Não encontrado".
 * Os campos se chamam `locMaps` e `locMapsNaoEncontrado` para funcionar com o handleChange de cada tela.
 */
export function MapsLinkField({ value, notFound = false, onChange, onNotFoundChange, inputClass = '', labelClass = '', label = 'Link do Maps (endereço do cliente) *' }) {
  const set = (v) => onChange({ target: { name: 'locMaps', value: v } });

  // O checkbox usa um callback próprio: o handleChange das telas espera texto, não booleano
  const toggleNotFound = (checked) => onNotFoundChange(checked);

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) set(normalizeMapsLink(text));
    } catch {
      /* sem permissão da área de transferência: o operador cola com Ctrl+V */
    }
  };

  const canOpen = !notFound && isUrlLike(value);

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-1.5">
        <label htmlFor="locMaps" className={`${labelClass || 'block text-sm font-semibold'} !mb-0`}>
          <span className="inline-flex items-center gap-1.5"><MapPin size={14} /> {label}</span>
        </label>
        <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none">
          <input
            type="checkbox"
            name="locMapsNaoEncontrado"
            checked={!!notFound}
            onChange={(e) => toggleNotFound(e.target.checked)}
            className="accent-primary"
          />
          Não encontrei o link
        </label>
      </div>
      <div className="flex gap-2">
        <input
          id="locMaps"
          type="text"
          name="locMaps"
          value={notFound ? '' : value || ''}
          onChange={onChange}
          onBlur={() => { const n = normalizeMapsLink(value); if (n !== value) set(n); }}
          disabled={notFound}
          placeholder={notFound ? 'Link do Maps não encontrado' : 'Cole o link do Maps (ex: https://maps.app.goo.gl/...)'}
          autoComplete="off"
          className={`${inputClass} flex-1 min-w-0 ${notFound ? 'opacity-60 cursor-not-allowed !bg-slate-100' : ''}`}
        />
        {!notFound && (
          <button
            type="button"
            onClick={paste}
            title="Colar o link copiado"
            className="shrink-0 inline-flex items-center gap-1 px-3 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50"
          >
            <ClipboardPaste size={14} /> Colar
          </button>
        )}
        {canOpen && (
          <a
            href={normalizeMapsLink(value)}
            target="_blank"
            rel="noopener noreferrer"
            title="Abrir para conferir"
            className="shrink-0 inline-flex items-center gap-1 px-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-bold hover:bg-emerald-100"
          >
            <ExternalLink size={14} /> Abrir
          </a>
        )}
      </div>
      {notFound && (
        <p className="mt-1 text-[11px] font-semibold text-amber-700">O script vai sair com &quot;Link do Maps: Não encontrado&quot;.</p>
      )}
    </div>
  );
}
