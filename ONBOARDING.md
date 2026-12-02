# Onboarding a provider

A Satee provider in a new language is done when its harness runs this suite and every check passes or is reported as
skipped for a capability its provider lacks (see Capabilities and reporting). This page says how to pin the suite, which
test seams the provider needs, and what the harness does.

Server providers and public-key providers (see SPEC.md) run the same scenarios, fixtures and rollout vectors. They
differ in the key vectors and path ID vectors they read and in the key a check starts with, as each section below says.

## Pin the suite

Pin a tag (such as `v0.1.0`) or a commit SHA, never a branch, so a change here never changes a provider's results by
itself. A git submodule at the tag is the simplest way; vendoring a copy or downloading the tag's tarball in CI works
too. The harness reads these files:

| Path                           | What it holds                                                                           |
|--------------------------------|-----------------------------------------------------------------------------------------|
| `vectors/keys.json`            | keys and whether creating a server provider with them succeeds                          |
| `vectors/public-keys.json`     | keys and whether a public-key provider accepts them, or the category it refuses them in |
| `vectors/path-ids.json`        | key bodies and the path ID and request path each one gives as a server key              |
| `vectors/public-path-ids.json` | the same bodies and the path ID and request path each one gives as a public key         |
| `vectors/rollout.json`         | targeting keys and their variant per flag and share, and contexts without a key         |
| `vectors/rollout-10000.json`   | 10,000 targeting keys and their variant at 10% and 50%                                  |
| `fixtures/flag-files/`         | `manifest.json`, and the valid and broken flag files it and the scenarios name          |
| `scenarios/*.json`             | HTTP scenarios on a virtual clock                                                       |
| `capabilities.json`            | the capability tags a scenario or step can require                                      |

Each data file's schema in `schema/` describes its fields, and the scenario schema defines what each step does.
SPEC.md is the behavior in words. Where the data and SPEC.md disagree, SPEC.md is right: open an issue here so the data
is fixed, and mark the affected check as a known failure until a new tag lands.

## Seams the provider exposes

Whether a seam is public or test-only is the provider's call. The harness needs to:

- **Point requests at a fake server.** A base URL option or a transport the harness replaces. The fake server sees
  the method, path and headers of each request and answers as the scenario says. For a browser provider the harness
  also sees how the request asks to be sent: its credentials, referrer and cache mode.
- **Control time.** Every timer the provider uses runs on a clock the harness drives: the startup wait, the retry, the
  poll interval, the slower interval after a `404` or `403`, the HTTP request timeout and the stale bound. The timeout
  must run on that clock, not on the HTTP library's own timeout option: a request that hangs times out when the virtual
  clock passes 5 s, not after 5 real seconds.
  The provider also reads the current time from that clock when it works out the wait an HTTP-date `Retry-After` asks
  for. The virtual clock's wall time starts at a whole second, and the fake server writes a `retryAfter` given as
  `dateInSeconds` as an IMF-fixdate that many seconds after the clock's time when it answers.
- **Hide and show the app.** For a public-key provider, the harness sets whether the app is visible and tells the
  provider when that changes, through a seam in place of the runtime's visibility state and its change event: for a
  browser provider, the page's.
- **Stand in for storage.** For a public-key provider, the harness supplies the storage the provider keeps its copy in.
  It can make every access throw, make it missing, or make every write throw, as `page.storage` says. It can put in a
  copy of a fixture saved at a given time, for the provider's own public key or another, or an entry the provider cannot
  read, and read the provider's copy and the time it was saved back, all in the provider's own format. That time is on
  the virtual clock.
