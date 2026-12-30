// The rules that keep this package small, layered and safe to embed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

type Manifest = {
  dependencies?: object;
  peerDependencies?: object;
  exports: Record<string, string>;
  devDependencies: Record<string, string>;
};
const manifest = JSON.parse(await readFile("package.json", "utf8")) as Manifest;
const modules = (await readdir("web")).filter((name) => name.endsWith(".ts"));
const imports = async (name: string) =>
  [...(await readFile(join("web", name), "utf8")).matchAll(/from\s+"([^"]+)"/g)].map(
    ([, target]) => target!,
  );

test("the package has no runtime dependencies and pins its tools exactly", () => {
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.peerDependencies, undefined);
  for (const [name, version] of Object.entries(manifest.devDependencies)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, name);
  }
});

test("every browser module imports only its siblings, by the name the browser will load", async () => {
  for (const name of modules) {
    for (const target of await imports(name)) {
      assert.match(target, /^\.\/[\w-]+\.js$/, name);
      assert.ok(modules.includes(target.slice(2).replace(/js$/, "ts")), `${name}: ${target}`);
    }
  }
});

test("the core imports only the core, so its rules stay testable without a browser", async () => {
  const project = JSON.parse(await readFile("web/tsconfig.core.json", "utf8")) as {
    files: string[];
  };
  for (const name of project.files) {
    for (const target of await imports(name)) {
      assert.ok(project.files.includes(target.slice(2).replace(/js$/, "ts")), `${name}: ${target}`);
    }
  }
});

test("every export points at a shipped file", async () => {
  const shipped = new Set(await readdir("web"));
  for (const path of Object.values(manifest.exports)) {
    assert.ok(shipped.has(path.replace("./web/", "")), path);
  }
});

test("each entry point stays within its compressed size budget", async () => {
  const budgets: Record<string, number> = {
    "phone-controller": 9000,
    "phone-choices": 4000,
    "split-screen": 11_200,
    "private-display": 340,
    pad: 2400,
  };
  const out = await mkdtemp(join(tmpdir(), "controller-size-"));
  try {
    for (const [name, budget] of Object.entries(budgets)) {
      const file = join(out, name + ".js");
      execFileSync("bun", ["build", `web/${name}.ts`, "--minify", "--outfile", file]);
      const size = gzipSync(await readFile(file), { level: 9 }).length;
      assert.ok(size <= budget, `${name} is ${size} bytes, over its budget of ${budget}`);
      assert.ok(size > budget * 0.75, `${name} is only ${size} bytes: lower its budget`);
    }
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
