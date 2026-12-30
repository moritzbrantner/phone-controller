// Stage the browser entry points next to the game's wasm. No package install or network access.
// Games run this from a verified archive that holds only web/ and this file, so it stands alone.
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";

const source = new URL("../web/", import.meta.url);
const [game, out] = process.argv.slice(2);
if (!game || !out) {
  throw new Error("usage: node stage-split.mts GAME_WEB_DIR OUT_DIR");
}

async function stage(target: string, name: string, path: string | URL) {
  const code = stripTypeScriptTypes(await readFile(path, "utf8"));
  await writeFile(join(target, name + ".js"), code);
  return [...code.matchAll(/from\s+"\.\/([\w-]+)\.js"/g)].flatMap(([, module]) => module ?? []);
}

// Follow the imports from the game's own entry point, so a new module is never forgotten.
const staged = new Set(["split"]);
const pending = await stage(out, "split", join(game, "split.ts"));
for (const name of pending) {
  if (!staged.has(name)) {
    staged.add(name);
    pending.push(...(await stage(out, name, new URL(name + ".ts", source))));
  }
}
await copyFile(new URL("split-screen.css", source), join(out, "split-screen.css"));
await copyFile(join(game, "split.html"), join(out, "split.html"));
