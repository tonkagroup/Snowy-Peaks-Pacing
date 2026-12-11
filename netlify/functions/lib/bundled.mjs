// Finds the data files bundled with the deploy. Netlify bundles each function into one file, so this
// module may run from netlify/functions/ or netlify/functions/lib/; data/ sits at the repo root either way.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const BUNDLED_DIR = [path.resolve(here, "../../data"), path.resolve(here, "../../../data"), path.resolve(process.cwd(), "data")]
  .find((d) => fs.existsSync(path.join(d, "cancels.json"))) || path.resolve(process.cwd(), "data");

// Every function that returns park data calls this first. With no ASK_PASSCODE set, nothing is served:
// the data are private business figures, so a missing setting must lock the site, not open it.
export function passcodeError(req) {
  const want = process.env.ASK_PASSCODE;
  if (!want) return Response.json({ error: "The site has no passcode set yet (ASK_PASSCODE in Netlify)." }, { status: 503 });
  if (req.headers.get("x-ask-passcode") !== want) return Response.json({ error: "Wrong passcode" }, { status: 401 });
  return null;
}
