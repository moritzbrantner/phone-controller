import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("the staged game resolves the complete browser module graph without a bundler", async () => {
  const temp = await mkdtemp(join(tmpdir(), "controller-"));
  const out = join(temp, "out");
  try {
    await mkdir(out);
    await writeFile(join(temp, "split.html"), "<title>Trial</title>");
    await writeFile(join(temp, "split.ts"), 'export { splitScreen } from "./split-screen.js";');
    execFileSync("node", ["scripts/stage-split.mts", temp, out]);
    execFileSync(
      "node",
      ["--input-type=module", "-e", 'import { splitScreen } from "./split.js";'],
      { cwd: out },
    );
    assert.match(await readFile(join(out, "split-screen.css"), "utf8"), /\.pad/);
    assert.equal(await readFile(join(out, "split.html"), "utf8"), "<title>Trial</title>");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
