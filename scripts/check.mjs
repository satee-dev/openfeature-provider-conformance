import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { bucket, bucketingInput, bucketOfHash, murmurHash3x86_32 } from "./bucket.mjs";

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
const PUBLIC_KEY = /^satee_client_[1-9A-HJ-NP-Za-km-z]{24}$/;
const SERVER_LABEL = "satee-flags-v1:";
const PUBLIC_LABEL = "satee-public-flags-v1:";

const pathUnder = (label, body) =>
  `/v2/${createHash("sha256").update(`${label}${body}`).digest("hex").slice(0, 32)}/flags.json`;
const pathFor = (body) => pathUnder(SERVER_LABEL, body);

function classifyKey({ option, env }) {
  const key = option ?? env;
  if (key === undefined || key === "") return { outcome: "rejected", error: "missing" };
  if (key.startsWith(CLIENT_PREFIX)) return { outcome: "rejected", error: "client-key" };
  if (!SERVER_KEY.test(key)) return { outcome: "rejected", error: "invalid" };
  return { outcome: "accepted", path: pathFor(key.slice(SERVER_PREFIX.length)) };
}

function classifyPublicKey(key) {
  if (key === undefined || key === "") return { outcome: "refused", error: "missing" };
  if (key.startsWith(SERVER_PREFIX)) return { outcome: "refused", error: "server-key" };
  if (!PUBLIC_KEY.test(key)) return { outcome: "refused", error: "invalid" };
  return { outcome: "accepted", path: pathUnder(PUBLIC_LABEL, key.slice(CLIENT_PREFIX.length)) };
}

