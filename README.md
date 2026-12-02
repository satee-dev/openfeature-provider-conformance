# Satee OpenFeature provider conformance suite

The behavior every Satee [OpenFeature](https://openfeature.dev) provider shares, written once for all languages.

- [SPEC.md](SPEC.md): the behavior in words, with every constant and where each rule comes from.
- [ONBOARDING.md](ONBOARDING.md): how a provider pins the suite and what its test harness does.
- `vectors/`, `fixtures/`, `scenarios/` and `capabilities.json`: the data a harness runs, each described by a schema
  in `schema/`.

`npm ci && npm run check` validates the data against the schemas and SPEC.md's rules. `npm run cross-check` evaluates
the rollout vectors with flagd-core JS 5.0.0, the flagd library the Node provider pins, and fails on any key where it
disagrees. It also hashes every path ID vector again with `shasum`, a SHA-256 independent of the one `npm run check`
uses, and fails on any body where the two differ. CI runs both on every pull request. `npm run generate:rollout-10000` rewrites `vectors/rollout-10000.json`
from the reference bucketing in `scripts/bucket.mjs`.

## License

[MIT](LICENSE)
