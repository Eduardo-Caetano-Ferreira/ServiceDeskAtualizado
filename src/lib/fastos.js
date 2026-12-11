import { useEffect, useState } from 'react';

/**
 * Integração com a extensão "O.S. Rápido" (FastOS).
 * A extensão (content script em servicedesk.js) envia, via window.postMessage, os dados lidos
 * no atendimento do MK: { source: 'fastos', type: 'dados', payload: { maps, endereco, cliente, telefone, ... , t } }.
 * Sem a extensão instalada nada acontece: o campo do Maps continua manual.
 */
const MAX_AGE_MS = 60 * 60 * 1000; // dado do atendimento com mais de 1 h é ignorado

/** Nome do cliente da aba de O.S. selecionada (definido por useOsTabs): o dado puxado é o DESSE cliente. */
export const abaAtual = { cliente: '' };

export const normCliente = (s) =>
  String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

let store = { atual: null, all: {} }; // atual = cliente que estava na frente no MK; all = todos os vistos, por nome
const listeners = new Set();
let started = false;
const resolvidos = new Set();

function parse(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const maps = typeof payload.maps === 'string' ? payload.maps.trim() : '';
  const endereco = typeof payload.endereco === 'string' ? payload.endereco.trim() : '';
  if (!maps && !endereco) return null;
  const str = (k) => (typeof payload[k] === 'string' ? payload[k].trim() : '');
  return {
    maps,
    endereco,
    cliente: str('cliente'),
    telefone: str('telefone'),
    roteador: str('roteador'),
    onu: str('onu'),
    clienteDesde: str('clienteDesde'),
    quedas: typeof payload.quedas === 'string' ? payload.quedas.trim() : '',
    sinal: str('sinal'),
    relato: typeof payload.relato === 'string' ? payload.relato : '',
    t: Number(payload.t) || Date.now(),
  };
}

function accept(payload) {
  if (!payload || typeof payload !== 'object') return;
  // formato novo: { atual, clientes: { NOME: dados } }; formato antigo: os dados direto
  const atual = parse(payload.atual !== undefined ? payload.atual : payload);
  const all = {};
  for (const [k, v] of Object.entries(payload.clientes || {})) {
    const o = parse(v);
    if (o) all[normCliente(o.cliente || k)] = o;
  }
  if (atual && atual.cliente) all[normCliente(atual.cliente)] = atual;
  store = { atual, all };
  listeners.forEach((fn) => fn(store));
}

function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.origin !== window.location.origin) return;
    const d = ev.data;
    if (d && d.source === 'fastos' && d.type === 'dados') accept(d.payload);
    if (d && d.source === 'fastos' && d.type === 'resolvido') resolvidos.forEach((fn) => fn(d));
  });
  // pede o dado mais recente à extensão (se estiver instalada ela responde)
  window.postMessage({ source: 'servicedesk', type: 'pedir' }, window.location.origin);
}

/**
 * Dado da extensão para a aba de O.S. selecionada: se a aba já é de um cliente, o dado DELE;
 * se a aba ainda não tem cliente, o do atendimento que estava na frente no MK. Null se não houver / estiver velho.
 */
export function useFastOs() {
  const [st, setSt] = useState(store);
  useEffect(() => {
    start();
    const fn = (d) => setSt(d);
    listeners.add(fn);
    setSt(store);
    const iv = setInterval(() => window.postMessage({ source: 'servicedesk', type: 'pedir' }, window.location.origin), 5000);
    return () => { listeners.delete(fn); clearInterval(iv); };
  }, []);
  const data = abaAtual.cliente ? st.all[normCliente(abaAtual.cliente)] : st.atual;
  if (!data || Date.now() - data.t > MAX_AGE_MS) return null;
  return data;
}

/**
 * Miniatura do mapa (sem chave de API): só dá para incorporar links com o endereço/coordenada visível,
 * como a busca do Google Maps gerada pela extensão. Links curtos (maps.app.goo.gl) não permitem miniatura.
 */
export function mapsEmbedUrl(link) {
  const v = String(link || '').trim();
  if (!v) return '';
  let q = '';
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    if (!/(^|\.)google\.[a-z.]+$/i.test(u.hostname)) return '';
    q = u.searchParams.get('query') || u.searchParams.get('q') || '';
    if (!q) {
      const at = u.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
      if (at) q = `${at[1]},${at[2]}`;
      const place = u.pathname.match(/\/place\/([^/@]+)/);
      if (!q && place) q = decodeURIComponent(place[1].replace(/\+/g, ' '));
    }
  } catch {
    return '';
  }
  return q ? `https://www.google.com/maps?q=${encodeURIComponent(q)}&z=17&output=embed` : '';
}

