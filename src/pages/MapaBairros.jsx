import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Search, Loader2, Bike, Car, MapPin, AlertTriangle, Tag } from 'lucide-react';

// Códigos IBGE dos municípios atendidos
const CITIES = [
  { name: 'Peruíbe', ibge: '3537800', color: '#a34f68' },
  { name: 'Itanhaém', ibge: '3522109', color: '#d98a1d' },
  { name: 'Mongaguá', ibge: '3531100', color: '#2f7f9e' },
  { name: 'Praia Grande', ibge: '3541000', color: '#4f8a4b' },
];
const CITY_COLOR = Object.fromEntries(CITIES.map((c) => [c.name, c.color]));
const TECH_PALETTE = ['#c4213f', '#2563eb', '#0d9488', '#d97706', '#6d3fe0', '#db2777', '#4d7c0f', '#0e7490', '#b45309', '#7c3aed', '#be123c', '#047857'];
const NEUTRAL = '#64748b';
const todayStr = () => new Date().toLocaleDateString('en-CA');
const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function MapaBairros() {
  const mapEl = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const markersRef = useRef(new Map()); // id -> circleMarker

  const [date, setDate] = useState(todayStr);
  const [view, setView] = useState('todos'); // todos | moto | carro
  const [showNames, setShowNames] = useState(true);
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  // Carrega bairros + técnicos do dia (e atualiza a cada minuto)
  useEffect(() => {
    let stop = false;
    const load = async (first) => {
      if (first) setLoading(true);
      try {
        const res = await fetch(`/api/map-data?date=${date}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.details || `Erro ${res.status}`);
        if (!stop) { setData(json); setError(null); }
      } catch (e) {
        if (!stop) setError(e.message || 'Não foi possível carregar o mapa.');
      } finally {
        if (!stop && first) setLoading(false);
      }
    };
    load(true);
    const t = setInterval(() => load(false), 60000);
    return () => { stop = true; clearInterval(t); };
  }, [date]);

  // Cor por técnico (estável por nome)
  const techColor = useMemo(() => {
    const names = [];
    (data?.neighborhoods || []).forEach((n) => [...n.moto, ...n.carro].forEach((t) => { if (!t.citywide && !names.includes(t.name)) names.push(t.name); }));
    names.sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return Object.fromEntries(names.map((n, i) => [n, TECH_PALETTE[i % TECH_PALETTE.length]]));
  }, [data]);

  const colorFor = (n) => {
    if (view === 'todos') return CITY_COLOR[n.city] || NEUTRAL;
    const list = n[view] || [];
    const own = list.find((t) => !t.citywide);
    if (own) return techColor[own.name] || NEUTRAL;
    return NEUTRAL;
  };

  // Inicializa o mapa uma vez
  useEffect(() => {
    const map = L.map(mapEl.current, { zoomControl: true, attributionControl: true, maxZoom: 16 }).setView([-24.15, -46.7], 10);
    // Base cinza clara da Esri (sem nomes de ruas), para os nomes dos bairros ficarem legíveis
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 16,
      attribution: 'Base: Esri, HERE, Garmin, OpenStreetMap · Limites municipais: IBGE',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    // Limites oficiais do IBGE
    CITIES.forEach(async (c) => {
      try {
        const r = await fetch(`https://servicodados.ibge.gov.br/api/v3/malhas/municipios/${c.ibge}?formato=application/vnd.geo%2Bjson&qualidade=maxima`);
        const gj = await r.json();
        L.geoJSON(gj, { style: { color: c.color, weight: 2.5, dashArray: '8 6', fillColor: c.color, fillOpacity: 0.05 }, interactive: false }).addTo(map).bringToBack();
      } catch { /* sem os limites o mapa continua funcionando */ }
    });

    const updateLabels = () => mapEl.current?.classList.toggle('bairro-labels-small', map.getZoom() < 12);
    map.on('zoomend', updateLabels);
    updateLabels();
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  // Desenha/atualiza os bairros
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer || !data) return;
    layer.clearLayers();
    markersRef.current.clear();

    const fmt = (list) => (list.length ? list.map((t) => `${t.name}${t.citywide ? ' (cidade toda)' : ''}${t.night ? ' 🌙' : ''}`).join(', ') : '<i>sem técnico</i>');
    data.neighborhoods.forEach((n) => {
      const color = colorFor(n);
      const m = L.circleMarker([n.latitude, n.longitude], {
        radius: 5, color: '#fff', weight: 1.5, fillColor: color, fillOpacity: 0.95,
      });
      m.bindTooltip(n.name, { permanent: true, direction: 'right', offset: [6, 0], className: 'bairro-tip', opacity: 1 });
      m.bindPopup(
        `<div style="min-width:180px"><strong>${n.name}</strong><br><span style="color:#64748b">${n.city}${n.participates ? '' : ' · fora da distribuição'}</span>` +
        `<hr style="margin:6px 0;border:0;border-top:1px solid #e2e8f0">` +
        `<div>🏍️ <b>Moto:</b> ${fmt(n.moto)}</div><div style="margin-top:3px">🚗 <b>Carro:</b> ${fmt(n.carro)}</div></div>`
      );
      m.addTo(layer);
      markersRef.current.set(n.id, m);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, view, techColor]);

  // Nomes sempre visíveis ou só ao aproximar
  useEffect(() => {
    mapEl.current?.classList.toggle('bairro-labels-off', !showNames);
  }, [showNames]);

  // Busca de bairro
  const results = useMemo(() => {
    const q = norm(query);
    if (!q || !data) return [];
    return data.neighborhoods.filter((n) => norm(n.name).includes(q)).slice(0, 8);
  }, [query, data]);

  const focusBairro = (n) => {
    const map = mapRef.current;
    const m = markersRef.current.get(n.id);
    if (!map || !m) return;
    map.setView([n.latitude, n.longitude], Math.max(map.getZoom(), 15));
    m.openPopup();
  };

  const legend = view === 'todos'
    ? CITIES.map((c) => ({ label: c.name, color: c.color }))
    : Object.entries(techColor)
        .filter(([name]) => (data?.neighborhoods || []).some((n) => n[view].some((t) => !t.citywide && t.name === name)))
        .map(([name, color]) => ({ label: name, color }))
        .concat([{ label: 'Só técnico de cidade toda / sem técnico', color: NEUTRAL }]);

  return (
    <div className="w-full space-y-3 pb-10">
      <style>{`
        .bairro-tip { background: rgba(255,255,255,.88); border: 0; box-shadow: none; padding: 0 3px; border-radius: 3px;
          font-size: 10px; font-weight: 600; color: #3f2330; white-space: nowrap; }
        .bairro-tip::before { display: none; }
        .bairro-labels-small .bairro-tip { font-size: 0; padding: 0; background: transparent; }
        .bairro-labels-off .bairro-tip { display: none; }
        .leaflet-container { font-family: inherit; }
      `}</style>

      <div className="flex flex-wrap items-end gap-3 bg-white rounded-2xl border border-slate-200 p-3 shadow-sm">
        <div className="relative flex-1 min-w-[220px]">
          <label className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1">Buscar bairro</label>
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Digite o nome do bairro…"
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:border-red-500"
            />
          </div>
          {results.length > 0 && (
            <ul className="absolute z-[1000] left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-64 overflow-auto text-sm">
              {results.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => { focusBairro(n); setQuery(''); }} className="w-full text-left px-3 py-1.5 hover:bg-red-50 flex items-center gap-2">
                    <MapPin size={12} className="text-red-600 shrink-0" />
                    <span className="font-semibold">{n.name}</span>
                    <span className="text-slate-400 text-xs">{n.city}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <label className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1">Data da escala</label>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm" />
        </div>

        <div>
          <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1">Visualização</span>
          <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-bold">
            {[['todos', 'Cidades', null], ['moto', 'Moto', Bike], ['carro', 'Carro', Car]].map(([id, label, Icon]) => (
              <button key={id} type="button" onClick={() => setView(id)}
                className={`px-3 py-2 flex items-center gap-1.5 ${view === id ? 'bg-red-600 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>
                {Icon && <Icon size={13} />}{label}
              </button>
            ))}
          </div>
        </div>

        <button type="button" onClick={() => setShowNames((v) => !v)}
          className={`px-3 py-2 rounded-lg border text-xs font-bold flex items-center gap-1.5 ${showNames ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-700 border-slate-300'}`}>
          <Tag size={13} /> Nomes dos bairros
        </button>
      </div>

      {error && (
        <div className="bg-red-50 text-red-700 text-xs p-3 rounded-xl border border-red-200 flex items-center gap-2">
          <AlertTriangle size={14} /> {error}
        </div>
      )}
      {data && !loading && data.workDate === date && !data.hasScale && (
        <div className="bg-amber-50 text-amber-800 text-xs p-3 rounded-xl border border-amber-200">
          Nenhuma escala salva no mapa para {date.split('-').reverse().join('/')}. Os bairros aparecem sem técnicos; escolha outra data para ver a divisão.
        </div>
      )}

      <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-sm bg-slate-100">
        <div ref={mapEl} className="w-full h-[68vh] min-h-[420px]" />
        {loading && (
          <div className="absolute inset-0 z-[500] grid place-items-center bg-white/60">
            <Loader2 className="animate-spin text-red-600" />
          </div>
        )}
        <div className="absolute left-3 bottom-6 z-[500] bg-white/95 rounded-xl border border-slate-200 shadow p-2.5 text-[11px] max-w-[260px]">
          <p className="font-extrabold text-slate-700 mb-1">
            {view === 'todos' ? 'Cidades atendidas' : `Técnicos de ${view === 'moto' ? 'moto' : 'carro'}`}
            {data ? ` · ${data.neighborhoods.length} bairros` : ''}
          </p>
          <ul className="space-y-0.5">
            {legend.map((l) => (
              <li key={l.label} className="flex items-center gap-1.5 text-slate-600">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: l.color }} />{l.label}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 pt-1.5 border-t border-slate-200 text-slate-400">Linha tracejada: divisa municipal (IBGE)</p>
        </div>
      </div>
    </div>
  );
}
