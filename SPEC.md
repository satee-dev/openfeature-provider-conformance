# Satee provider behavior

This is what every Satee OpenFeature provider does, whatever its language. The vectors, fixtures and scenarios in
this repository check it, and where they and this page disagree, this page is right and the data has a bug.

Terms come from the [OpenFeature specification](https://openfeature.dev/specification/): provider statuses
(`NOT_READY`, `READY`, `STALE`, `ERROR`, `FATAL`), provider events (`PROVIDER_READY`, `PROVIDER_STALE`,
`PROVIDER_ERROR`, `PROVIDER_CONFIGURATION_CHANGED`), event details (`errorCode`, `flagsChanged`), resolution reasons
and error codes.

## Where each rule comes from

Every constant and rule below ends with its source, or sits under a heading or table that names one:

- **owner**: a promise Satee makes to its users.
- **contract**: the flag delivery contract between the Satee app, the edge at `flags.satee.dev` and providers.
- **owner decision, YYYY-MM-DD**: the promises and the contract are silent, or the owner changes a rule they set; the
  suite proposed a rule, taken from the Node provider's README or chosen for the suite, or the owner set it, on that
  date. A decision that reverses an earlier rule, whatever its source, names it, and the earlier rule stays described
  next to the new one.

Some cases are left **unspecified**: the suite never tests them, and a provider may handle them as it likes, as long
as every other rule on this page still holds.

## Constants

| Constant                                  | Value                                                    | Source                                 |
| ----------------------------------------- | -------------------------------------------------------- | -------------------------------------- |
| Flag file host                            | `https://flags.satee.dev`                                | contract                               |
| Key environment variable                  | `SATEE_SDK_KEY`                                          | owner                                  |
| Startup wait                              | 5 s                                                      | owner                                  |
| Retry interval during the startup wait    | 1 s                                                      | owner decision, 2026-11-30  |
| Default poll interval                     | 5 s                                                      | owner decision, 2026-11-30  |
| Shortest poll interval                    | 1 s; a shorter configured value is raised to 1 s         | owner decision, 2026-11-30  |
| HTTP request timeout                      | 5 s, from sending the request to the end of the body     | owner decision, 2026-11-30  |
| Poll interval after a `404` or `403`      | 60 s, or the poll interval if that is longer             | owner (60 s); owner decision, 2026-11-30 (the longer interval) |
| Poll interval after a `429` or `503`      | the poll interval, or longer if `Retry-After` asks for it (see Retry-After) | owner decision, 2026-11-30  |
| Poll interval after any other `5xx`       | the poll interval; `Retry-After` is not read             | owner decision, 2026-11-30  |
| User-Agent                                | `satee-openfeature-<language>/<version>`                 | owner                                  |
| Stale bound                               | poll interval + key-error back-off + 15 s; 80 s at the default poll interval (see Stale bound) | owner decision, 2026-12-01 |
| Latest `STALE` after the bound passes     | 1 s                                                      | owner decision, 2026-12-01 |
| Edge cache lifetime                       | about 60 s                                               | contract (informational, no provider behavior depends on it) |

The host can set the poll interval when it creates the provider. A value that is not a positive number is
unspecified. Source: owner decision, 2026-11-30.

## The key

- The key is `satee_server_` followed by 24 base58 characters (`123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz`).
  The 24 characters are the key's body. Source: contract.
- The host passes the key when it creates the provider. When it passes none, the provider reads `SATEE_SDK_KEY`. A key
  the host passes wins over the environment. Source: owner (the environment variable); owner decision, 2026-11-30 (which
  one wins).
- An empty key passed by the host while `SATEE_SDK_KEY` is set is unspecified.
- A missing key, or one that is not exactly a server key, fails when the provider is created, before any request.
  Nothing is trimmed: a key with surrounding whitespace is not a server key. Source: owner.
- A key starting with `satee_client_` is reserved for browser providers and is refused with an error of its own, so
  the host can tell it apart from a mistyped key. Source: contract.
- Configuration errors fall in three categories, which a harness must be able to tell apart: `missing` (no key, or
  an empty one), `client-key` (starts with `satee_client_`) and `invalid` (anything else that is not a server key).
  An empty key may be reported as `missing` or `invalid`. Source: owner and contract; the category names are an owner
  decision, 2026-11-30.
- Creating the provider is the only time it raises. Source: owner.

## The flag file request

- The provider reads `<host>/v2/<path_id>/flags.json`. `path_id` is the first 32 lowercase hex characters of
  `SHA-256("satee-flags-v1:" + body)`, where `body` is the key's body. The `v1` inside the hashed string belongs to
  the path ID and stays as it is; only the first path segment names the file format. Source: contract (the path ID);
  owner decision, 2026-12-02 (the `/v2/` file).
- The edge publishes the same flags under `/v1/` too, for providers released before the `/v2/` file. A `/v1/` file has
  no `targeting`, and a flag rolled out to a share of users appears there as off for everyone. A provider following
  this page never reads `/v1/`. Source: owner decision, 2026-12-02. Before that decision providers read
  `<host>/v1/<path_id>/flags.json`, under the rule that no flag has `targeting` (see Checking a file). Source of that
  rule: contract.
- The request is a `GET` without a query string; the edge refuses any query string with `403`. Source: contract.
- It sends `User-Agent: satee-openfeature-<language>/<version>`, where `<language>` is a lowercase name such as `node`
  or `ruby` and `<version>` is the provider package's version. Source: owner.
- Before the provider holds a file, it sends no `If-None-Match`. Once it holds one, it sends `If-None-Match` with that
  file's `ETag`, unchanged. After it rejects a file, it may send the latest rejected file's `ETag` instead, until it
  accepts another file; a `304` for a rejected file is then a failed poll, not a success. Source: contract (the held
  file's `ETag`); owner decision, 2026-11-30 (the rejected file's `ETag`).
- The edge sends an `ETag` with every `200`. A `200` without one is unspecified, except whether its rejection is logged
  (see Polling). Source: contract (an `ETag` on every `200`); owner decision, 2026-12-01 (logging a rejection without
  one).
- A request that has not delivered its whole body 5 s after it was sent is abandoned and counts as a failed poll.
  Source: owner decision, 2026-11-30.
- There is never more than one request in flight. Source: owner decision, 2026-11-30.

## Checking a file

A `200` response is accepted only if all of these hold. Source: contract, unless marked.

- The body parses as JSON and is an object.
- `metadata` is an object whose `revision` is an integer from 0 to 2^53 − 1. Unknown keys in `metadata` are ignored.
  A number with a fraction or exponent that is still whole, such as `43.0`, is unspecified.
- `flags` is an object. It may be empty.
- Every flag has a `state` of `"ENABLED"` or `"DISABLED"` and a `defaultVariant` of `"on"` or `"off"`.
- Every flag's `variants` has exactly the keys `on` and `off`, with `on` `true` and `off` `false`. Source: contract
  (the two variants); owner decision, 2026-11-30 (that other values or extra variants reject the file).
- A flag either has no `targeting` key, or it is rolled out: its `targeting` is equal, key order ignored, to
  `{"fractional": [["on", N], ["off", W]]}`, where N and W are integers from 0 to 100 that sum to 100, and its
  `defaultVariant` is `"off"`. N is the flag's share. Any other `targeting` rejects the file, whatever the flag's
  `state`, among them: `{}`, `null`, another operator or an extra key next to `fractional`, a first element saying
  what to bucket on, `off` before `on`, more or fewer than two buckets, other variant names, weights that are missing,
  negative, not integers or do not sum to 100, and `defaultVariant: "on"` with `targeting`. A weight written as a
  whole number with a fraction or exponent, such as `10.0` or `1e1`, is unspecified. Source: owner decision, 2026-12-02. Writing every share in exactly one way
  keeps the rule exact for every provider, and keeps a provider from running other JSON Logic taken from a file.
  The app writes a rolled-out flag only for shares from 1 to 99; at 0 and 100 it writes a plain flag with
  `defaultVariant` `"off"` or `"on"`, but a provider accepts the rolled-out form at 0 and 100 too. Source: owner
  decision, 2026-12-02.
  Before 2026-12-02 no flag had a `targeting` key, not even an empty `{}`, and any `targeting` rejected the file.
  Source of that rule: contract ("No `targeting`"); that it rejected the file was an owner decision, 2026-11-30.
  A `/v1/` file still follows it.
- No object, at any depth, has the same member name twice. Names are compared after decoding escapes, so `"on"` and
  `"\u006fn"` are the same name, and compared exactly, without Unicode normalization. Source: owner decision,
  2026-11-30. JSON parsers disagree on such a file: some refuse it, some keep the first value and most keep the last, so
  providers in different languages would serve different flags from it. The app never writes one, so it can only come
  from a fault, and a fault rejects the file.
- `metadata.revision` is not lower than the revision of the file the provider holds. Source: owner.

A file that fails any check is rejected as a whole: the provider keeps the flags it holds and the poll counts as
failed. Source: owner (held flags are kept); owner decision, 2026-11-30 (the whole file is rejected, and a
lower revision counts as a failed poll rather than being skipped silently).

A flag whose `state` is `"DISABLED"` does not make the file fail; it is evaluated as disabled (see Evaluation).
The contract says the app never writes one. Source: owner decision, 2026-11-30. The same holds for a rolled-out flag
whose `state` is `"DISABLED"`. Source: owner decision, 2026-12-02.

Other keys on a flag, `$schema` and `metadata.publishedAt` are not read. Source: owner decision, 2026-11-30. A file with
the same revision as the one held but different flags is unspecified.

## Startup

- Startup begins when the host sets the provider. It ends as soon as a file is accepted, or when the startup wait
  (5 s) runs out, whichever comes first. The host's wait for the provider never raises. Source: owner.
- While startup runs, a failed attempt is retried one retry interval (1 s) after it finished, or later when a `429` or
  `503` asks for it with `Retry-After` (see Retry-After). A retry that would fall after the wait runs out is not sent
  within startup. Source: owner decision, 2026-11-30.
- A `404` or `403` ends startup at once, with no retry inside the wait. Source: owner decision, 2026-11-30.
- A request still in flight when the wait runs out does not hold startup open. It takes the place of the first poll:
  when it finishes, its outcome is handled as a poll, and no other request starts before then. Source: owner (bounded
  wait); owner decision, 2026-11-30 (the late outcome).
- Startup that ends with a file leaves the provider `READY`. Source: owner.
- Startup that ends without a file leaves the provider `ERROR`, serving every flag as described under Evaluation. The
  SDK may emit `PROVIDER_READY` as the wait returns; the provider then emits `PROVIDER_ERROR`, and its status is `ERROR`
  by the time that event has been delivered. Source: owner (serves defaults); the status is an owner decision,
  2026-11-30.
- After startup the provider keeps polling, whether startup got a file or not. Its first poll is scheduled from the last
  request that finished, as the Polling table says for that request's response. Whether a request that finishes exactly
  as the wait runs out counts as part of startup or as the first poll is unspecified. Source: owner (keeps trying);
  owner decision, 2026-11-30 (the schedule).

## Polling

The next poll is scheduled after the delay the table gives for the last response, counted from when that request
finished, whether it succeeded, failed or timed out. Source: as the Constants table says for each delay; counting from
the end of the request is an owner decision, 2026-11-30.

| Response                                       | Held flags                 | Poll outcome | Next poll after                  |
| ---------------------------------------------- | -------------------------- | ------------ | -------------------------------- |
| `200`, file accepted                           | replaced at once           | success      | poll interval                    |
| `304` for the held file                        | kept                       | success      | poll interval                    |
| `200` rejected, or `304` for a rejected file   | kept                       | failure      | poll interval                    |
| `404`                                          | kept                       | key error    | 60 s, or poll interval if longer |
| `403`                                          | kept                       | key error    | 60 s, or poll interval if longer |
| `429` or `503`                                 | kept                       | failure      | poll interval, or later by `Retry-After` |
| any other `5xx`, any other status              | kept                       | failure      | poll interval                    |
| timeout or network error                       | kept                       | failure      | poll interval                    |

The provider remembers the latest file it rejected: its `ETag` and why it was rejected. Rejecting another file replaces
it, and accepting a file forgets it; nothing else does, not a `304` for the held file and not any other poll outcome. A
`200` with the remembered `ETag` is that file served again: still a failure, and not logged as rejected again. Whether
the provider reads its body again is unspecified. A file without an `ETag` counts as served again when the remembered
file had none too and this one is rejected for the same reason; how finely reasons are told apart is up to the provider.
So with bad files A, B, A served in turn, the second A is logged as rejected again, while A served twice in a row is
logged once. Source: owner (a file served again is still a failure); owner decision, 2026-12-01 (only the latest
rejected file is remembered, until a file is accepted).

### Retry-After

A `429` or `503` may carry a `Retry-After` header asking the provider to wait before its next request. Source: owner
decision, 2026-11-30, for this whole section.

- The provider reads it in both forms HTTP defines: a whole number of seconds (digits only, such as `120`), or an
  HTTP-date in the IMF-fixdate form (such as `Mon, 30 Nov 2026 00:00:30 GMT`), whose wait is that date minus the
  time the request finished.
- The next request is sent after the longer of the usual delay (the poll interval, or the retry interval during
  startup) and the `Retry-After` wait, but never later than the key-error back-off: 60 s, or the poll interval if that
  is longer. A wait above that, however large, is cut to it.
- A wait shorter than the usual delay, including `0` and a date in the past, changes nothing.
- The wait applies to the next request only. After it, the usual delays apply again until another response asks for one.
- A missing or invalid header changes nothing. Invalid means anything that is neither form, such as `soon`, `1.5`,
  `20abc`, `1e2`, `+30`, `30s`, `-5`, an ISO 8601 date or an empty value.
- `Retry-After` on any other status, including `500` and `502`, is not read.
- The response is still a failed poll, with the status, events and logs any failure gets.

Unspecified: the two obsolete HTTP-date forms (RFC 850 and asctime), and a response with more than one `Retry-After`.

A replaced set of flags takes effect for every evaluation at once; an evaluation sees the old set or the new one,
never a mix. Source: owner decision, 2026-11-30.

## Status and events

Statuses follow poll outcomes and the age of the held flags. Source: owner (stale on failure, key errors slow
polling); when failures make the provider stale is an owner decision, 2026-12-01 (see Stale bound); the mapping to
statuses and error codes is an owner decision, 2026-11-30, except where marked.

- **Success** while `STALE` or `ERROR`: status `READY`, event `PROVIDER_READY`.
- **Failure** while `READY`: no change, no event; the held flags keep ageing. Source: owner decision, 2026-12-01.
- **Held flags older than the stale bound** while `READY`: status `STALE`, event `PROVIDER_STALE` (see Stale bound).
  Source: owner decision, 2026-12-01.
- **Failure** while `STALE` or `ERROR`: no change, no event.
- **Key error** (`404` or `403`) while `READY` or `STALE`: status `ERROR`, event `PROVIDER_ERROR`.
- **Key error** while `ERROR`: no change, no event.
- **No file at the end of startup**: status `ERROR`, event `PROVIDER_ERROR`.
- `PROVIDER_ERROR` carries `errorCode` `PROVIDER_NOT_READY` while the provider holds no flags, and `GENERAL` while it
  serves held flags.
- The provider never enters `FATAL`; it keeps polling, so a key that starts working again needs no restart.
  Source: owner (never takes the host down, keeps trying).
- **Flags changed**: when an accepted file replaces held flags, the provider emits `PROVIDER_CONFIGURATION_CHANGED`
  with `flagsChanged` listing, in any order, every key:
  - that was added or removed;
  - whose `state` changed;
  - that is `ENABLED` in both files and whose `defaultVariant` changed, whose share changed, or that went from plain to
    rolled out or back.

  When no key changed, it emits nothing. A flag `DISABLED` in both files whose share changed, or that went between
  plain and rolled out, is unspecified. Source: owner (the host can find out which keys changed); owner decision,
  2026-12-02 (shares, and going between plain and rolled out); the rest is an owner decision, 2026-11-30.
- The first file a provider loads emits `PROVIDER_READY` and no `PROVIDER_CONFIGURATION_CHANGED`, also when it
  arrives after startup ended without a file. A later poll that both recovers and replaces held flags emits both
  events, in either order. Source: owner decision, 2026-11-30.

### Stale bound

Source: owner decision, 2026-12-01, for this whole section. It reverses the owner decision of 2026-11-30 described at
its end.

- The age of the held flags is the time since the last successful poll finished. A successful poll is a `200` whose
  file was accepted or a `304` for the held file; the request that ends startup with a file is one. A rejected file, a
  `304` for a rejected file, a timeout, a network error and every response the Polling table counts as a failure leave
  the age growing.
- The stale bound is the poll interval, plus the key-error back-off (60 s, or the poll interval if that is longer),
  plus 15 s: 80 s at the default poll interval of 5 s.
- While the provider is `READY`, it becomes `STALE` once the age passes the bound: no earlier than when the age reaches
  the bound, and no later than 1 s after. Where in that second is up to the provider, and so is whether a poll that
  succeeds or gets a key error within it is preceded by `STALE`.
- The provider does not wait for a poll to finish to notice: the bound can pass while a request is in flight or during
  a long `Retry-After` wait, so it keeps a timer.
- While the provider is `STALE` or `ERROR`, the age changes nothing. Only a successful poll returns the provider to
  `READY` from `STALE` or `ERROR`, and it starts the age again from zero.

Why this value. After a successful poll, one failed poll can hold off the next success for at most:

1. the poll interval, until the failing poll is sent;
2. 5 s, the request timeout, for the failing poll to end;
3. the key-error back-off, the longest delay before the next request, since `Retry-After` is cut to it;
4. 5 s, the request timeout, for the next poll, which succeeds, to end.

That is the poll interval + the key-error back-off + 10 s, 75 s at the default poll interval, and the age stays below
it. The bound adds 5 s, one more request timeout, for timers that fire late in a real runtime, so one failed poll never
makes a provider `STALE`. Without failures the age never passes the poll interval + 5 s.

The host can set the poll interval, which is never shorter than 1 s (see Constants), and the longest gap one failed
poll causes grows with it, so the bound grows too. An unbroken run of failures is reported within about two minutes of
the last success for poll intervals up to 45 s; with a longer interval it is necessarily reported later.

| Poll interval    | 1 s  | 5 s (default) | 20 s | 45 s  | 60 s  | 90 s  | 120 s |
| ---------------- | ---- | ------------- | ---- | ----- | ----- | ----- | ----- |
| Stale bound      | 76 s | 80 s          | 95 s | 120 s | 135 s | 195 s | 255 s |

History. Before 2026-12-01 the provider became `STALE` on its first failed poll: owner ("on failure ... the provider
reports itself stale"), confirmed by an owner decision on 2026-11-30 over a rule that waited 60 s after the last
successful poll. The owner reversed it on 2026-12-01. Single failed polls, while the held flags were only seconds older
than usual, made a provider flap between `STALE` and `READY`, so every host listening for `PROVIDER_STALE` would have
had to debounce it. A retry within the failed poll was considered and not taken: it hides only a dropped connection,
not a timeout or a `503`, and adds load when the service is struggling.

## Evaluation

Evaluation reads the flags held in memory and never makes a request or waits on one, including while a request is in
flight. Source: owner.

The first row that matches applies. A plain flag is one without `targeting`; a rolled-out flag has the `targeting`
described under Checking a file, with its share N. The targeting key is the one in the evaluation context the SDK hands
the provider.

| Case                                                                               | Value             | Variant           | Reason            | Error code           |
| ---------------------------------------------------------------------------------- | ----------------- | ----------------- | ----------------- | -------------------- |
| no flags held (before startup ends, or none loaded yet)                            | caller's default  | none              | `ERROR`           | `PROVIDER_NOT_READY` |
| flag absent from the held file                                                     | caller's default  | none              | `ERROR`           | `FLAG_NOT_FOUND`     |
| flag with `state: "DISABLED"`, any type                                            | caller's default  | none              | `DISABLED`        | none                 |
| flag asked for as string, number or object                                         | caller's default  | none              | `ERROR`           | `TYPE_MISMATCH`      |
| rolled-out flag asked for as boolean, targeting key a non-empty string             | the variant value | by bucket (below) | `TARGETING_MATCH` | none                 |
| rolled-out flag asked for as boolean, targeting key missing, empty or not a string | `false`           | `off`             | `DEFAULT`         | none                 |
| plain flag asked for as boolean                                                    | the variant value | `on` or `off`     | `STATIC`          | none                 |

Sources: owner (missing flags and type mismatches return the standard errors with the caller's default); owner decision,
2026-11-30 (the `PROVIDER_NOT_READY` and `DISABLED` rows, and `STATIC`, the reason flagd gives a flag without
targeting); owner decision, 2026-12-02 (the two rolled-out rows).

`TARGETING_MATCH` is what flagd gives any targeting result. A caller without a usable targeting key gets the flag's
own `off` value, not its default and not an error: an error code would make both the Node and the Ruby SDK replace the
value with the caller's default, so a caller passing `true` would switch a 10% rollout on for every keyless request,
and would run error hooks on each one. Since a rolled-out flag's weights always sum to 100, `DEFAULT` on a rolled-out
flag always means the targeting key was missing, empty or not a string. A number, such as a numeric user ID, is not a
string and counts as missing. Source: owner decision, 2026-12-02.

At 0 and 100 the app writes plain flags (see Checking a file), so keyless callers get `off` at every share from 1 to
99 and `on` at 100: going from 99% to 100% switches them on, going from 0% to 1% leaves them off. Source: owner
decision, 2026-12-02.

Held flags are served the same way while the provider is `STALE` or `ERROR`. Source: owner.

### Rollout bucketing

Source: owner decision, 2026-12-02, for this whole section.

Given the flag key F, the flag's key in the file's `flags` object, and the targeting key K, both Unicode strings, a
rolled-out flag with share N gives:

1. **Input.** The bytes `0x82 ‖ text(F) ‖ text(K)`: the CBOR encoding of the array `[F, K]`. `0x82` is a CBOR array of
   two items. `text(s)` is a CBOR text string: the UTF-8 bytes of `s`, exactly as given, after a header for their
   length `n`:
   - `n < 24`: the single byte `0x60 + n`;
   - `n < 2^8`: `0x78`, then `n` as 1 byte;
   - `n < 2^16`: `0x79`, then `n` as 2 big-endian bytes;
   - `n < 2^32`: `0x7a`, then `n` as 4 big-endian bytes.

   This is RFC 8949 core deterministic encoding for these two values, so no CBOR library is needed. Strings are not
   trimmed, case-folded or Unicode-normalized: `é` written as U+00E9 and as `e` + U+0301 are different keys. A string
   that is not valid Unicode, such as one holding a lone surrogate, is unspecified.
2. **Hash.** `h` = MurmurHash3 x86 32-bit of the input with seed 0, read as an unsigned 32-bit integer.
3. **Bucket.** `(h × 100) >> 32`, computed in 64-bit or arbitrary-precision integers, giving 0 to 99. There is no
   floating point and no rounding: the shift is exact floor division by 2^32.
4. **Variant.** `on` if the bucket is below N, otherwise `off`.

For example, F = `rollout-4` and K = `user-00040` give the input `82 69 726f6c6c6f75742d34 6a 757365722d3030303430`,
`h` = 31249428 and bucket 0, so that key is `on` at every share from 1 up. `vectors/rollout.json` has more keys with
their input, hash and bucket, including the edges at 10 and 50, a key on each side of the 23/24-byte and the 255/256-byte
header changes, and keys that are not ASCII.

What follows from it:

- A key always lands in the same bucket for a given flag, in every provider and process.
- Raising N only adds keys: a key `on` at N is `on` at every higher share. Lowering N only removes them.
- The flag key is part of the input, so two flags at the same share are `on` for independent sets of keys, not the
  same ones. `vectors/rollout.json` holds a second flag, `rollout-5`, which a fixture rolls out to 10% next to
  `rollout-4`, and each of the two is `on` for keys the other is `off` for. A provider that leaves the flag key out of
  the input, or reuses one flag's result for another, fails them.
- About N% of keys are `on`, not exactly N%. For the fixtures' flag `rollout-4` and the keys `user-00000` to
  `user-09999`, 1,002 are `on` at 10% and 4,994 at 50%, and the count is within 0.36 points of N at every share from
  0 to 100. That holds for this pair, not for every flag: for arbitrary flag keys on the same 10,000 keys, about one in
  four strays more than a point from N at some share.

This is the bucketing of flagd's `fractional` shorthand since flagd 0.19.0, and of flagd-core JS 5.0.0. Older flagd and
flagd-core releases hashed other inputs and give different buckets, and flagd-core has changed its bucketing in two
major versions, so this page, not flagd, defines the buckets. A provider that evaluates with a flagd library passes the
rollout vectors with the version it pins and checks them again when it upgrades.

## Logging

The host can supply the logger. A logger has four levels: `debug`, `info`, `warn` and `error`. Source: owner.

Every line at `info` or above belongs to one of these categories, and nothing else is logged at `info` or above.
Source: owner decision, 2026-11-30, except where marked.

| Category          | Level   | When                                                                                     |
| ----------------- | ------- | ---------------------------------------------------------------------------------------- |
| `not-ready`       | `error` | startup ended without a file, for a reason other than `404` or `403`                     |
| `key-not-found`   | `error` | a `404` arrives while the provider is not already in `ERROR` for a `404`                  |
| `request-refused` | `error` | a `403` arrives while the provider is not already in `ERROR` for a `403`                  |
| `stale`           | `warn`  | the status becomes `STALE`                                                               |
| `file-rejected`   | `warn`  | a `200` file is rejected, unless it is the rejected file served again (see Polling)      |
| `recovered`       | `info`  | the status returns to `READY` from `STALE` or `ERROR`                                    |

A `404` or `403` that arrives while the provider is already in `ERROR` for another reason is logged even though the
status and events do not change, so the host learns the key is the problem. The provider is in `ERROR` for the last
key error it received since it entered `ERROR`; other failures do not change that. Source: owner decision, 2026-11-30.

Every other failed poll, including failed attempts during startup, is logged at `debug` or not at all. Source:
owner decision, 2026-11-30.

No log line, at any level, contains the key, the key's body, the path ID or the flag file URL or path. A line may name
the key by its last four characters. Source: owner (the key, the URL and the path ID never appear in logs);
owner decision, 2026-11-30 (the last-four hint).

The category is not part of the line's wording, and the suite never checks wording. How a harness tells a line's
category is up to the harness and its provider.
