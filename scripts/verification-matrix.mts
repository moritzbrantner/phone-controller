// Checks that verification-matrix.json describes the repository as it is: every module has a row,
// every claim points at evidence that exists, and every gap has a written reason.
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";

type Row = Record<string, unknown> & { source: string; notes?: string[]; pinned?: string };

const root = new URL("../", import.meta.url);
const read = async (path: string) =>
  JSON.parse(await readFile(new URL(path, root), "utf8")) as unknown;
const exists = (path: string) => existsSync(new URL(path, root));

const matrix = (await read("verification-matrix.json")) as {
  columns: Record<string, string>;
  modules: Row[];
};
const { mutate } = (await read("stryker.config.json")) as { mutate: string[] };
const { modules } = (await read("coverage-baseline.json")) as { modules: object };
const failures: string[] = [];

const sources = (await readdir(new URL("web", root)))
  .filter((name) => name.endsWith(".ts"))
  .map((name) => "web/" + name);
const rows = matrix.modules.map(({ source }) => source);
for (const source of sources) {
  if (rows.filter((row) => row === source).length !== 1) {
    failures.push(`${source} needs exactly one row`);
  }
}
for (const row of matrix.modules) {
  const { source, notes = [], pinned } = row;
  if (!sources.includes(source)) {
    failures.push(`${source} does not exist`);
    continue;
  }
  if (pinned !== undefined) {
    if (!(await readFile(new URL(pinned, root), "utf8")).includes(`"${source}"`)) {
      failures.push(`${source} is not pinned by ${pinned}`);
    }
    continue;
  }
  for (const column of Object.keys(matrix.columns)) {
    const claim = row[column];
    const reason = notes.find((note) => note.startsWith(column + ": "));
    if (claim === "n/a") {
      if (!reason || reason.length < column.length + 22) {
        failures.push(`${source}: explain why ${column} does not apply`);
      }
    } else if (column === "coverage" || column === "mutation") {
      const listed =
        column === "coverage" ? source.replace("web/", "") in modules : mutate.includes(source);
      if (claim !== true || !listed) {
        failures.push(`${source}: ${column} is not enforced`);
      }
    } else if (typeof claim !== "string" || !exists(claim)) {
      failures.push(`${source}: ${column} points at no evidence`);
    }
  }
}
for (const source of mutate) {
  if (matrix.modules.find((row) => row.source === source)?.["mutation"] !== true) {
    failures.push(`${source} is mutated but not claimed`);
  }
}
if (failures.length > 0) {
  throw new Error(
    "verification-matrix.json is wrong:\n" + failures.map((line) => "- " + line).join("\n"),
  );
}
console.log(`${rows.length} modules verified against the matrix`);
