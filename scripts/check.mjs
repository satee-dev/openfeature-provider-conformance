import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";

const root = join(import.meta.dirname, "..");
const errors = [];
const fail = (where, message) => errors.push(`${where}: ${message}`);
const readJson = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true });

const validators = new Map();
function compiled(schemaPath) {
  if (!validators.has(schemaPath)) validators.set(schemaPath, ajv.compile(readJson(schemaPath)));
  return validators.get(schemaPath);
}

function validate(dataPath, schemaPath) {
  let data;
  try {
    data = readJson(dataPath);
  } catch (error) {
    fail(dataPath, error.message);
    return null;
  }
  const check = compiled(schemaPath);
  if (check(data)) return data;
  for (const e of check.errors) fail(dataPath, `${e.instancePath || "/"} ${e.message}`);
  return null;
}

function failOnRepeats(where, values) {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) fail(where, `${value} is listed more than once`);
    seen.add(value);
  }
}

const SERVER_PREFIX = "satee_server_";
const CLIENT_PREFIX = "satee_client_";
const SERVER_KEY = /^satee_server_[1-9A-HJ-NP-Za-km-z]{24}$/;

const pathFor = (body) =>
  `/v2/${createHash("sha256").update(`satee-flags-v1:${body}`).digest("hex").slice(0, 32)}/flags.json`;

function classifyKey({ option, env }) {
  const key = option ?? env;
  if (key === undefined || key === "") return { outcome: "rejected", error: "missing" };
  if (key.startsWith(CLIENT_PREFIX)) return { outcome: "rejected", error: "client-key" };
  if (!SERVER_KEY.test(key)) return { outcome: "rejected", error: "invalid" };
  return { outcome: "accepted", path: pathFor(key.slice(SERVER_PREFIX.length)) };
}

