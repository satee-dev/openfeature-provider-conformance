# Onboarding a provider

A Satee provider in a new language is done when its harness runs this suite and every check passes or is reported as
skipped for a capability its OpenFeature SDK lacks. This page says how to pin the suite, which test seams the provider
needs, and what the harness does.

## Pin the suite

Pin a tag (such as `v0.1.0`) or a commit SHA, never a branch, so a change here never changes a provider's results by
itself. A git submodule at the tag is the simplest way; vendoring a copy or downloading the tag's tarball in CI works
too. The harness reads these files:

| Path                         | What it holds                                                                     |
|------------------------------|-----------------------------------------------------------------------------------|
| `vectors/keys.json`          | keys and whether creating a provider with them succeeds                           |
| `vectors/path-ids.json`      | key bodies and the path ID and request path each one gives                        |
| `vectors/rollout.json`       | targeting keys and their variant per flag and share, and contexts without a key   |
| `vectors/rollout-10000.json` | 10,000 targeting keys and their variant at 10% and 50%                            |
| `fixtures/flag-files/`       | `manifest.json`, and the valid and broken flag files it and the scenarios name    |
| `scenarios/*.json`           | HTTP scenarios on a virtual clock                                                 |
| `capabilities.json`          | the capability tags a scenario or step can require                                |

Each data file's schema in `schema/` describes its fields, and the scenario schema defines what each step does.
SPEC.md is the behavior in words. Where the data and SPEC.md disagree, SPEC.md is right: open an issue here so the data
is fixed, and mark the affected check as a known failure until a new tag lands.

## Seams the provider exposes

Whether a seam is public or test-only is the provider's call. The harness needs to:

- **Point requests at a fake server.** A base URL option or a transport the harness replaces. The fake server sees
  the method, path and headers of each request and answers as the scenario says.
- **Control time.** Every timer the provider uses runs on a clock the harness drives: the startup wait, the retry, the
  poll interval, the slower interval after a `404` or `403`, the HTTP request timeout and the stale bound. The timeout
  must run on that clock, not on the HTTP library's own timeout option: a request that hangs times out when the virtual
  clock passes 5 s, not after 5 real seconds.
  The provider also reads the current time from that clock when it works out the wait an HTTP-date `Retry-After` asks
  for. The virtual clock's wall time starts at a whole second, and the fake server writes a `retryAfter` given as
  `dateInSeconds` as an IMF-fixdate that many seconds after the clock's time when it answers.
