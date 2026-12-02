// Busca a escala diária direto da API (tRPC) do site ETECC Mapa, sem usar IA.
// API não oficial: se o formato mudar, o erro "map-format" avisa para usar o upload de imagem.

export type Technician = { name: string; region: string; city: string; obs: string };

// Ordem das cidades na tela Escala do site do mapa
const CITY_ORDER = ["Peruíbe", "Itanhaém", "Mongaguá", "Praia Grande"];

const MAP_BASE = (process.env.MAP_API_BASE || "https://etecc-map-ruyh3h2c.manus.space").replace(/\/$/, "");

export class MapSyncError extends Error {
  kind: "bad-date" | "map-http" | "map-format" | "map-network" | "empty";
  status: number;
  constructor(kind: MapSyncError["kind"], message: string, status = 502) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export function todayInSaoPaulo(): string {
  // en-CA formata como YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

async function loadRaw(workDate?: string) {
  const date = workDate || todayInSaoPaulo();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new MapSyncError("bad-date", "Data inválida. Use o formato AAAA-MM-DD.", 400);
  }

  const input = {
    "0": { json: { workDate: date } },
    "1": { json: null, meta: { values: ["undefined"] } },
    "2": { json: null, meta: { values: ["undefined"] } },
  };
  const url = `${MAP_BASE}/api/trpc/serviceScale.list,neighborhoods.list,neighborhoods.activity?batch=1&input=${encodeURIComponent(JSON.stringify(input))}`;

  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  } catch (e: any) {
    throw new MapSyncError("map-network", `Não foi possível acessar o site do mapa: ${e?.message || e}`);
  }
  if (!res.ok) throw new MapSyncError("map-http", `O site do mapa respondeu com erro ${res.status}.`);

  let scale: any[];
  let neighborhoods: any[];
  let activity: any[] = [];
  try {
    const body: any = await res.json();
    scale = body[0].result.data.json;
    neighborhoods = body[1].result.data.json;
    if (!Array.isArray(scale) || !Array.isArray(neighborhoods)) throw new Error("formato");
    // O histórico é opcional: se falhar, a sincronização segue sem "quem/quando".
    const act = body[2]?.result?.data?.json;
    if (Array.isArray(act)) activity = act;
  } catch {
    throw new MapSyncError("map-format", "O formato da API do mapa mudou. Use o upload de imagem (plano B).");
  }
  return { date, scale, neighborhoods, activity };
}

