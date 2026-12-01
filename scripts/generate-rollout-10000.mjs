import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { rolloutVariant } from "./bucket.mjs";

const FLAG = "rollout-4";
const SHARES = [10, 50];
const TARGETING_KEYS = Array.from({ length: 10_000 }, (_, i) => `user-${String(i).padStart(5, "0")}`);

const vector = (targetingKey) => ({
  targetingKey,
  expect: Object.fromEntries(SHARES.map((share) => [String(share), rolloutVariant(FLAG, targetingKey, share)])),
});

// One vector per line keeps a regenerated file reviewable as a line diff.
const lines = TARGETING_KEYS.map((key) => `    ${JSON.stringify(vector(key))}`);
const text = `{\n  "flag": ${JSON.stringify(FLAG)},\n  "shares": ${JSON.stringify(SHARES)},\n  "vectors": [\n${lines.join(",\n")}\n  ]\n}\n`;
writeFileSync(join(import.meta.dirname, "..", "vectors", "rollout-10000.json"), text);
