import { fetchMapData, mapErrorPayload } from "./_lib/mapSync.js";

export default async function handler(req: any, res: any) {
  res.setHeader("Content-Type", "application/json");
  if (req.method !== "GET") {
    return res.status(405).json({ error: "method", details: "Método não permitido." });
  }
  try {
    const date = typeof req.query?.date === "string" ? req.query.date : undefined;
    return res.status(200).json(await fetchMapData(date));
  } catch (err) {
    const { status, body } = mapErrorPayload(err);
    console.error("[map-data] falhou:", JSON.stringify(body));
    return res.status(status).json(body);
  }
}
