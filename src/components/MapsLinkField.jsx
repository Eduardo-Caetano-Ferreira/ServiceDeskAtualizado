import { useEffect, useState } from 'react';
import { ClipboardPaste, ExternalLink, MapPin, Zap } from 'lucide-react';
import { useFastOs, mapsEmbedUrl, mapsQuery, geocodeEndereco, mapaPorCoordenada, ehLinkCurto, resolverLinkCurto } from '../lib/fastos';
import { isUrlLike, normalizeMapsLink } from '../lib/formUx';

/**
 * Link do Maps do endereço do cliente (obrigatório em todas as O.S.).
 * Aceita qualquer link ou referência (maps.app.goo.gl, google.com/maps, coordenadas, outro site…).
 * Quando o link não é encontrado, o operador marca "Não encontrei" e o script sai com "Não encontrado".
 * Os campos se chamam `locMaps` e `locMapsNaoEncontrado` para funcionar com o handleChange de cada tela.
 */
export function MapsLinkField({ value, notFound = false, onChange, onNotFoundChange, inputClass = '', labelClass = '', label = 'Link do Maps (endereço do cliente) *' }) {
  const set = (v) => onChange({ target: { name: 'locMaps', value: v } });

  // Extensão FastOS: preenche sozinha quando o campo está vazio; o botão permite reaplicar
  const fastos = useFastOs();
  const fastosLink = fastos && fastos.maps;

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

  const fallbackEmbed = notFound ? '' : mapsEmbedUrl(value);
  const query = notFound ? '' : mapsQuery(value);
  // geocodifica o endereço para o pino já aparecer; enquanto isso (ou se falhar) usa o mapa por busca
  const [pin, setPin] = useState({ q: '', src: '', nome: '' });
  const curto = !notFound && ehLinkCurto(value) ? value.trim() : '';
  useEffect(() => {
    if (!query) return undefined;
    let cancel = false;
    geocodeEndereco(query).then((g) => { if (!cancel) setPin({ q: query, src: g ? mapaPorCoordenada(g) : '', nome: '' }); });
    return () => { cancel = true; };
  }, [query]);
  // link curto (maps.app.goo.gl): a extensão descobre a coordenada pelo link final
  useEffect(() => {
    if (!curto) return undefined;
    let cancel = false;
    resolverLinkCurto(curto).then((g) => { if (!cancel) setPin({ q: curto, src: g ? mapaPorCoordenada(g) : '', nome: g ? g.nome : '' }); });
    return () => { cancel = true; };
  }, [curto]);
  const legenda = curto ? (pin.q === curto ? pin.nome : '') : query;
  const embed = curto ? (pin.q === curto ? pin.src : '') : pin.q === query && pin.src ? pin.src : fallbackEmbed;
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
        {!notFound && fastosLink && value !== fastosLink && (
          <button
            type="button"
            onClick={() => set(fastosLink)}
            title={`Usar o link lido pela extensão FastOS${fastos.cliente ? ` (${fastos.cliente})` : ''}`}
            className="shrink-0 inline-flex items-center gap-1 px-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100"
          >
            <Zap size={14} /> FastOS
          </button>
        )}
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
      {!notFound && fastosLink && value === fastosLink && (
        <p className="mt-1 text-[11px] font-semibold text-emerald-700">Preenchido pela extensão FastOS{fastos.cliente ? ` · ${fastos.cliente}` : ''}. Confira se é o cliente certo.</p>
      )}
      {embed && (
        <div className="mt-2">
          <iframe
            key={embed}
            src={embed}
            title="Miniatura do endereço no Maps"
            loading="lazy"
            referrerPolicy="no-referrer"
            className="w-full h-44 rounded-lg border border-slate-300 bg-slate-100"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            {legenda && !/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(legenda) && <strong className="block text-slate-700">📍 {legenda}</strong>}
            Confira se o pino está no endereço do cliente.
          </p>
        </div>
      )}
      {notFound && (
        <p className="mt-1 text-[11px] font-semibold text-amber-700">O script vai sair com &quot;Link do Maps: Não encontrado&quot;.</p>
      )}
    </div>
  );
}
