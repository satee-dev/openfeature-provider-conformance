# Onboarding a provider

A Satee provider in a new language is done when its harness runs this suite and every step passes or is skipped for a
capability its OpenFeature SDK lacks. This page says how to pin the suite, what the harness does, and which test seams
the provider needs.

## Pin the suite

Pin a tag (`v0.1.0`) or a commit SHA, never a branch, so a change here never changes a provider's results by itself.
A git submodule at the tag is the simplest way; vendoring a copy or downloading the tag's tarball in CI works too.
The harness reads these files and nothing else:

| Path                                | What it holds                                                    |
|-------------------------------------|------------------------------------------------------------------|
| `vectors/keys.json`                 | keys and whether creating a provider with them succeeds          |
| `vectors/path-ids.json`             | key bodies and the request path each one gives                   |
| `fixtures/flag-files/manifest.json` | flag files, valid and broken, and what each one does once served |
| `scenarios/*.json`                  | HTTP scenarios on a virtual clock                                |
| `capabilities.json`                 | the capability tags steps can require                            |

Each file's schema in `schema/` describes its fields. SPEC.md is the behavior in words; when a scenario and SPEC.md
seem to disagree, open an issue here rather than picking one.

## Seams the provider exposes

Whether a seam is public or test-only is the provider's call. The harness needs to:

- **Point requests at a fake server.** A base URL option or a transport the harness replaces. The fake server sees the
  path and headers of each request and answers as the scenario says.
- **Control time.** Every timer the provider uses runs on the harness's clock: the startup wait, the retry, the poll
  interval, the back-off, and the HTTP request timeout. A request that hangs must time out when the virtual clock
  passes 5 s, not after 5 real seconds.
- **Supply the logger.** The harness captures each line's level and message. It needs some way to tell the category
  of a line (one of the categories in SPEC.md's logging table): a stable message prefix, a field, or a lookup the
  harness keeps. Category, not wording, is what scenarios compare.
- **Tell configuration errors apart.** Map whatever creating the provider raises to `missing`, `client-key` or
  `invalid`.

## What the harness does

### Key vectors

For each vector, set or unset `SATEE_SDK_KEY` to `env`, create the provider with `option` as its key (no key when
`option` is absent), and compare:

- `accepted`: creating succeeds and the first request asks for `path`.
- `rejected`: creating fails before any request, with an error in one of the `errors` categories.

### Path-ID vectors

For each body, the provider's request path for `satee_server_` + body equals `path`. A harness may cover these through
the key vectors' accepted paths plus a unit test of the provider's hash function.

### Flag file fixtures

For each fixture, start a fresh provider against a server that serves `base` with one ETag, wait for startup, then serve the
fixture with a different ETag and let one poll run.

- `accepted`: each flag in `flags` evaluates as listed, as a boolean with the opposite default (a `DISABLED` flag
  returns the default with reason `DISABLED`), and each key in `absent` gives `FLAG_NOT_FOUND`.
- `rejected`: every flag in base still evaluates as it did, and the status is `STALE` (when the SDK has `stale`).

### Scenarios

Run each scenario's steps in order against a fresh provider, fake server, clock and logger. The schema describes each
step. Three rules apply to all of them:

- **Settle after every step.** Before the next step, let every piece of work due at the current virtual time finish:
  responses already decided, timers that fired, events and log lines they cause. A step never relies on real time
  passing.
- **Counting steps count since their last check.** `expectRequests`, `expectEvents` and `expectLogs` each look at what
  happened since the previous step of the same kind, or since `start`.
- **No leaks.** In every scenario, fail if any log line at any level contains the key, its body, the path ID or the
  request path, whether or not the scenario has an `expectLogs` step. A hint of the key's last four characters is
  allowed.

## Capabilities

The harness declares which tags in `capabilities.json` its SDK supports. A step whose `requires` lists a tag the harness
lacks is reported as skipped, by name, in the test output. A skipped step is never counted as passed, and the steps
after it still run. If a provider lacks a capability its SDK actually has, that is a bug in the provider, not a skip.

## Changing the behavior

The suite comes first, providers follow:

1. Open a pull request here that changes SPEC.md and the data together. CI checks the data against the schemas.
2. Once merged, tag a new version. A change that makes a passing provider fail is a new minor version while the suite
   is below 1.0, and a new major version after.
3. Each provider bumps its pin in its own pull request, changing the provider in the same pull request when the new
   version requires it.

A provider never patches its copy of the suite. A scenario it cannot pass yet is marked as a known failure in its own
test runner, with a link to an issue, until it is fixed.
