import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const readJson = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));

const TABLES = [
  { path: "vectors/path-ids.json", label: "satee-flags-v1:" },
  { path: "vectors/public-path-ids.json", label: "satee-public-flags-v1:" },
];

// shasum is Perl's Digest::SHA, a SHA-256 written apart from the OpenSSL code behind node:crypto, which check.mjs uses.
const sha256Hex = (text) => execFileSync("shasum", ["-a", "256"], { input: text }).toString().split(" ")[0];

const mismatches = [];
let vectors = 0;
for (const { path, label } of TABLES) {
  for (const vector of readJson(path).vectors) {
    vectors++;
    const pathId = sha256Hex(label + vector.body).slice(0, 32);
    if (vector.pathId !== pathId) mismatches.push(`${path} ${vector.body}: shasum gives ${pathId}, the data says ${vector.pathId}`);
  }
}

if (mismatches.length > 0) {
  console.error(mismatches.join("\n"));
  process.exit(1);
}
console.log(`shasum agrees with the path ID vectors on all ${vectors} bodies.`);