/** Último link já aplicado automaticamente (para não voltar sozinho depois de limpar a O.S.). */
export const fastosAutoUsado = { link: '' };

/** Texto de busca (endereço ou coordenada) contido num link do Google Maps; '' se não houver. */
export function mapsQuery(link) {
  const v = String(link || '').trim();
  if (!v) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    if (!/(^|\.)google\.[a-z.]+$/i.test(u.hostname)) return '';
    const q = u.searchParams.get('query') || u.searchParams.get('q');
    if (q) return q;
    const at = u.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (at) return `${at[1]},${at[2]}`;
    const place = u.pathname.match(/\/place\/([^/@]+)/);
    if (place) return decodeURIComponent(place[1].replace(/\+/g, ' '));
  } catch { /* link inválido */ }
  return '';
}

const geoCache = new Map();
/**
 * Descobre a coordenada do endereço (OpenStreetMap/Nominatim) para o mapa já abrir com o pino no lugar,
 * sem o operador precisar clicar no endereço. Tenta o endereço completo e vai simplificando.
 * Devolve { lat, lng } ou null.
 */
export async function geocodeEndereco(q) {
  const text = String(q || '').trim();
  if (!text) return null;
  if (geoCache.has(text)) return geoCache.get(text);
  const m = text.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (m) return { lat: Number(m[1]), lng: Number(m[2]) };
  const parts = text.split(',').map((x) => x.trim()).filter(Boolean);
  const semCep = parts.filter((x) => !/^\d{5}-?\d{3}$/.test(x));
  const variantes = [text, semCep.join(', ')];
  if (semCep.length > 3) variantes.push([semCep[0], semCep[1], semCep[semCep.length - 1]].join(', '));
  if (semCep.length > 2) variantes.push([semCep[0], semCep[semCep.length - 1]].join(', '));
  let found = null;
  for (const v of [...new Set(variantes)]) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&accept-language=pt-BR&q=${encodeURIComponent(v)}`);
      if (!r.ok) continue;
      const arr = await r.json();
      if (arr && arr[0]) { found = { lat: Number(arr[0].lat), lng: Number(arr[0].lon) }; break; }
    } catch { /* sem rede: cai no mapa por busca */ }
  }
  if (found) geoCache.set(text, found); // falha (rede / limite do serviço) não fica gravada
  return found;
}

/** Miniatura (OpenStreetMap): pino já posicionado e nomes das ruas desenhados no mapa, sem precisar clicar. */
export const mapaPorCoordenada = ({ lat, lng }) => {
  const d = 0.0018;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${lng - d * 1.6},${lat - d},${lng + d * 1.6},${lat + d}&layer=mapnik&marker=${lat},${lng}`;
};

/** Texto do relato digitado no MK, sem o modelo (RELATO: / TELEFONE: / OPERADOR:). */
export function relatoLimpo(raw) {
  const t = String(raw || '').replace(/\r/g, '');
  const m = t.match(/RELATO:\s*([\s\S]*?)(?:\n\s*TELEFONE:|\n\s*OPERADOR:|$)/i);
  return (m ? m[1] : t).trim();
}

export const ehLinkCurto = (v) => /^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl\/maps)\//i.test(String(v || '').trim());

/**
 * Links curtos (maps.app.goo.gl) só podem ser abertos pela extensão: ela devolve o link final,
 * de onde sai a coordenada { lat, lng, nome } (ou null se não der / a extensão não estiver instalada).
 */
export function resolverLinkCurto(link) {
  start();
  const url = /^https?:\/\//i.test(link) ? link.trim() : `https://${String(link).trim()}`;
  const id = `r_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return new Promise((resolve) => {
    const fim = (v) => { resolvidos.delete(fn); clearTimeout(t); resolve(v); };
    const fn = (d) => {
      if (d.id !== id) return;
      const f = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(d.url || '');
      const nome = /\/place\/([^/@]+)/.exec(d.url || '');
      fim(f ? { lat: Number(f[1]), lng: Number(f[2]), nome: nome ? decodeURIComponent(nome[1].replace(/\+/g, ' ')) : '' } : null);
    };
    const t = setTimeout(() => fim(null), 8000);
    resolvidos.add(fn);
    window.postMessage({ source: 'servicedesk', type: 'resolver', url, id }, window.location.origin);
  });
}
