# Satee OpenFeature provider conformance suite

The behavior every Satee [OpenFeature](https://openfeature.dev) provider shares, written once for all languages.

- [SPEC.md](SPEC.md): the behavior in words, with every constant and where each rule comes from.
- [ONBOARDING.md](ONBOARDING.md): how a provider pins the suite and what its test harness does.
- `vectors/`, `fixtures/`, `scenarios/` and `capabilities.json`: the data a harness runs, each described by a schema
  in `schema/`.

`npm ci && npm run check` validates the data against the schemas and SPEC.md's rules. CI runs it on every pull
request.

## License

[MIT](LICENSE)