function checkPublicKeyVectors() {
  const path = "vectors/public-keys.json";
  const data = validate(path, "schema/public-keys.schema.json");
  if (!data) return;
  failOnRepeats(path, data.vectors.map((v) => v.id));
  for (const vector of data.vectors) {
    const where = `${path} ${vector.id}`;
    const actual = classifyPublicKey(vector.option);
    if (actual.outcome !== vector.expect.outcome) {
      fail(where, `expected ${vector.expect.outcome}, the reference check says ${actual.outcome}`);
    } else if (actual.outcome === "accepted" && actual.path !== vector.expect.path) {
      fail(where, `path should be ${actual.path}`);
    } else if (actual.outcome === "refused" && !vector.expect.errors.includes(actual.error)) {
      fail(where, `the reference check says ${actual.error}, which errors does not list`);
    }
  }
  for (const category of ["missing", "server-key", "invalid"]) {
    if (!data.vectors.some((v) => v.expect.errors?.includes(category))) fail(path, `no vector is refused as ${category}`);
  }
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

function checkPathIdVectors(path, label) {
  const data = validate(path, "schema/path-ids.schema.json");
  if (!data) return [];
  failOnRepeats(path, data.vectors.map((v) => v.body));
  for (const vector of data.vectors) {
    const expected = pathUnder(label, vector.body);
    if (vector.path !== expected) fail(`${path} ${vector.body}`, `path should be ${expected}`);
    if (vector.path !== `/v2/${vector.pathId}/flags.json`) fail(`${path} ${vector.body}`, "path does not hold pathId");
  }
  return data.vectors.map((v) => v.body);
}

// A browser harness runs every scenario with the public key of the scenario key's body, so the public table must
// give a path for each body the server table lists.
function checkPathIdTables() {
  const serverBodies = checkPathIdVectors("vectors/path-ids.json", SERVER_LABEL);
  const publicBodies = checkPathIdVectors("vectors/public-path-ids.json", PUBLIC_LABEL);
  if (serverBodies.join() !== publicBodies.join()) {
    fail("vectors/public-path-ids.json", "should list the bodies of vectors/path-ids.json, in the same order");
  }
  return new Set(publicBodies);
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
  if ("targeting" in flag) return { rollout: rolloutShare(flag.targeting) };
  return { value: flag.variants[flag.defaultVariant], variant: flag.defaultVariant, reason: "STATIC" };
}

function checkFlagFiles() {
  const dir = "fixtures/flag-files";
  const manifestPath = `${dir}/manifest.json`;
  const manifest = validate(manifestPath, "schema/flag-files.schema.json");
  if (!manifest) return null;
  checkFixtures(dir, manifest);
  return manifest;
}

function checkFixtures(dir, manifest) {
  const manifestPath = `${dir}/manifest.json`;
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

const ON_COUNTS_10000 = { 10: 1002, 50: 4994 };
const WORST_DEVIATION_10000 = 0.5;

function rolloutSharesInManifest(manifest) {
  const shares = new Map();
  for (const fixture of manifest.fixtures) {
    for (const [flag, evaluation] of Object.entries(fixture.flags ?? {})) {
      if (evaluation.rollout !== undefined) shares.set(`${fixture.file} ${flag}`, { flag, share: evaluation.rollout });
    }
  }
  return shares;
}

const KEYLESS_KINDS = {
  "no targeting key": (context) => !("targetingKey" in context),
  "an empty targeting key": (context) => context.targetingKey === "",
  "a targeting key that is not a string": (context) => "targetingKey" in context && typeof context.targetingKey !== "string",
};

function checkFlagVectors(where, flag, vectors) {
  const shares = Object.keys(vectors[0].expect).sort().join();
  for (const vector of vectors) {
    const at = `${where} ${vector.id}`;
    const bytes = bucketingInput(flag, vector.targetingKey);
    const input = Buffer.from(bytes).toString("hex");
    if (vector.input !== input) fail(at, `input should be ${input}`);
    const hash = murmurHash3x86_32(bytes);
    if (vector.hash !== hash) fail(at, `hash should be ${hash}`);
    const expectedBucket = bucketOfHash(hash);
    if (vector.bucket !== expectedBucket) fail(at, `bucket should be ${expectedBucket}`);
    if (Object.keys(vector.expect).sort().join() !== shares) fail(at, `expect should list the shares ${shares}`);
    for (const [share, variant] of Object.entries(vector.expect)) {
      const expected = expectedBucket < Number(share) ? "on" : "off";
      if (variant !== expected) fail(at, `should be ${expected} at ${share}`);
    }
  }
  return shares.split(",").map(Number);
}

const onSet = (vectors, share) => new Set(vectors.filter((v) => v.expect[share] === "on").map((v) => v.id));
const isSubset = (a, b) => [...a].every((id) => b.has(id));

const isPartialShare = (share) => share > 0 && share < 100;

const rollsOutBoth = (fixture, a, b, share) =>
  fixture.expect === "accepted" && fixture.flags[a]?.rollout === share && fixture.flags[b]?.rollout === share;

// A provider that leaves the flag key out of the bucketing gives every flag at one share the same on-set, and one
// that reuses a result across flags shows it only when one provider evaluates both. At 0 and 100 every provider
// agrees, so only shares between them can tell two flags apart.
function failUnlessFlagsBucketApart(path, flags, manifest) {
  for (let i = 0; i < flags.length; i++) {
    for (let j = i + 1; j < flags.length; j++) {
      const [a, b] = [flags[i], flags[j]];
      const shares = Object.keys(a.vectors[0].expect)
        .map(Number)
        .filter((share) => isPartialShare(share) && String(share) in b.vectors[0].expect);
      if (shares.length === 0) fail(path, `${a.flag} and ${b.flag} share no share between 0 and 100`);
      for (const share of shares) {
        const [onA, onB] = [onSet(a.vectors, share), onSet(b.vectors, share)];
        if (isSubset(onA, onB) || isSubset(onB, onA)) {
          fail(path, `at ${share} the keys on for ${a.flag} and for ${b.flag} are the same or one holds the other`);
        }
        if (manifest && !manifest.fixtures.some((fixture) => rollsOutBoth(fixture, a.flag, b.flag, share))) {
          fail(path, `no accepted fixture rolls out both ${a.flag} and ${b.flag} to ${share}`);
        }
      }
    }
  }
}

function checkRolloutVectors(manifest) {
  const path = "vectors/rollout.json";
  const data = validate(path, "schema/rollout.schema.json");
  if (!data) return;
  failOnRepeats(path, data.flags.map((f) => f.flag));
  const keys = data.flags[0].vectors.map((v) => `${v.id} ${v.targetingKey}`).join();
  const sharesByFlag = new Map();
  for (const { flag, vectors } of data.flags) {
    const where = `${path} ${flag}`;
    failOnRepeats(where, [...vectors, ...data.keyless].map((v) => v.id));
    failOnRepeats(where, vectors.map((v) => v.targetingKey));
    if (vectors.map((v) => `${v.id} ${v.targetingKey}`).join() !== keys) {
      fail(where, `should list the same ids and targeting keys as ${data.flags[0].flag}, in the same order`);
    }
    sharesByFlag.set(flag, checkFlagVectors(where, flag, vectors));
  }
  failUnlessFlagsBucketApart(path, data.flags, manifest);
  for (const context of data.keyless) {
    const needsCapability = "targetingKey" in context && typeof context.targetingKey !== "string";
    if (needsCapability !== Boolean(context.requires)) {
      fail(`${path} ${context.id}`, "requires non-string-targeting-key exactly when targetingKey is not a string");
    }
    if (typeof context.targetingKey === "string" && context.targetingKey !== "") {
      fail(`${path} ${context.id}`, "a non-empty string is a usable targeting key");
    }
  }
  for (const [kind, matches] of Object.entries(KEYLESS_KINDS)) {
    if (!data.keyless.some(matches)) fail(path, `keyless has no context with ${kind}`);
  }

  if (!manifest) return;
  const covered = new Map([...sharesByFlag.keys()].map((flag) => [flag, new Set()]));
  for (const [where, { flag, share }] of rolloutSharesInManifest(manifest)) {
    if (!sharesByFlag.has(flag)) fail(`fixtures/flag-files/manifest.json ${where}`, `${flag} has no rollout vectors`);
    else if (!sharesByFlag.get(flag).includes(share)) fail(path, `${flag} lists no share ${share}, which ${where} uses`);
    else covered.get(flag).add(share);
  }
  for (const [flag, shares] of sharesByFlag) {
    for (const share of shares) {
      if (!covered.get(flag).has(share)) fail(path, `${flag} at ${share} has no fixture in the manifest`);
    }
  }

  checkRolloutVectors10000(covered);
}

function checkRolloutVectors10000(coveredByFlag) {
  const path = "vectors/rollout-10000.json";
  const data = validate(path, "schema/rollout-10000.schema.json");
  if (!data) return;
  const covered = coveredByFlag.get(data.flag) ?? new Set();
  if (!coveredByFlag.has(data.flag)) fail(path, `${data.flag} is not a flag in vectors/rollout.json`);
  const keys = Array.from({ length: 10_000 }, (_, i) => `user-${String(i).padStart(5, "0")}`);
  const buckets = keys.map((key) => bucket(data.flag, key));
  const onCounts = new Map(data.shares.map((share) => [share, 0]));
  data.vectors.forEach((vector, i) => {
    const where = `${path} ${vector.targetingKey}`;
    if (vector.targetingKey !== keys[i]) return fail(where, `entry ${i} should be ${keys[i]}`);
    if (Object.keys(vector.expect).sort().join() !== data.shares.map(String).sort().join()) {
      return fail(where, "expect should list exactly the shares");
    }
    for (const share of data.shares) {
      const expected = buckets[i] < share ? "on" : "off";
      if (vector.expect[share] !== expected) fail(where, `should be ${expected} at ${share}`);
      if (vector.expect[share] === "on") onCounts.set(share, onCounts.get(share) + 1);
    }
  });
  for (const share of data.shares) {
    if (!covered.has(share)) fail(path, `share ${share} has no fixture in the manifest`);
  }
  for (const [share, count] of Object.entries(ON_COUNTS_10000)) {
    if (onCounts.get(Number(share)) !== count) fail(path, `${count} keys should be on at ${share}, not ${onCounts.get(Number(share))}`);
  }
  for (let share = 0; share <= 100; share++) {
    const deviation = Math.abs(buckets.filter((b) => b < share).length / 100 - share);
    if (deviation > WORST_DEVIATION_10000) fail(path, `at ${share} the on share is ${deviation} points off`);
  }
}

const ASSERTION_CAPABILITY = { expectStatus: "status", expectEvents: "events", expectLogs: "logs" };

function mentionsStale(step) {
  if (step.step === "expectStatus") return step.status === "STALE";
  if (step.step === "expectEvents") return step.events.some((event) => event.type === "PROVIDER_STALE");
  if (step.step === "expectLogs") return step.lines.some((line) => line.category === "stale");
  return false;
}

function expectedRolloutEvaluation(flag, share, targetingKey) {
  if (typeof targetingKey !== "string" || targetingKey === "") return { value: false, reason: "DEFAULT", variant: "off" };
  const variant = bucket(flag, targetingKey) < share ? "on" : "off";
  return { value: variant === "on", reason: "TARGETING_MATCH", variant };
}

// The last accepted file served is the one held once a rollout evaluation runs, since every such step follows the
// poll that loads it; a step that does not is reported rather than checked against the wrong file.
function checkRolloutEvaluation(where, step, servedEntry) {
  if (!["TARGETING_MATCH", "DEFAULT"].includes(step.expect.reason)) return;
  const share = servedEntry?.flags?.[step.flag]?.rollout;
  if (share === undefined || step.type !== "boolean") {
    return fail(where, `${step.expect.reason} needs a boolean evaluation of a flag the served file rolls out`);
  }
  const expected = expectedRolloutEvaluation(step.flag, share, step.targetingKey);
  const actual = { value: step.expect.value, reason: step.expect.reason, variant: step.expect.variant };
  if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(where, `expect should be ${JSON.stringify(expected)}`);
}

const DIGITS = /^[0-9]+$/;

function retryAfterSeconds(retryAfter) {
  if (typeof retryAfter === "object") return retryAfter.dateInSeconds;
  return DIGITS.test(retryAfter ?? "") ? Number(retryAfter) : undefined;
}

function checkStep(where, step, scenario) {
  const { path, fixtures, entries, etags, requires } = scenario;
  if (step.step === "expectStartup" && step.completed) scenario.usualDelayMs = scenario.pollIntervalMs;
  if (step.step === "serve" && [429, 503].includes(step.status)) {
    const seconds = retryAfterSeconds(step.retryAfter);
    if (seconds * 1000 > scenario.usualDelayMs && !requires.includes("retry-after")) {
      fail(where, "a Retry-After longer than the usual delay takes effect, so the scenario must require retry-after");
    }
  }
  const needed = ASSERTION_CAPABILITY[step.step];
  if (needed && !step.requires.includes(needed)) fail(where, `${step.step} must require ${needed}`);
  if (step.step === "evaluate" && "targetingKey" in step && typeof step.targetingKey !== "string") {
    if (![...requires, ...(step.requires ?? [])].includes("non-string-targeting-key")) {
      fail(where, "must require non-string-targeting-key");
    }
  }
  if (step.step === "evaluate") checkRolloutEvaluation(where, step, entries.get(scenario.served));
  if (step.step === "serve" && step.file) {
    const { fixture, etag } = step.file;
    if (entries.get(fixture)?.expect === "accepted") scenario.served = fixture;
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

function checkStorage(where, scenario, fixtures) {
  const { page = {}, options = {}, steps } = scenario;
  const expectations = steps.filter((s) => s.step === "expectStorage");
  const usesStorage = "storage" in page || "stored" in page || "storage" in options || expectations.length > 0;
  if (usesStorage && !scenario.requires?.includes("storage")) fail(where, "uses storage, so the scenario must require storage");
  if (page.stored && ["throws", "missing"].includes(page.storage)) fail(where, `storage that ${page.storage} cannot hold a copy`);
  for (const fixture of [page.stored?.fixture, ...expectations.map((s) => s.fixture)]) {
    if (fixture !== undefined && !fixtures.includes(fixture)) fail(where, `fixture ${fixture} is not in the flag file manifest`);
  }
}

const STORED_COPY_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;

function startsFromCopy({ page, options }, entries) {
  const stored = page?.stored;
  if (stored?.fixture === undefined || stored.body !== undefined || options?.storage === false) return false;
  return stored.ageMs < STORED_COPY_LIMIT_MS && entries.get(stored.fixture)?.expect === "accepted";
}

function checkScenarios(manifest, publicBodies) {
  const { capabilities } = readJson("capabilities.json");
  const schema = readJson("schema/scenarios.schema.json");
  const tags = Object.keys(capabilities).sort().join();
  if (tags !== [...schema.$defs.capabilities.items.enum].sort().join()) {
    fail("capabilities.json", "names differ from the capabilities in schema/scenarios.schema.json");
  }
  if (!manifest) return;
  const fixtures = [manifest.base, ...manifest.fixtures.map((f) => f.file)];
  const entries = new Map(manifest.fixtures.map((f) => [f.file, f]));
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
    if (!publicBodies.has(scenario.sdkKey.slice(SERVER_PREFIX.length))) {
      fail(`scenarios/${file}`, "vectors/public-path-ids.json has no path for the body of sdkKey");
    }
    const changesVisibility = scenario.page?.visibility !== undefined || scenario.steps.some((s) => ["hide", "show"].includes(s.step));
    if (changesVisibility && !scenario.requires?.includes("visibility")) {
      fail(`scenarios/${file}`, "hides or shows the page, so the scenario must require visibility");
    }
    checkStorage(`scenarios/${file}`, scenario, fixtures);
    const storedBody = scenario.page?.stored?.body;
    if (storedBody !== undefined && !publicBodies.has(storedBody)) {
      fail(`scenarios/${file}`, "vectors/public-path-ids.json does not list the stored copy's body");
    }
    if (scenario.steps.some((s) => s.step === "setContext") && !scenario.requires?.includes("context")) {
      fail(`scenarios/${file}`, "changes the context, so the scenario must require context");
    }
    if ("development" in (scenario.options ?? {}) && !scenario.requires?.includes("development-warning")) {
      fail(`scenarios/${file}`, "sets development, so the scenario must require development-warning");
    }
    if (scenario.steps.some(mentionsStale) && !scenario.requires?.includes("stale")) {
      fail(`scenarios/${file}`, "goes through STALE, so the scenario must require stale");
    }
    const stored = scenario.page?.stored?.fixture;
    const state = {
      path: key.path,
      fixtures,
      entries,
      etags: new Map(),
      requires: scenario.requires ?? [],
      pollIntervalMs: Math.max(scenario.options?.pollIntervalMs ?? 5000, 1000),
      usualDelayMs: 1000,
      served: startsFromCopy(scenario, entries) ? stored : undefined,
    };
    scenario.steps.forEach((step, index) => checkStep(`scenarios/${file} step ${index + 1}`, step, state));
  }
}

checkKeyVectors();
checkPublicKeyVectors();
const publicBodies = checkPathIdTables();
const manifest = checkFlagFiles();
checkRolloutVectors(manifest);
checkScenarios(manifest, publicBodies);

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("All vectors, fixtures and scenarios check out.");