// Mesma ordem da tela Escala do mapa: cidades na ordem do site e, dentro de cada uma, a ordem da escala.
function sortScale(scale: any[]) {
  const cityRank = (c: string) => {
    const i = CITY_ORDER.indexOf(c);
    return i === -1 ? CITY_ORDER.length : i;
  };
  return [...scale].sort((a, b) => cityRank(a.city) - cityRank(b.city) || (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

// Bairros de cada técnico escalado (faixa de território ou cidade inteira)
function bairrosDoTecnico(s: any, neighborhoods: any[], territories: Map<number, { label: string; neighborhoods: string[] }>) {
  return s.distributionMode === "citywide"
    ? { label: "Cidade inteira", neighborhoods: allCityNeighborhoods(neighborhoods, s.city) }
    : territories.get(s.id);
}

export async function fetchScaleFromMap(workDate?: string) {
  const { date, scale, neighborhoods, activity } = await loadRaw(workDate);

  if (scale.length === 0) {
    throw new MapSyncError("empty", `Nenhuma escala salva no mapa para ${date}.`, 404);
  }

  const sorted = sortScale(scale);
  const territories = computeTerritories(sorted, neighborhoods);

  const moto: Technician[] = [];
  const car: Technician[] = [];
  const faixas: Record<string, string> = {};
  for (const s of sorted) {
    const obs = [s.serviceHours === "night" ? "NOTURNO" : "", String(s.note ?? "").trim()].filter(Boolean).join(" · ");
    const name = String(s.technicianName ?? "").trim();
    if (!name) continue;
    // "Toda a cidade" atende todos os bairros da cidade (inclusive os fora da distribuição por faixas)
    const terr = bairrosDoTecnico(s, neighborhoods, territories);
    const item: Technician = {
      name,
      region: (terr?.neighborhoods ?? []).join(" · "),
      city: String(s.city ?? "").trim(),
      obs,
    };
    if (terr) faixas[name] = `${terr.label} (${terr.neighborhoods.length} bairros)`;
    (s.vehicle === "moto" ? moto : car).push(item);
  }

  const change = latestRelevantChange(activity, date);
  const fingerprint = hashString(JSON.stringify({ moto, car, date }));

  return { moto, car, faixas, workDate: date, source: "mapa-etecc", fingerprint, change };
}


// Dados para o mapa do Service Desk: todos os bairros com coordenadas e os técnicos escalados em cada um.
export async function fetchMapData(workDate?: string) {
  const { date, scale, neighborhoods, activity } = await loadRaw(workDate);
  const sorted = sortScale(scale);
  const territories = computeTerritories(sorted, neighborhoods);

  type Assigned = { name: string; citywide: boolean; night: boolean };
  const byKey = new Map<string, { moto: Assigned[]; carro: Assigned[] }>();
  for (const s of sorted) {
    const name = String(s.technicianName ?? "").trim();
    const terr = bairrosDoTecnico(s, neighborhoods, territories);
    if (!name || !terr) continue;
    const vehicle: "moto" | "carro" = s.vehicle === "moto" ? "moto" : "carro";
    for (const b of terr.neighborhoods) {
      const key = `${s.city}|${b}`;
      const cell = byKey.get(key) ?? { moto: [], carro: [] };
      cell[vehicle].push({ name, citywide: s.distributionMode === "citywide", night: s.serviceHours === "night" });
      byKey.set(key, cell);
    }
  }

  return {
    workDate: date,
    cityOrder: CITY_ORDER,
    hasScale: scale.length > 0,
    change: latestRelevantChange(activity, date),
    neighborhoods: neighborhoods
      .filter((n) => typeof n.latitude === "number" && typeof n.longitude === "number")
      .map((n) => ({
        id: n.id,
        name: n.name,
        city: n.city,
        latitude: n.latitude,
        longitude: n.longitude,
        certainty: n.certainty,
        participates: !!n.participatesInDistribution,
        moto: byKey.get(`${n.city}|${n.name}`)?.moto ?? [],
        carro: byKey.get(`${n.city}|${n.name}`)?.carro ?? [],
      })),
  };
}

// Última alteração no mapa que pode mudar a escala de hoje: salvar a escala do dia ou mexer
// em bairros/técnicos. Modelos de escala padrão e vendedores PAP não entram.
function latestRelevantChange(activity: any[], date: string) {
  const ignored = new Set(["scale_template_created", "scale_template_deleted", "vendor_created", "vendor_deleted"]);
  const relevant = activity
    .filter((a) => (a.action === "scale_saved" ? a.neighborhoodName === `Escala ${date}` : !ignored.has(a.action)))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const a = relevant[0];
  if (!a) return null;
  return {
    id: a.id,
    at: a.createdAt as string,
    by: (a.actorName as string) || null,
    action: a.action as string,
    target: (a.neighborhoodName as string) || null,
  };
}

function hashString(str: string) {
  // FNV-1a 32 bits: basta para detectar mudança de conteúdo
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

// ---------------------------------------------------------------------------
// Divisão de território — port fiel do cálculo que o site do mapa faz no navegador.
// Por cidade e por tipo de veículo, os bairros que participam da distribuição são
// projetados no eixo principal (PCA, sentido sudoeste → nordeste) e cortados em N
// faixas de largura igual, onde N = técnicos "territory" daquele veículo/cidade,
// na ordem de sortOrder. Técnicos "citywide" atendem a cidade inteira.
// ---------------------------------------------------------------------------
type Nb = { name: string; city: string; latitude: number; longitude: number; participatesInDistribution: boolean };

function principalAxis(pts: Nb[]) {
  if (pts.length < 2) return { x: 1, y: 1 };
  const mx = pts.reduce((a, p) => a + p.longitude, 0) / pts.length;
  const my = pts.reduce((a, p) => a + p.latitude, 0) / pts.length;
  const k = Math.cos((my * Math.PI) / 180);
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) {
    const dx = (p.longitude - mx) * k;
    const dy = p.latitude - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const x = Math.abs(Math.cos(ang));
  const y = Math.abs(Math.sin(ang));
  const n = Math.hypot(x, y) || 1;
  return { x: x / n, y: y / n };
}

function project(p: Nb, c: { latitude: number; longitude: number }, a: { x: number; y: number }) {
  const k = Math.cos((c.latitude * Math.PI) / 180);
  return (p.longitude - c.longitude) * k * a.x + (p.latitude - c.latitude) * a.y;
}

function bandLabel(i: number, n: number) {
  if (n === 1) return "Cidade inteira";
  if (n === 2) return i === 0 ? "Região sudoeste" : "Região nordeste";
  if (n === 3) return ["Região sudoeste", "Região central", "Região nordeste"][i] ?? `Faixa ${i + 1}`;
  if (n === 4) return ["Sudoeste", "Centro-sudoeste", "Centro-nordeste", "Nordeste"][i] ?? `Faixa ${i + 1}`;
  return `Faixa ${i + 1} de ${n} (SO → NE)`;
}

// Todos os bairros da cidade (inclusive fora da distribuição), do sudoeste ao nordeste,
// usando o mesmo centro e eixo (calculados só com os bairros da distribuição) que o site.
function allCityNeighborhoods(neighborhoods: any[], city: string): string[] {
  const all: Nb[] = neighborhoods.filter((n) => n.city === city && typeof n.latitude === "number" && typeof n.longitude === "number");
  const part = all.filter((n) => n.participatesInDistribution);
  if (part.length === 0) return all.map((n) => n.name).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const center = {
    latitude: part.reduce((a, p) => a + p.latitude, 0) / part.length,
    longitude: part.reduce((a, p) => a + p.longitude, 0) / part.length,
  };
  const axis = principalAxis(part);
  return all
    .map((n) => ({ name: n.name, v: project(n, center, axis) }))
    .sort((a, b) => a.v - b.v)
    .map((x) => x.name);
}

function computeTerritories(scale: any[], neighborhoods: any[]) {
  const result = new Map<number, { label: string; neighborhoods: string[] }>();
  const nbs: Nb[] = neighborhoods.filter((n) => typeof n.latitude === "number" && typeof n.longitude === "number");
  const cities = [...new Set(scale.map((s) => s.city))];

  for (const city of cities) {
    const part = nbs.filter((n) => n.city === city && n.participatesInDistribution);
    for (const vehicle of ["moto", "carro"]) {
      const techs = scale.filter((s) => s.city === city && s.vehicle === vehicle && s.distributionMode === "territory");
      if (techs.length === 0) continue;
      if (part.length === 0) {
        techs.forEach((t) => result.set(t.id, { label: bandLabel(0, techs.length), neighborhoods: [] }));
        continue;
      }
      const center = {
        latitude: part.reduce((a, p) => a + p.latitude, 0) / part.length,
        longitude: part.reduce((a, p) => a + p.longitude, 0) / part.length,
      };
      const axis = principalAxis(part);
      const proj = part.map((p) => project(p, center, axis));
      const min = Math.min(...proj);
      const max = Math.max(...proj);
      const step = max > min ? (max - min) / techs.length : 1;
      const cuts = Array.from({ length: techs.length - 1 }, (_, i) => min + step * (i + 1));
      const buckets: { name: string; v: number }[][] = techs.map(() => []);
      part.forEach((p, i) => {
        let idx = 0;
        for (const c of cuts) if (proj[i] >= c) idx++;
        buckets[Math.min(idx, techs.length - 1)].push({ name: p.name, v: proj[i] });
      });
      techs.forEach((t, i) =>
        result.set(t.id, { label: bandLabel(i, techs.length), neighborhoods: buckets[i].sort((a, b) => a.v - b.v).map((x) => x.name) })
      );
    }
  }
  return result;
}

export function mapErrorPayload(err: any) {
  if (err instanceof MapSyncError) {
    return { status: err.status, body: { error: err.kind, kind: err.kind, details: err.message } };
  }
  return { status: 500, body: { error: "unknown", kind: "map-network", details: err?.message || "Erro inesperado." } };
}
