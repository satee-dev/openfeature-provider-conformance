import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";

const root = join(import.meta.dirname, "..");
const errors = [];
const fail = (where, message) => errors.push(`${where}: ${message}`);
const readJson = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true });

function validate(dataPath, schemaPath) {
  const data = readJson(dataPath);
  const check = ajv.compile(readJson(schemaPath));
  if (!check(data)) {
    for (const e of check.errors) fail(dataPath, `${e.instancePath || "/"} ${e.message}`);
  }
  return data;
}

const SERVER_PREFIX = "satee_server_";
const CLIENT_PREFIX = "satee_client_";
const SERVER_KEY = /^satee_server_[1-9A-HJ-NP-Za-km-z]{24}$/;

const pathFor = (body) =>
  `/v1/${createHash("sha256").update(`satee-flags-v1:${body}`).digest("hex").slice(0, 32)}/flags.json`;

function classifyKey({ option, env }) {
  const key = option ?? env;
  if (key === undefined || key === "") return { outcome: "rejected", error: "missing" };
  if (key.startsWith(CLIENT_PREFIX)) return { outcome: "rejected", error: "client-key" };
  if (!SERVER_KEY.test(key)) return { outcome: "rejected", error: "invalid" };
  return { outcome: "accepted", path: pathFor(key.slice(SERVER_PREFIX.length)) };
}

function checkKeyVectors() {
  const { vectors } = validate("vectors/keys.json", "schema/keys.schema.json");
  for (const vector of vectors ?? []) {
    const where = `vectors/keys.json ${vector.id}`;
    const actual = classifyKey(vector);
    if (actual.outcome !== vector.expect.outcome) {
      fail(where, `expected ${vector.expect.outcome}, the reference check says ${actual.outcome}`);
    } else if (actual.outcome === "accepted" && actual.path !== vector.expect.path) {
      fail(where, `path should be ${actual.path}`);
    } else if (actual.outcome === "rejected" && !vector.expect.errors.includes(actual.error)) {
      fail(where, `the reference check says ${actual.error}, which errors does not list`);
    }
  }
}

function checkPathIdVectors() {
  const { vectors } = validate("vectors/path-ids.json", "schema/path-ids.schema.json");
  for (const vector of vectors ?? []) {
    const expected = pathFor(vector.body);
    if (vector.path !== expected) fail(`vectors/path-ids.json ${vector.body}`, `path should be ${expected}`);
    if (vector.path !== `/v1/${vector.pathId}/flags.json`) {
      fail(`vectors/path-ids.json ${vector.body}`, "path does not hold pathId");
    }
  }
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

function fileProblem(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    return "not JSON";
  }
  if (!isObject(file)) return "not an object";
  if (!isObject(file.metadata) || !Number.isSafeInteger(file.metadata.revision) || file.metadata.revision < 0) {
    return "no integer metadata.revision";
  }
  if (!isObject(file.flags)) return "flags is not an object";
  for (const [key, flag] of Object.entries(file.flags)) {
    if (!isObject(flag)) return `${key} is not an object`;
    if (flag.state !== "ENABLED" && flag.state !== "DISABLED") return `${key} has no valid state`;
    const variants = flag.variants;
    if (!isObject(variants) || Object.keys(variants).sort().join() !== "off,on") return `${key} lacks on and off`;
    if (variants.on !== true || variants.off !== false) return `${key} variants are not on: true, off: false`;
    if (flag.defaultVariant !== "on" && flag.defaultVariant !== "off") return `${key} has no valid defaultVariant`;
    if ("targeting" in flag) return `${key} has targeting`;
  }
  return null;
}

function expectedEvaluation(flag) {
  if (flag.state === "DISABLED") return { reason: "DISABLED" };
  return { value: flag.variants[flag.defaultVariant], variant: flag.defaultVariant, reason: "STATIC" };
}

function checkFlagFiles() {
  const dir = "fixtures/flag-files";
  const manifestPath = `${dir}/manifest.json`;
  const manifest = validate(manifestPath, "schema/flag-files.schema.json");
  const read = (file) => readFileSync(join(root, dir, file), "utf8");
  const onDisk = ["valid", "broken"].flatMap((sub) => readdirSync(join(root, dir, sub)).map((f) => `${sub}/${f}`));
  const listed = new Set([manifest.base, ...(manifest.fixtures ?? []).map((f) => f.file)]);
  for (const file of onDisk) if (!listed.has(file)) fail(manifestPath, `${file} is not listed`);
  for (const file of listed) if (!onDisk.includes(file)) fail(manifestPath, `${file} does not exist`);

  const baseProblem = fileProblem(read(manifest.base));
  if (baseProblem) return fail(manifestPath, `base is rejected: ${baseProblem}`);
  const baseRevision = JSON.parse(read(manifest.base)).metadata.revision;

  for (const fixture of manifest.fixtures ?? []) {
    const where = `${dir}/${fixture.file}`;
    if (!onDisk.includes(fixture.file)) continue;
    const text = read(fixture.file);
    const problem = fileProblem(text);
    if (fixture.expect === "rejected") {
      if (!problem) fail(where, "listed as rejected but passes every check");
      continue;
    }
    if (problem) {
      fail(where, `listed as accepted but ${problem}`);
      continue;
    }
    const file = JSON.parse(text);
    if (file.metadata.revision <= baseRevision) fail(where, `revision must be above base's ${baseRevision}`);
    const keys = Object.keys(file.flags);
    if (keys.join() !== Object.keys(fixture.flags).join()) {
      fail(where, `flags should list exactly ${keys.join(", ") || "nothing"}, in file order`);
    }
    for (const key of keys) {
      const expected = JSON.stringify(expectedEvaluation(file.flags[key]));
      if (JSON.stringify(fixture.flags[key]) !== expected) fail(where, `${key} should be ${expected}`);
    }
    for (const key of fixture.absent) if (key in file.flags) fail(where, `${key} is in the file, not absent`);
  }
}

checkKeyVectors();
checkPathIdVectors();
checkFlagFiles();

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("All vectors and fixtures check out.");
