import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FlagdCore } from "@openfeature/flagd-core";

const root = join(import.meta.dirname, "..");
const readJson = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const manifest = readJson("fixtures/flag-files/manifest.json");
const rollout = readJson("vectors/rollout.json");
const rollout10000 = readJson("vectors/rollout-10000.json");

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const mismatches = [];
let evaluations = 0;

function compare(where, actual, expected) {
  evaluations++;
  const got = { value: actual.value, variant: actual.variant, reason: actual.reason, errorCode: actual.errorCode };
  if (JSON.stringify(got) !== JSON.stringify(expected)) {
    mismatches.push(`${where}: flagd-core gives ${JSON.stringify(got)}, the data says ${JSON.stringify(expected)}`);
  }
}

const keyed = (variant) => ({ value: variant === "on", variant, reason: "TARGETING_MATCH", errorCode: undefined });
const keyless = { value: false, variant: "off", reason: "DEFAULT", errorCode: undefined };

for (const fixture of manifest.fixtures) {
  const rolledOut = rollout.flags.filter(({ flag }) => fixture.flags?.[flag]?.rollout !== undefined);
  if (rolledOut.length === 0) continue;
  const core = new FlagdCore(undefined, silent);
  core.setConfigurations(readFileSync(join(root, "fixtures/flag-files", fixture.file), "utf8"));
  for (const { flag, vectors } of rolledOut) {
    crossCheck(core, `${fixture.file} ${flag}`, flag, fixture.flags[flag].rollout, vectors);
  }
}

function crossCheck(core, where, flag, share, vectors) {
  const evaluate = (context, defaultValue) => core.resolveBooleanEvaluation(flag, defaultValue, context, silent);
  for (const vector of vectors) {
    const variant = vector.expect[share];
    compare(`${where} ${vector.id}`, evaluate({ targetingKey: vector.targetingKey }, variant !== "on"), keyed(variant));
  }
  for (const context of rollout.keyless) {
    const evaluationContext = "targetingKey" in context ? { targetingKey: context.targetingKey } : {};
    compare(`${where} keyless ${context.id}`, evaluate(evaluationContext, true), keyless);
  }
  if (flag === rollout10000.flag && rollout10000.shares.includes(share)) {
    for (const vector of rollout10000.vectors) {
      const variant = vector.expect[share];
      compare(`${where} ${vector.targetingKey}`, evaluate({ targetingKey: vector.targetingKey }, variant !== "on"), keyed(variant));
    }
  }
}

if (mismatches.length > 0) {
  console.error(mismatches.join("\n"));
  process.exit(1);
}
console.log(`flagd-core agrees with the rollout vectors on all ${evaluations} evaluations.`);
