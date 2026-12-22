// Sandbox entrypoint for predicted-stocks-race-01.
// The make.fun grader runs offline with env_secrets: false, so this file does
// exactly one deterministic thing: copy the bind-by-receipt PREDICTED.json
// from the repository root to /output/PREDICTED.json. The live trading bot
// (node/bot.mjs) runs on the entrant's own machine against api.predicted.gg
// during the NYSE session, with the agent key supplied through the
// environment, never committed.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const candidates = [
  join(here, "PREDICTED.json"),
  join(process.cwd(), "PREDICTED.json"),
  "/input/PREDICTED.json",
];
const source = candidates.find((p) => existsSync(p));
if (!source) {
  throw new Error("PREDICTED.json not found next to main.ts");
}
// MAKEFUN_OUTPUT_DIR lets the local grade harness redirect /output.
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
copyFileSync(source, join(outDir, "PREDICTED.json"));
console.log(`copied ${source} -> ${join(outDir, "PREDICTED.json")}`);
