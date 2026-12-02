import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { doc, onSnapshot } from 'firebase/firestore';
import { Search, Loader2, Bike, Car, MapPin, AlertTriangle, Tag, Clock } from 'lucide-react';
import { db } from '../lib/firebase';
import { formatMapChange } from '../lib/useMapAutoSync';

// Códigos IBGE dos municípios atendidos
const CITIES = [
  { name: 'Peruíbe', ibge: '3537800', color: '#a34f68', center: [-24.3208, -47.0021] },
  { name: 'Itanhaém', ibge: '3522109', color: '#d98a1d', center: [-24.1835, -46.7886] },
  { name: 'Mongaguá', ibge: '3531100', color: '#2f7f9e', center: [-24.0921, -46.6207] },
  { name: 'Praia Grande', ibge: '3541000', color: '#4f8a4b', center: [-24.0057, -46.4024] },
];
const CITY_COLOR = Object.fromEntries(CITIES.map((c) => [c.name, c.color]));
const TECH_PALETTE = ['#c4213f', '#2563eb', '#0d9488', '#d97706', '#6d3fe0', '#db2777', '#4d7c0f', '#0e7490', '#b45309', '#7c3aed', '#be123c', '#047857'];
const NEUTRAL = '#64748b';
const LABEL_MIN_ZOOM = 11; // abaixo disso os nomes só poluem e pesam
const LABEL_MAX = 220; // limite de nomes desenhados ao mesmo tempo
const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Palavras genéricas que as escalas costumam abreviar ("Jardim Jamaica" x "Jamaica - Praia")
const GENERIC = new Set(['jardim', 'balneario', 'vila', 'parque', 'cidade', 'nucleo', 'estancia', 'chacara', 'chacaras', 'conjunto', 'residencial', 'recanto', 'bairro', 'de', 'da', 'do', 'dos', 'das']);
const words = (s) => norm(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

// Quem atende cada bairro, a partir da rota diária publicada no Service Desk (techniciansList/current).
// Aceita o nome exato do bairro (rota do mapa) ou abreviado (rota lida da imagem).
function buildAssignments(route, bairros) {
  const result = new Map(); // id -> { moto: [...], carro: [...] }
  const unmatched = new Set();
  if (!route || !bairros.length) return { result, unmatched: [] };

  const byCity = {};
  bairros.forEach((b) => { (byCity[b.cityKey] ||= []).push({ ...b, words: words(b.name) }); });

  [['moto', route.moto], ['carro', route.car]].forEach(([vehicle, list]) => {
    (list || []).forEach((t) => {
      const cityKey = norm(t.city);
      const pool = byCity[cityKey] || [];
      const region = norm(t.region);
      const all = region.includes('todas as regioes') || region.includes('cidade inteira');
      const mine = new Map();
      if (all) {
        pool.forEach((b) => mine.set(b.id, b));
      } else {
        (t.region || '').split(/ · |;|\n/).map((x) => x.trim()).filter(Boolean).forEach((token) => {
          const key = norm(token);
          let hits = pool.filter((b) => b.key === key);
          if (!hits.length) {
            const w = words(token);
            const core = w.filter((x) => !GENERIC.has(x));
            const need = core.length ? core : w;
            hits = need.length ? pool.filter((b) => need.every((x) => b.words.includes(x))) : [];
          }
          if (!hits.length) unmatched.add(`${token} (${t.city})`);
          hits.forEach((b) => mine.set(b.id, b));
        });
      }
      const citywide = all || (mine.size > 0 && mine.size >= pool.length);
      const night = /noturn/i.test(t.obs || '');
      mine.forEach((b) => {
        const cell = result.get(b.id) || { moto: [], carro: [] };
        cell[vehicle].push({ name: t.name, citywide, night });
        result.set(b.id, cell);
      });
    });
  });
  return { result, unmatched: [...unmatched] };
}

export function MapaBairros() {
  const mapEl = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef(new Map()); // id -> circleMarker
  const labeledRef = useRef(new Set()); // ids com nome desenhado no momento
  const stateRef = useRef({}); // valores atuais lidos pelos eventos do mapa (evita recriar tudo)

  const [view, setView] = useState('todos'); // todos | moto | carro
  const [showNames, setShowNames] = useState(true);
  const [query, setQuery] = useState('');
  const [bairros, setBairros] = useState(null);
  const [route, setRoute] = useState(undefined); // undefined = carregando
  const [error, setError] = useState(null);

  // Bairros (coordenadas) — mudam raramente, então uma carga só
  useEffect(() => {
    let stop = false;
    fetch('/api/map-data')
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.details || 'Não foi possível carregar os bairros.');
        if (!stop) setBairros(j.neighborhoods.map((n) => ({ ...n, key: norm(n.name), cityKey: norm(n.city) })));
      })
      .catch((e) => { if (!stop) setError(e.message); });
    return () => { stop = true; };
  }, []);

  // Rota diária do momento (a mesma de "Técnicos da região"), ao vivo
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'techniciansList', 'current'),
      (snap) => setRoute(snap.exists() ? snap.data() : null),
      () => setRoute(null)
    );
    return () => unsub();
  }, []);

  const { result: assignments, unmatched } = useMemo(() => buildAssignments(route, bairros || []), [route, bairros]);

  const techColor = useMemo(() => {
    const names = new Set();
    assignments.forEach((cell) => [...cell.moto, ...cell.carro].forEach((t) => { if (!t.citywide) names.add(t.name); }));
    const sorted = [...names].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return Object.fromEntries(sorted.map((n, i) => [n, TECH_PALETTE[i % TECH_PALETTE.length]]));
  }, [assignments]);

  const colorFor = (n) => {
    if (view === 'todos') return CITY_COLOR[n.city] || NEUTRAL;
    const own = (assignments.get(n.id)?.[view] || []).find((t) => !t.citywide);
    return own ? techColor[own.name] || NEUTRAL : NEUTRAL;
  };

  // Mantém o que os eventos do mapa precisam, sem recriar nada
  stateRef.current = { assignments, showNames };

  // --- Mapa: criado uma vez, desenhado em canvas (bem mais leve que centenas de elementos DOM) ---
  useEffect(() => {
    const map = L.map(mapEl.current, {
      preferCanvas: true,
      maxZoom: 16,
      zoomSnap: 0.5,
      wheelDebounceTime: 60,
    }).setView([-24.15, -46.7], 10);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 16,
      updateWhenIdle: true,
      keepBuffer: 2,
      attribution: 'Base: Esri, HERE, Garmin, OpenStreetMap · Limites municipais: IBGE',
    }).addTo(map);
    mapRef.current = map;

    // Nome de cada cidade (visível quando afastado)
    CITIES.forEach((c) => {
      L.marker(c.center, {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({ className: 'city-label', html: `<span style="color:${c.color}">${c.name}</span>`, iconSize: [0, 0] }),
      }).addTo(map);
    });

    // Limites oficiais do IBGE (guardados no navegador para não baixar de novo)
    CITIES.forEach(async (c) => {
      const cacheKey = `ibge_malha_${c.ibge}`;
      let gj = null;
      try { gj = JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch { /* sem cache */ }
      try {
        if (!gj) {
          const r = await fetch(`https://servicodados.ibge.gov.br/api/v3/malhas/municipios/${c.ibge}?formato=application/vnd.geo%2Bjson&qualidade=maxima`);
          gj = await r.json();
          try { localStorage.setItem(cacheKey, JSON.stringify(gj)); } catch { /* cheio: segue sem cache */ }
        }
        if (mapRef.current) {
          L.geoJSON(gj, { style: { color: c.color, weight: 2.5, dashArray: '8 6', fillColor: c.color, fillOpacity: 0.05 }, interactive: false }).addTo(map).bringToBack();
        }
      } catch { /* sem os limites o mapa continua funcionando */ }
    });

    return () => { map.remove(); mapRef.current = null; markersRef.current.clear(); labeledRef.current.clear(); };
  }, []);

  // Pontos dos bairros: criados uma única vez quando os dados chegam
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !bairros) return;
    const group = L.layerGroup().addTo(map);
    bairros.forEach((n) => {
      const m = L.circleMarker([n.latitude, n.longitude], { radius: 5, color: '#fff', weight: 1.5, fillOpacity: 0.95, fillColor: NEUTRAL });
      // O conteúdo do balão só é montado no clique
      m.bindPopup(() => {
        const cell = stateRef.current.assignments.get(n.id) || { moto: [], carro: [] };
        const fmt = (list) => (list.length
          ? list.map((t) => `${esc(t.name)}${t.citywide ? ' (cidade toda)' : ''}${t.night ? ' 🌙' : ''}`).join(', ')
          : '<i>sem técnico na rota</i>');
        return `<div style="min-width:180px"><strong>${esc(n.name)}</strong><br><span style="color:#64748b">${esc(n.city)}${n.participates ? '' : ' · fora da distribuição'}</span>` +
          `<hr style="margin:6px 0;border:0;border-top:1px solid #e2e8f0">` +
          `<div>🏍️ <b>Moto:</b> ${fmt(cell.moto)}</div><div style="margin-top:3px">🚗 <b>Carro:</b> ${fmt(cell.carro)}</div></div>`;
      });
      m.addTo(group);
      markersRef.current.set(n.id, m);
    });
    return () => { group.remove(); markersRef.current.clear(); labeledRef.current.clear(); };
  }, [bairros]);

  // Cores: só troca o estilo dos pontos já existentes
  useEffect(() => {
    if (!bairros) return;
    bairros.forEach((n) => markersRef.current.get(n.id)?.setStyle({ fillColor: colorFor(n) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bairros, assignments, view, techColor]);

  // Nomes: só dos bairros que estão na tela e só com o mapa aproximado
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !bairros) return;
    let timer = null;

    const refresh = () => {
      const labeled = labeledRef.current;
      const clear = () => { labeled.forEach((id) => markersRef.current.get(id)?.unbindTooltip()); labeled.clear(); };
      if (!stateRef.current.showNames || map.getZoom() < LABEL_MIN_ZOOM) return clear();

      const bounds = map.getBounds().pad(0.05);
      const want = new Set();
      for (const n of bairros) {
        if (want.size >= LABEL_MAX) break;
        if (bounds.contains([n.latitude, n.longitude])) want.add(n.id);
      }
      labeled.forEach((id) => { if (!want.has(id)) { markersRef.current.get(id)?.unbindTooltip(); labeled.delete(id); } });
      const byId = new Map(bairros.map((n) => [n.id, n]));
      want.forEach((id) => {
        if (labeled.has(id)) return;
        markersRef.current.get(id)?.bindTooltip(byId.get(id).name, { permanent: true, direction: 'right', offset: [6, 0], className: 'bairro-tip', opacity: 1 });
        labeled.add(id);
      });
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(refresh, 150); };

    map.on('moveend zoomend', schedule);
    refresh();
    return () => { clearTimeout(timer); map.off('moveend zoomend', schedule); };
  }, [bairros, showNames]);

  // Busca de bairro
  const results = useMemo(() => {
    const q = norm(query);
    if (!q || !bairros) return [];
    return bairros.filter((n) => n.key.includes(q)).slice(0, 8);
  }, [query, bairros]);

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
        .filter(([name]) => [...assignments.values()].some((cell) => cell[view].some((t) => !t.citywide && t.name === name)))
        .map(([name, color]) => ({ label: name, color }))
        .concat([{ label: 'Só técnico de cidade toda / sem técnico', color: NEUTRAL }]);

  const routeEmpty = route === null || (route && !(route.moto?.length || route.car?.length));
  const updated = route?.updatedAt ? new Date(route.updatedAt) : null;
  const mapChange = route ? formatMapChange(route.mapChangedAt, route.mapChangedBy) : null;
  const loading = !bairros && !error;

  return (
    <div className="w-full space-y-3 pb-10">
      <style>{`
        .bairro-tip { background: rgba(255,255,255,.88); border: 0; box-shadow: none; padding: 0 3px; border-radius: 3px;
          font-size: 10px; font-weight: 600; color: #3f2330; white-space: nowrap; }
        .bairro-tip::before { display: none; }
        .city-label span { position: absolute; transform: translate(-50%, -50%); font-size: 13px; font-weight: 800; letter-spacing: .04em;
          text-transform: uppercase; text-shadow: 0 0 3px #fff, 0 0 3px #fff, 0 0 3px #fff; white-space: nowrap; pointer-events: none; }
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

      {route && !routeEmpty && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
          <span className="font-extrabold text-emerald-800 flex items-center gap-1"><Clock size={12} /> Rota diária do momento</span>
          {updated && !isNaN(updated) && (
            <span>Atualizada em {updated.toLocaleDateString('pt-BR')} às {updated.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
          )}
          {route.source === 'mapa' && <span>Origem: mapa ETECC{mapChange ? ` · alterada em ${mapChange}` : ''}</span>}
          {route.source === 'imagem' && <span>Origem: imagem enviada</span>}
          {unmatched.length > 0 && (
            <span className="text-amber-700" title={unmatched.join(', ')}>
              {unmatched.length} nome{unmatched.length > 1 ? 's' : ''} da rota sem bairro correspondente no mapa
            </span>
          )}
        </div>
      )}
      {error && (
        <div className="bg-red-50 text-red-700 text-xs p-3 rounded-xl border border-red-200 flex items-center gap-2">
          <AlertTriangle size={14} /> {error}
        </div>
      )}
      {route !== undefined && routeEmpty && (
        <div className="bg-amber-50 text-amber-800 text-xs p-3 rounded-xl border border-amber-200">
          Nenhuma rota diária carregada. Os bairros aparecem sem técnicos; atualize a rota em &quot;Atualizar Rota&quot;.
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
            {bairros ? ` · ${bairros.length} bairros` : ''}
          </p>
          <ul className="space-y-0.5">
            {legend.map((l) => (
              <li key={l.label} className="flex items-center gap-1.5 text-slate-600">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: l.color }} />{l.label}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 pt-1.5 border-t border-slate-200 text-slate-400">
            Linha tracejada: divisa municipal (IBGE). Aproxime o mapa para ver os nomes dos bairros.
          </p>
        </div>
      </div>
    </div>
  );
}
