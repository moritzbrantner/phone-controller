// Measures which source the tests execute and holds each module to its recorded share.
//   node scripts/coverage.mts          run the unit and Chromium suites, then compare
//   node scripts/coverage.mts report   compare an existing recording
//   node scripts/coverage.mts update   rewrite coverage-baseline.json from the recording
// Node and Chromium both report V8 block ranges against position-preserving type stripping, so one
// offset means the same character in the source file whichever suite executed it.
import { spawnSync } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { basename, join } from "node:path";

const root = new URL("../", import.meta.url);
const recording = "coverage/v8";
const baselineFile = "coverage-baseline.json";
/** Owned and tested by multiplayer-setup-service. The copies here are pinned by digest. */
const pinned = new Set(["session.ts", "session-setup.ts", "qr-code.ts"]);

type Range = { startOffset: number; endOffset: number; count: number };
type Script = {
  url: string;
  functions: { functionName: string; ranges: Range[]; isBlockCoverage: boolean }[];
};
type Baseline = {
  metric: "lines";
  tolerancePercentagePoints: number;
  modules: Record<string, { percent: number; lines: number }>;
};

function run(command: string, args: string[], env: Record<string, string>) {
  const { status } = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (status !== 0) {
    throw new Error(`${command} ${args[0]} failed`);
  }
}

async function record() {
  await rm(new URL(recording, root), { recursive: true, force: true });
  await mkdir(new URL(recording, root), { recursive: true });
  const loader = ["--import", "./scripts/resolve-ts.mts", "--test"];
  run("node", [...loader, "tests/*.test.ts"], { NODE_V8_COVERAGE: recording });
  run("node_modules/.bin/playwright", ["test", "--project=chromium"], { COVERAGE_DIR: recording });
}

/** Marks what one process executed. Inner ranges come later and refine the outer ones. */
function executed(script: Script, length: number) {
  const hit = new Uint8Array(length);
  // Functions are listed by position, not nesting. Longer ranges must be painted first.
  const ranges = script.functions
    .flatMap((entry) => entry.ranges)
    .toSorted((a, b) => b.endOffset - b.startOffset - (a.endOffset - a.startOffset));
  for (const { startOffset, endOffset, count } of ranges) {
    hit.fill(count > 0 ? 1 : 0, startOffset, endOffset);
  }
  return hit;
}

/** Lines that hold code once types and comments are gone. Lone brackets are not evidence. */
function codeLines(source: string) {
  const code = stripTypeScriptTypes(source)
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(/^(\s*)\/\/.*$/gm, (comment) => " ".repeat(comment.length));
  const lines: { number: number; start: number; end: number }[] = [];
  let start = 0;
  for (const [index, line] of code.split("\n").entries()) {
    if (/\w/.test(line) && !/^\s*(import|export) (type )?[{*]/.test(line)) {
      const first = start + line.search(/\S/);
      lines.push({ number: index + 1, start: first, end: start + line.trimEnd().length });
    }
    start += line.length + 1;
  }
  return lines;
}

async function measure() {
  const files = await readdir(new URL("web", root));
  const modules = files.filter((name) => name.endsWith(".ts") && !pinned.has(name)).toSorted();
  const sources = new Map<string, { source: string; hit: Uint8Array }>();
  for (const name of modules) {
    const source = await readFile(new URL("web/" + name, root), "utf8");
    sources.set(name, { source, hit: new Uint8Array(source.length) });
  }
  const recordings = await readdir(new URL(recording, root)).catch(() => {
    throw new Error("No recording. Run `bun run coverage` first.");
  });
  for (const file of recordings) {
    const text = await readFile(new URL(join(recording, file), root), "utf8");
    const { result } = JSON.parse(text) as { result: Script[] };
    for (const script of result) {
      const path = /\/web\/([\w-]+)\.[jt]s$/.exec(script.url)?.[1];
      const module = path && sources.get(path + ".ts");
      if (module) {
        for (const [offset, value] of executed(script, module.source.length).entries()) {
          module.hit[offset] ||= value;
        }
      }
    }
  }
  return [...sources].map(([name, { source, hit }]) => {
    const lines = codeLines(source);
    // A line counts only when all of it ran, so an untaken branch on a busy line still shows.
    const missed = lines.filter(({ start, end }) => hit.subarray(start, end).includes(0));
    const percent = lines.length === 0 ? 100 : 100 * (1 - missed.length / lines.length);
    return {
      name,
      lines: lines.length,
      percent: Math.floor(percent * 100) / 100,
      missed: missed.map(({ number }) => number),
    };
  });
}

const mode = process.argv[2] ?? "run";
if (mode === "run") {
  await record();
}
const measured = await measure();
const text = await readFile(new URL(baselineFile, root), "utf8").catch(() => undefined);
const baseline = text === undefined ? undefined : (JSON.parse(text) as Baseline);

if (mode === "update") {
  const modules = Object.fromEntries(
    measured.map(({ name, percent, lines }) => [name, { percent, lines }]),
  );
  const next: Baseline = {
    metric: "lines",
    tolerancePercentagePoints: baseline?.tolerancePercentagePoints ?? 1,
    modules,
  };
  await writeFile(new URL(baselineFile, root), JSON.stringify(next, null, 2) + "\n");
}

const failures: string[] = [];
const rows = measured.map(({ name, lines, percent, missed }) => {
  const recorded = baseline?.modules[name];
  if (mode !== "update") {
    const floor = (recorded?.percent ?? Infinity) - (baseline?.tolerancePercentagePoints ?? 0);
    if (!recorded) {
      failures.push(`${name} has no recorded baseline`);
    } else if (percent < floor) {
      failures.push(`${name} fell from ${recorded.percent}% to ${percent}%`);
    }
  }
  return `| ${name} | ${lines} | ${percent.toFixed(2)} | ${recorded?.percent.toFixed(2) ?? "new"} | ${missed.join(", ")} |`;
});
for (const name of Object.keys(baseline?.modules ?? {})) {
  if (mode !== "update" && !measured.some((module) => module.name === name)) {
    failures.push(`${name} is recorded but no longer exists`);
  }
}
const report = [
  "| Module | Code lines | Covered % | Baseline % | Lines with unexecuted code |",
  "| --- | ---: | ---: | ---: | --- |",
  ...rows,
].join("\n");
await writeFile(new URL("coverage/report.md", root), report + "\n");
console.log(report);
if (failures.length > 0) {
  throw new Error(
    `Coverage gate failed (${basename(baselineFile)}):\n` +
      failures.map((line) => "- " + line).join("\n"),
  );
}