function checkKeyVectors() {
  const data = validate("vectors/keys.json", "schema/keys.schema.json");
  if (!data) return;
  failOnRepeats("vectors/keys.json", data.vectors.map((v) => v.id));
  for (const vector of data.vectors) {
    const where = `vectors/keys.json ${vector.id}`;
    if (vector.option === "" && vector.env !== undefined) {
      fail(where, "SPEC.md leaves an empty passed key with SATEE_SDK_KEY set unspecified");
      continue;
    }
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
  const data = validate("vectors/path-ids.json", "schema/path-ids.schema.json");
  if (!data) return;
  failOnRepeats("vectors/path-ids.json", data.vectors.map((v) => v.body));
  for (const vector of data.vectors) {
    const expected = pathFor(vector.body);
    if (vector.path !== expected) fail(`vectors/path-ids.json ${vector.body}`, `path should be ${expected}`);
    if (vector.path !== `/v2/${vector.pathId}/flags.json`) {
      fail(`vectors/path-ids.json ${vector.body}`, "path does not hold pathId");
    }
  }
}

// JSON.parse keeps the last of two equal names. This reads text JSON.parse accepted and keeps the first, so a
// fixture can be checked under both readings.
function parseKeepingFirst(text) {
  let i = 0;
  let repeated = false;
  const space = () => {
    while (" \t\n\r".includes(text[i])) i++;
  };
  const string = () => {
    const start = i++;
    while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    return JSON.parse(text.slice(start, ++i));
  };
  const value = () => {
    space();
    if (text[i] === "{") {
      const object = {};
      i++;
      space();
      while (text[i] !== "}") {
        const name = string();
        space();
        i++;
        const member = value();
        if (Object.hasOwn(object, name)) repeated = true;
        else Object.defineProperty(object, name, { value: member, enumerable: true, writable: true, configurable: true });
        space();
        if (text[i] === ",") i++;
        space();
      }
      i++;
      return object;
    }
    if (text[i] === "[") {
      const array = [];
      i++;
      space();
      while (text[i] !== "]") {
        array.push(value());
        space();
        if (text[i] === ",") i++;
        space();
      }
      i++;
      return array;
    }
    if (text[i] === '"') return string();
    const token = /-?[0-9][0-9.eE+-]*|true|false|null/y;
    token.lastIndex = i;
    const [match] = token.exec(text);
    i += match.length;
    return JSON.parse(match);
  };
  return { file: value(), repeated };
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

function fileProblems(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    return ["not-json"];
  }
  const keptFirst = parseKeepingFirst(text);
  if (!keptFirst.repeated) return ruleProblems(file);
  return [...new Set(["duplicate-name", ...ruleProblems(file), ...ruleProblems(keptFirst.file)])];
}

function ruleProblems(file) {
  if (!isObject(file)) return ["not-object"];
  const problems = new Set();
  if (!isObject(file.metadata)) problems.add("metadata");
  else if (!Number.isSafeInteger(file.metadata.revision) || file.metadata.revision < 0) problems.add("revision");
  if (!isObject(file.flags)) problems.add("flags");
  for (const flag of Object.values(isObject(file.flags) ? file.flags : {})) {
    if (!isObject(flag)) {
      problems.add("flag");
      continue;
    }
    if (flag.state !== "ENABLED" && flag.state !== "DISABLED") problems.add("state");
    const { variants } = flag;
    const onAndOff = isObject(variants) && Object.keys(variants).sort().join() === "off,on";
    if (!onAndOff || variants.on !== true || variants.off !== false) problems.add("variants");
    if (flag.defaultVariant !== "on" && flag.defaultVariant !== "off") problems.add("default-variant");
    if ("targeting" in flag && (rolloutShare(flag.targeting) === undefined || flag.defaultVariant !== "off")) {
      problems.add("targeting");
    }
  }
  return [...problems];
}

const isWeight = (value) => Number.isInteger(value) && value >= 0;

function rolloutShare(targeting) {
  if (!isObject(targeting) || Object.keys(targeting).join() !== "fractional") return undefined;
  const buckets = targeting.fractional;
  if (!Array.isArray(buckets) || buckets.length !== 2) return undefined;
  const [on, off] = buckets;
  if (!Array.isArray(on) || on.length !== 2 || on[0] !== "on" || !isWeight(on[1])) return undefined;
  if (!Array.isArray(off) || off.length !== 2 || off[0] !== "off" || !isWeight(off[1])) return undefined;
  return on[1] + off[1] === 100 ? on[1] : undefined;
}

function expectedEvaluation(flag) {
  if (flag.state === "DISABLED") return { reason: "DISABLED" };
  return { value: flag.variants[flag.defaultVariant], variant: flag.defaultVariant, reason: "STATIC" };
}

function checkFlagFiles() {
  const dir = "fixtures/flag-files";
  const manifestPath = `${dir}/manifest.json`;
  const manifest = validate(manifestPath, "schema/flag-files.schema.json");
  if (!manifest) return;
  const read = (file) => readFileSync(join(root, dir, file), "utf8");
  const onDisk = ["valid", "broken"].flatMap((sub) => readdirSync(join(root, dir, sub)).map((f) => `${sub}/${f}`));
  const listed = [manifest.base, ...manifest.fixtures.map((f) => f.file)];
  failOnRepeats(manifestPath, listed);
  for (const file of onDisk) if (!listed.includes(file)) fail(manifestPath, `${file} is not listed`);
  for (const file of listed) if (!onDisk.includes(file)) fail(manifestPath, `${file} does not exist`);
  if (!onDisk.includes(manifest.base)) return;

  const baseProblems = fileProblems(read(manifest.base));
  if (baseProblems.length > 0) return fail(manifestPath, `base is rejected: ${baseProblems.join(", ")}`);
  const base = JSON.parse(read(manifest.base));

  for (const fixture of manifest.fixtures) {
    const where = `${dir}/${fixture.file}`;
    if (!onDisk.includes(fixture.file)) continue;
    const text = read(fixture.file);
    const problems = fileProblems(text);
    if (fixture.expect === "rejected") {
      if (problems.join() !== fixture.rule) {
        fail(where, `should break only ${fixture.rule}, the reference check finds ${problems.join(", ") || "nothing"}`);
      }
      continue;
    }
    if (problems.length > 0) {
      fail(where, `listed as accepted but breaks ${problems.join(", ")}`);
      continue;
    }
    const file = JSON.parse(text);
    if (file.metadata.revision <= base.metadata.revision) {
      fail(where, `revision must be above base's ${base.metadata.revision}`);
    }
    const keys = Object.keys(file.flags).sort();
    if (keys.join() !== Object.keys(fixture.flags).sort().join()) {
      fail(where, `flags should list exactly ${keys.join(", ") || "nothing"}`);
    }
    for (const key of keys) {
      const expected = JSON.stringify(expectedEvaluation(file.flags[key]));
      if (JSON.stringify(fixture.flags[key]) !== expected) fail(where, `${key} should be ${expected}`);
    }
    for (const key of fixture.absent) if (key in file.flags) fail(where, `${key} is in the file, not absent`);
    for (const key of Object.keys(base.flags)) {
      if (!(key in file.flags) && !fixture.absent.includes(key)) fail(where, `absent should list base's ${key}`);
    }
  }
}

const ASSERTION_CAPABILITY = { expectStatus: "status", expectEvents: "events", expectLogs: "logs" };

function mentionsStale(step) {
  if (step.step === "expectStatus") return step.status === "STALE";
  if (step.step === "expectEvents") return step.events.some((event) => event.type === "PROVIDER_STALE");
  if (step.step === "expectLogs") return step.lines.some((line) => line.category === "stale");
  return false;
}

function checkStep(where, step, path, fixtures, etags) {
  const needed = ASSERTION_CAPABILITY[step.step];
  if (needed && !step.requires.includes(needed)) fail(where, `${step.step} must require ${needed}`);
  if (step.step === "serve" && step.file) {
    const { fixture, etag } = step.file;
    if (!fixtures.includes(fixture)) fail(where, `fixture ${fixture} is not in the flag file manifest`);
    if ((etags.get(etag) ?? fixture) !== fixture) fail(where, `ETag ${etag} already names ${etags.get(etag)}`);
    etags.set(etag, fixture);
  }
  if (step.step !== "expectRequests") return;
  if (step.min !== undefined && step.min > step.max) fail(where, "min is above max");
  if (step.each?.path !== undefined && step.each.path !== path) fail(where, `path should be ${path}, from sdkKey`);
  for (const value of Object.values(step.each?.headers ?? {})) {
    if (typeof value !== "object") continue;
    try {
      new RegExp(value.pattern);
    } catch {
      fail(where, `${value.pattern} is not a regular expression`);
    }
  }
}

function checkScenarios() {
  const { capabilities } = readJson("capabilities.json");
  const schema = readJson("schema/scenarios.schema.json");
  const tags = Object.keys(capabilities).sort().join();
  if (tags !== [...schema.$defs.capabilities.items.enum].sort().join()) {
    fail("capabilities.json", "names differ from the capabilities in schema/scenarios.schema.json");
  }
  const manifest = readJson("fixtures/flag-files/manifest.json");
  const fixtures = [manifest.base, ...manifest.fixtures.map((f) => f.file)];
  const files = readdirSync(join(root, "scenarios")).filter((f) => f.endsWith(".json"));
  if (files.length === 0) fail("scenarios", "no scenarios");
  for (const file of files) {
    const scenario = validate(`scenarios/${file}`, "schema/scenarios.schema.json");
    if (!scenario) continue;
    if (`${scenario.id}.json` !== file) fail(`scenarios/${file}`, "id must equal the file name");
    const key = classifyKey({ option: scenario.sdkKey });
    if (key.outcome !== "accepted") {
      fail(`scenarios/${file}`, "sdkKey must be a valid server key");
      continue;
    }
    if (scenario.steps.some(mentionsStale) && !scenario.requires?.includes("stale")) {
      fail(`scenarios/${file}`, "goes through STALE, so the scenario must require stale");
    }
    const etags = new Map();
    scenario.steps.forEach((step, index) =>
      checkStep(`scenarios/${file} step ${index + 1}`, step, key.path, fixtures, etags),
    );
  }
}

checkKeyVectors();
checkPathIdVectors();
checkFlagFiles();
checkScenarios();

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("All vectors, fixtures and scenarios check out.");
