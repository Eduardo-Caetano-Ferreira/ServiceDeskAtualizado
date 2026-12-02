import { fetchMapData, mapErrorPayload } from "./_lib/mapSync.js";

export default async function handler(req: any, res: any) {
  res.setHeader("Content-Type", "application/json");
  if (req.method !== "GET") {
    return res.status(405).json({ error: "method", details: "Método não permitido." });
  }
  try {
    // Bairros mudam pouco: cache de 10 min no CDN deixa a abertura do mapa instantânea
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600");
    return res.status(200).json(await fetchMapData());
  } catch (err) {
    const { status, body } = mapErrorPayload(err);
    console.error("[map-data] falhou:", JSON.stringify(body));
    return res.status(status).json(body);
  }
}