- **Supply the logger.** The harness captures every line with its level and message, and tells each line's category
  (one of the categories in SPEC.md's logging table) by a stable message prefix, a field, or a lookup it keeps.
  Scenarios compare categories, never wording.
- **Tell configuration errors apart.** For a server provider, map whatever creating the provider raises to `missing`,
  `client-key` or `invalid`. A public-key provider raises nothing: tell its refusal's category, `missing`, `server-key`
  or `invalid`, from its `key-refused` log line or a seam it exposes.

## Capabilities and reporting

The harness declares which tags in `capabilities.json` its provider supports: what its OpenFeature SDK can do, and for a
public-key provider, what its runtime (such as the browser) and the flag host allow. A scenario or step whose `requires`
lists a tag the harness lacks is skipped. The same rule covers the vector and fixture checks below wherever they need a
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
- `request-headers` gates only the `headers` and `absentHeaders` of an `expectRequests` step. A harness without it
  still checks the count and path, and reports the header part as skipped, by the step's name followed by `headers`
  (for example `startup-404 #3 expectRequests headers`). Every server provider has it, and so does a public-key
  provider that is not a browser provider; a browser provider lacks it.
- A harness without `retry-after` sends no `Retry-After` header with any response, as a browser shows a response whose
  header the flag host does not expose to page script. Every server provider has it, and so does a public-key
  provider that is not a browser provider.
- If a provider lacks a capability its SDK, its runtime (such as its browser) and the flag host allow, that is a bug in
  the provider, not a skip.

## What the harness does

Every check runs against a fresh provider, fake server, clock and logger, with `SATEE_SDK_KEY` unset unless the check
sets it, and restores the environment afterwards. A public-key provider is created outside development, so it never
warns about missing flags, unless a scenario's `options` set `development`. In fixture runs and scenarios, the provider
is created at `start`.

### Key vectors

A server provider runs `vectors/keys.json`. For each vector, set `SATEE_SDK_KEY` to `env` (leave it unset when `env` is
absent), create the provider with `option` as its key (no key when `option` is absent), and compare:

- `accepted`: creating succeeds, and once started against the fake server, its first request asks for `path`.
- `rejected`: creating fails before any request, with an error in one of the `errors` categories.

A public-key provider runs `vectors/public-keys.json` instead. For each vector, set `SATEE_SDK_KEY` to `env` (leave it
unset when `env` is absent), create the provider with `option` as its key (no key when `option` is absent), start it
against the fake server, and compare:

- `accepted`: its first request asks for `path`.
- `refused`: creating and starting raise nothing, and once settled:
  - startup has completed;
  - its category is one of `errors`;
  - the status is `FATAL`, which needs `status`;
  - the events are `PROVIDER_ERROR` with `errorCode` `PROVIDER_FATAL`, and optionally `PROVIDER_READY`, which needs
    `events`;
  - the lines at `info` or above are exactly one `key-refused` at `error`, which needs `logs`;
  - a boolean evaluation of `new-checkout` with default `true` returns `true`, reason `ERROR` and error code
    `PROVIDER_FATAL`;
  - after advancing the clock 10 minutes, the fake server has still received no request;
  - with `context`, after setting a context with targeting key `user-00040`: the status is `FATAL` again, which needs
    `status`, and `PROVIDER_ERROR` with `errorCode` `PROVIDER_FATAL` has been delivered once more, which needs
    `events`.

### Path-ID vectors

Check every entry, either as the request path a provider created with `satee_server_` + body asks for, or by comparing
the provider's path ID function with `pathId`. A public-key provider checks `vectors/public-path-ids.json` the same way,
with `satee_client_` + body.

### Flag file fixtures

Each fixture runs as a short scenario, with the same step semantics as the scenario files:

1. `serve` base with one ETag, `start` with key `satee_server_7Rq2mXv9KpL4nTz8WbY3cHd6` (a public-key provider:
   `satee_client_7Rq2mXv9KpL4nTz8WbY3cHd6`) and no options, and expect startup completed and one request.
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

Run each scenario's steps in order. A public-key provider's app starts as `page` describes: visible, with working
storage that holds no copy, for whatever is left out. Its storage is fresh for every check, so no copy carries over from
another. At `start`, create the provider with `sdkKey` as its key option and `options` mapped to the provider's own
options (`pollIntervalMs` is in milliseconds; convert it if the provider takes another unit). Rules that apply to every
step:

- **A public-key provider uses the public key.** Every scenario's `sdkKey` is a server key. A public-key provider starts
  with `satee_client_` followed by the same body instead, and wherever a step names the request path, it expects the
  path `vectors/public-path-ids.json` gives for that body.
- **A browser provider sees what page script sees.** The fake server leaves the `ETag` header out of every response to
  a browser provider. A browser provider never sends `If-None-Match`, so wherever a server provider could get a `304`,
  it gets a `200` with the file.
- **Evaluate with the step's targeting key.** An `evaluate` step with `targetingKey` passes an evaluation context with
  that targeting key; one without passes a context with no targeting key.
  In an SDK that holds one evaluation context instead of taking one with each evaluation, as the web SDK does, the
  harness evaluates through the SDK when the step's targeting key matches the context the SDK holds (none, until a
  `setContext` step sets one). Otherwise it calls the provider's resolution method with the step's context, as the SDK
  would, and compares what that returns, so an `evaluate` step never changes the SDK's context.
- **Start in the background.** `start` hands the provider to the SDK with the call that waits for it to be ready, and
  runs that call in the background (a thread, fiber or task), so `expectStartup` can ask whether it has returned.
- **Settle after every step.** Before the next step, wait until every request the provider has started has reached the
  fake server, every one the server answers (all but a hung one) has been handled by the provider, and no timer is
  due at the current virtual time, including the events and log lines all this causes.
  With a real socket this can take real time; detect it through a completion hook in the transport seam or by having
  the fake server and the provider count finished responses, never by sleeping a fixed time.
- **Counting steps count since their last check.** `expectRequests`, `expectEvents` and `expectLogs` each look at what
  happened since the previous step of the same kind, or since `start`. A skipped one still ends its window.

### Plain requests

In every check, vectors and fixtures included, fail if a request from a browser provider sets any header, asks to
send credentials or a referrer, or does not ask the HTTP cache to revalidate (fetch cache mode `no-cache`).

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
