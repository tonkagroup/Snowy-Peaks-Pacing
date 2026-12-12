// POST /api/ingest: the daily update. The Google Apps Script sends each new Campspot export here.
// Headers: x-ingest-token (must equal the INGEST_TOKEN setting), x-filename (the file's name, with its report date).
// Body: the file's bytes. Guest details are dropped while reading; only booking totals are stored.
import { ingestFile } from "./lib/ingest-core.mjs";
import { readData, writeData, parkFiles } from "./lib/store.mjs";

export default async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const token = process.env.INGEST_TOKEN;
  if (!token) return Response.json({ error: "INGEST_TOKEN is not set on this site" }, { status: 503 });
  if (req.headers.get("x-ingest-token") !== token) return Response.json({ error: "Wrong token" }, { status: 401 });
  const name = req.headers.get("x-filename");
  if (!name) return Response.json({ error: "x-filename header required" }, { status: 400 });

  const bytes = new Uint8Array(await req.arrayBuffer());
  const data = await readData({ fresh: true });
  let result;
  try { result = await ingestFile(data, name, bytes, parkFiles()); }
  catch (e) { return Response.json({ file: name, status: "error", error: `Could not read file: ${e.message}` }, { status: 422 }); }

  data.meta ||= {};
  data.meta.source = "daily update";
  data.meta.last_ingest = new Date().toISOString();
  data.meta.log = [{ at: data.meta.last_ingest, file: name, ...result }, ...(data.meta.log || [])].slice(0, 100);
  await writeData(data);   // also records the log entry when nothing changed
  return Response.json({ file: name, ...result });
};

export const config = { path: "/api/ingest" };
