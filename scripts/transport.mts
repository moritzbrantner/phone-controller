// Keep the standalone browser build usable offline without depending on the service's demo workspace.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const revision = "f4ca79b45effae10825603aaa969d70a0d74b0ca";
const files = {
  "web/session.ts": "7ca2c75d191aa309b5d17a67044fb5f670b3b9ffeffbf21d59f86d2bdd30f1b6",
  "web/session-setup.ts": "5f7de77d3f3964c83e93e5087367f00e1bcba21dec7161e2fe2cbbaa586876a5",
  "web/qr-code.ts": "886147d4d4b1d87c42e7a861ecf9160c5d9a284f2b96919f194e1244510271e4",
};
const checkout = process.argv[2];
for (const [file, digest] of Object.entries(files)) {
  const target = new URL("../" + file, import.meta.url);
  const bytes = checkout
    ? execFileSync("git", ["-C", checkout, "show", revision + ":" + file])
    : readFileSync(target);
  if (createHash("sha256").update(bytes).digest("hex") !== digest) {
    throw new Error("Transport pin mismatch in " + file);
  }
  if (checkout) {
    writeFileSync(target, bytes);
  }
}