- **Supply the logger.** The harness captures every line with its level and message, and tells each line's category
  (one of the categories in SPEC.md's logging table) by a stable message prefix, a field, or a lookup it keeps.
  Scenarios compare categories, never wording.
- **Tell configuration errors apart.** Map whatever creating the provider raises to `missing`, `client-key` or
  `invalid`.

## Capabilities and reporting

The harness declares which tags in `capabilities.json` its SDK supports. A scenario or step whose `requires` lists a
tag the harness lacks is skipped. The same rule covers the vector and fixture checks below wherever they need a
capability.

- A skipped check is never counted as passed. Report it as skipped or pending in the test runner, by name: a scenario
  by its `id`, a step by the scenario `id`, its position counted from 1 and its kind (for example
  `startup-403 #5 expectStatus`), a fixture by its `file`, a vector by its `id`, and a rollout evaluation by its
  fixture's `file`, its flag, and its vector's or keyless context's `id`, or its `targetingKey` for `vectors/rollout-10000.json`.
  The simplest way is one test per step; if a whole scenario is one test, report it as pending whenever any of its
  steps was skipped, while its other steps still run and can fail it.
- A check the provider fails for a known reason is marked as a known failure in the test runner, with a link to an
  issue. It is not counted as passed either.
- Without `logs`, the harness cannot compare lines, so `expectLogs` steps and the leak check below are reported as
  skipped. SPEC.md says the host can always supply the logger, so a provider is expected to support `logs`.
- `non-string-targeting-key` is for SDKs whose evaluation context can hold a targeting key of another type. An SDK
  that types the targeting key as a string lacks it.
- If a provider lacks a capability its SDK has, that is a bug in the provider, not a skip.

## What the harness does

Every check runs against a fresh provider, fake server, clock and logger, with `SATEE_SDK_KEY` unset unless the check
sets it, and restores the environment afterwards. In fixture runs and scenarios, the provider is created at `start`.

### Key vectors

For each vector, set `SATEE_SDK_KEY` to `env` (leave it unset when `env` is absent), create the provider with `option`
as its key (no key when `option` is absent), and compare:

- `accepted`: creating succeeds, and once started against the fake server, its first request asks for `path`.
- `rejected`: creating fails before any request, with an error in one of the `errors` categories.

### Path-ID vectors

Check every entry, either as the request path a provider created with `satee_server_` + body asks for, or by comparing
the provider's path ID function with `pathId`.

### Flag file fixtures

Each fixture runs as a short scenario, with the same step semantics as the scenario files:

1. `serve` base with one ETag, `start` with key `satee_server_7Rq2mXv9KpL4nTz8WbY3cHd6` and no options, and expect
   startup completed and one request.
2. `serve` the fixture with a different ETag, `advance` 5000 ms (the default poll interval), and expect one request.
3. Evaluate and compare:
   - `accepted`: each flag in `flags` evaluates as a boolean as listed. Pass the opposite of the listed value as the
     default; for a `DISABLED` flag pass any default and expect it back with reason `DISABLED` and no error code. Each key in `absent`
     gives `FLAG_NOT_FOUND`. Without a `rollout` entry, evaluate with no targeting key.
     A flag listed as `rollout: N` is one of the flags in `vectors/rollout.json`, rolled out to N. Evaluate it once with
     each of that flag's vectors' `targetingKey`, passing the opposite of `expect[N]` as the default, and expect that variant, `true` for
     `on` and `false` for `off`, with reason `TARGETING_MATCH` and no error code. Evaluate it once with each `keyless`
     context, passing `true` as the default, and expect `false`, variant `off` and reason `DEFAULT` with no error code.
     When it is the flag of `vectors/rollout-10000.json` and that file lists N in `shares`, evaluate it with each of its
     keys the same way, against the same provider: one fresh provider per fixture, not per key.
   - `rejected`: every flag in base evaluates as it did before, the status is still `READY`, since one failed poll
     does not make a provider `STALE`, and the lines logged at `info` or above since `start` are exactly one
     `file-rejected` at `warn`. The status check needs `status` and the log check needs `logs`.

The fake server serves a fixture's bytes exactly as they are on disk, never parsed and re-serialized, since some broken
fixtures are not JSON.

### Scenarios

Run each scenario's steps in order. At `start`, create the provider with `sdkKey` as its key option and `options` mapped
to the provider's own options (`pollIntervalMs` is in milliseconds; convert it if the provider takes another unit). Rules that
apply to every step:

- **Evaluate with the step's targeting key.** An `evaluate` step with `targetingKey` passes an evaluation context with
  that targeting key; one without passes a context with no targeting key.
- **Start in the background.** `start` hands the provider to the SDK with the call that waits for it to be ready, and
  runs that call in the background (a thread, fiber or task), so `expectStartup` can ask whether it has returned.
- **Settle after every step.** Before the next step, wait until every request the provider has started has reached the
  fake server, every one the server answers (all but a hung one) has been handled by the provider, and no timer is
  due at the current virtual time, including the events and log lines all this causes.
  With a real socket this can take real time; detect it through a completion hook in the transport seam or by having
  the fake server and the provider count finished responses, never by sleeping a fixed time.
- **Counting steps count since their last check.** `expectRequests`, `expectEvents` and `expectLogs` each look at what
  happened since the previous step of the same kind, or since `start`. A skipped one still ends its window.

### No leaks

In every check, vectors and fixtures included, fail if any log line at any level contains the key, its body, the path
ID or the request path, whether or not the check compares log lines. A hint of the key's last four characters is
allowed.

## Changing the behavior

The suite comes first, providers follow:

1. Open a pull request here that changes SPEC.md and the data together. CI checks the data against the schemas.
2. Once merged, tag a new version. A change that can make a passing provider fail is a new minor version while the
   suite is below 1.0, and a new major version after. Any other change is a patch.
3. Each provider bumps its pin in its own pull request, changing the provider in the same pull request when the new
   version requires it.

A provider never patches its copy of the suite.
