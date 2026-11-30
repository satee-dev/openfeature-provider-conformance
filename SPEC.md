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
- **inherited from Node, owner to confirm**: the promises and the contract are silent, so the value is the one the Node
  provider's README documents.
- **chosen by the suite, owner to confirm**: neither the promises, the contract nor the Node README fixes it, so the
  suite chose it.

Some cases are left **unspecified**: the suite never tests them, and a provider may handle them as it likes, as long
as every other rule on this page still holds.

## Constants

| Constant                                  | Value                                                    | Source                                 |
| ----------------------------------------- | -------------------------------------------------------- | -------------------------------------- |
| Flag file host                            | `https://flags.satee.dev`                                | contract                               |
| Key environment variable                  | `SATEE_SDK_KEY`                                          | owner                                  |
| Startup wait                              | 5 s                                                      | owner                                  |
| Retry interval during the startup wait    | 1 s                                                      | inherited from Node, owner to confirm  |
| Default poll interval                     | 5 s                                                      | inherited from Node, owner to confirm  |
| Shortest poll interval                    | 1 s; a shorter configured value is raised to 1 s         | inherited from Node, owner to confirm  |
| HTTP request timeout                      | 5 s, from sending the request to the end of the body     | chosen by the suite, owner to confirm  |
| Poll interval after a `404` or `403`      | 60 s, or the poll interval if that is longer             | owner (60 s); inherited from Node, owner to confirm (the longer interval) |
| Poll interval after a `429` or `5xx`      | the poll interval; `Retry-After` is not read             | chosen by the suite, owner to confirm  |
| User-Agent                                | `satee-openfeature-<language>/<version>`                 | owner                                  |
| Edge cache lifetime                       | about 60 s                                               | contract (informational, no provider behavior depends on it) |

The host can set the poll interval when it creates the provider. A value that is not a positive number is
unspecified. Source: inherited from Node, owner to confirm.

## The key

- The key is `satee_server_` followed by 24 base58 characters (`123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz`).
  The 24 characters are the key's body. Source: contract.
- The host passes the key when it creates the provider. When it passes none, the provider reads `SATEE_SDK_KEY`. A key
  the host passes wins over the environment. Source: owner (the environment variable); chosen by the suite, owner to
  confirm (which one wins).
- An empty key passed by the host while `SATEE_SDK_KEY` is set is unspecified.
- A missing key, or one that is not exactly a server key, fails when the provider is created, before any request.
  Nothing is trimmed: a key with surrounding whitespace is not a server key. Source: owner.
- A key starting with `satee_client_` is reserved for browser providers and is refused with an error of its own, so
  the host can tell it apart from a mistyped key. Source: contract.
- Configuration errors fall in three categories, which a harness must be able to tell apart: `missing` (no key, or
  an empty one), `client-key` (starts with `satee_client_`) and `invalid` (anything else that is not a server key).
  An empty key may be reported as `missing` or `invalid`. Source: owner and contract; the category names are chosen by
  the suite.
- Creating the provider is the only time it raises. Source: owner.

## The flag file request

- The provider reads `<host>/v1/<path_id>/flags.json`. `path_id` is the first 32 lowercase hex characters of
  `SHA-256("satee-flags-v1:" + body)`, where `body` is the key's body. Source: contract.
- The request is a `GET` without a query string; the edge refuses any query string with `403`. Source: contract.
- It sends `User-Agent: satee-openfeature-<language>/<version>`, where `<language>` is a lowercase name such as `node`
  or `ruby` and `<version>` is the provider package's version. Source: owner.
- Before the provider holds a file, it sends no `If-None-Match`. Once it holds one, it sends `If-None-Match` with that
  file's `ETag`, unchanged. After it rejects a file, it may send the rejected file's `ETag` instead, until it accepts
  another file; a `304` for a rejected file is then a failed poll, not a success. Source: contract (the held file's
  `ETag`); chosen by the suite, owner to confirm (the rejected file's `ETag`).
- The edge sends an `ETag` with every `200`. A `200` without one is unspecified. Source: contract.
- A request that has not delivered its whole body 5 s after it was sent is abandoned and counts as a failed poll.
  Source: chosen by the suite, owner to confirm.
- There is never more than one request in flight. Source: chosen by the suite, owner to confirm.

## Checking a file

A `200` response is accepted only if all of these hold. Source: contract, unless marked.

- The body parses as JSON and is an object.
- `metadata` is an object whose `revision` is an integer from 0 to 2^53 − 1. Unknown keys in `metadata` are ignored.
  A number with a fraction or exponent that is still whole, such as `43.0`, is unspecified.
- `flags` is an object. It may be empty.
- Every flag has a `state` of `"ENABLED"` or `"DISABLED"` and a `defaultVariant` of `"on"` or `"off"`.
- Every flag's `variants` has exactly the keys `on` and `off`, with `on` `true` and `off` `false`. Source: contract
  (the two variants); chosen by the suite, owner to confirm (that other values or extra variants reject the file).
- No flag has a `targeting` key, not even an empty `{}`. Source: contract ("No `targeting`"); that it rejects the
  file is inherited from Node, owner to confirm.
- No object, at any depth, has the same member name twice. Names are compared after decoding escapes, so `"on"` and
  `"\u006fn"` are the same name, and compared exactly, without Unicode normalization. Source: chosen by the suite, owner
  to confirm. JSON parsers disagree on such a file: some refuse it, some keep the first value and most keep the last, so
  providers in different languages would serve different flags from it. The app never writes one, so it can only come
  from a fault, and a fault rejects the file.
- `metadata.revision` is not lower than the revision of the file the provider holds. Source: owner.

A file that fails any check is rejected as a whole: the provider keeps the flags it holds and the poll counts as
failed. Source: owner (held flags are kept); inherited from Node, owner to confirm (the whole file is rejected, and a
lower revision counts as a failed poll rather than being skipped silently).

A flag whose `state` is `"DISABLED"` does not make the file fail; it is evaluated as disabled (see Evaluation).
The contract says the app never writes one. Source: inherited from Node, owner to confirm.

Other keys on a flag, `$schema` and `metadata.publishedAt` are not read. Source: chosen by the suite, owner to
confirm. A file with the same revision as the one held but different flags is unspecified.

## Startup

- Startup begins when the host sets the provider. It ends as soon as a file is accepted, or when the startup wait
  (5 s) runs out, whichever comes first. The host's wait for the provider never raises. Source: owner.
- While startup runs, a failed attempt is retried one retry interval (1 s) after it finished. Source: inherited from
  Node, owner to confirm.
- A `404` or `403` ends startup at once, with no retry inside the wait. Source: inherited from Node, owner to confirm.
- A request still in flight when the wait runs out does not hold startup open. It takes the place of the first poll:
  when it finishes, its outcome is handled as a poll, and no other request starts before then. Source: owner (bounded
  wait); chosen by the suite, owner to confirm (the late outcome).
- Startup that ends with a file leaves the provider `READY`. Source: owner.
- Startup that ends without a file leaves the provider `ERROR`, serving every flag as described under Evaluation. The
  SDK may emit `PROVIDER_READY` as the wait returns; the provider then emits `PROVIDER_ERROR`, and its status is
  `ERROR` by the time that event has been delivered. Source: owner (serves defaults); the status is inherited from
  Node, owner to confirm.
- After startup the provider keeps polling, whether startup got a file or not. Its first poll is scheduled from the
  last request that finished, as the Polling table says for that request's response. Whether a request that
  finishes exactly as the wait runs out counts as part of startup or as the first poll is unspecified. Source: owner (keeps trying); chosen by the suite,
  owner to confirm (the schedule).

## Polling

The next poll is scheduled after the delay the table gives for the last response, counted from when that request
finished, whether it succeeded, failed or timed out. Source: as the Constants table says for each delay; counting from
the end of the request is chosen by the suite, owner to confirm.

| Response                                       | Held flags                 | Poll outcome | Next poll after                  |
| ---------------------------------------------- | -------------------------- | ------------ | -------------------------------- |
| `200`, file accepted                           | replaced at once           | success      | poll interval                    |
| `304` for the held file                        | kept                       | success      | poll interval                    |
| `200` rejected, or `304` for a rejected file   | kept                       | failure      | poll interval                    |
| `404`                                          | kept                       | key error    | 60 s, or poll interval if longer |
| `403`                                          | kept                       | key error    | 60 s, or poll interval if longer |
| `429`, any `5xx`, any other status             | kept                       | failure      | poll interval                    |
| timeout or network error                       | kept                       | failure      | poll interval                    |

The same rejected file served again (same `ETag`) is still a failure. Source: owner.

A replaced set of flags takes effect for every evaluation at once; an evaluation sees the old set or the new one,
never a mix. Source: inherited from Node, owner to confirm.

## Status and events

Statuses follow poll outcomes. Source: owner (stale on failure, key errors slow polling); the mapping to statuses and
error codes is inherited from Node, owner to confirm, except where marked.

- **Success** while `STALE` or `ERROR`: status `READY`, event `PROVIDER_READY`.
- **Failure** while `READY`: status `STALE`, event `PROVIDER_STALE`. This happens on the first failed poll. Source:
  owner ("on failure ... the provider reports itself stale").
  The Node README documents a different rule: `STALE` only on the first failed poll 60 s or more after the last
  successful one. The suite follows the owner's promise; which rule stays is for the owner to confirm.
- **Failure** while `STALE` or `ERROR`: no change, no event.
- **Key error** (`404` or `403`) while `READY` or `STALE`: status `ERROR`, event `PROVIDER_ERROR`.
- **Key error** while `ERROR`: no change, no event.
- **No file at the end of startup**: status `ERROR`, event `PROVIDER_ERROR`.
- `PROVIDER_ERROR` carries `errorCode` `PROVIDER_NOT_READY` while the provider holds no flags, and `GENERAL` while it
  serves held flags.
- The provider never enters `FATAL`; it keeps polling, so a key that starts working again needs no restart.
  Source: owner (never takes the host down, keeps trying).
- **Flags changed**: when an accepted file replaces held flags, the provider emits `PROVIDER_CONFIGURATION_CHANGED`
  with `flagsChanged` listing, in any order, every key that was added or removed, whose `state` changed, or that is
  `ENABLED` in both files and whose `defaultVariant` changed. When no key changed, it emits nothing. Source: owner (the
  host can find out which keys changed); the rest is chosen by the suite, owner to confirm.
- The first file a provider loads emits `PROVIDER_READY` and no `PROVIDER_CONFIGURATION_CHANGED`, also when it
  arrives after startup ended without a file. A later poll that both recovers and replaces held flags emits both
  events, in either order. Source: chosen by the suite, owner to confirm.

## Evaluation

Evaluation reads the flags held in memory and never makes a request or waits on one, including while a request is in
flight. Source: owner.

The first row that matches applies.

| Case                                                     | Value             | Variant         | Reason     | Error code           |
| -------------------------------------------------------- | ----------------- | --------------- | ---------- | -------------------- |
| no flags held (before startup ends, or none loaded yet)  | caller's default  | none            | `ERROR`    | `PROVIDER_NOT_READY` |
| flag absent from the held file                           | caller's default  | none            | `ERROR`    | `FLAG_NOT_FOUND`     |
| flag with `state: "DISABLED"`, any type                  | caller's default  | none            | `DISABLED` | none                 |
| flag asked for as string, number or object               | caller's default  | none            | `ERROR`    | `TYPE_MISMATCH`      |
| flag asked for as boolean                                | the variant value | `on` or `off`   | `STATIC`   | none                 |

Sources: owner (missing flags and type mismatches return the standard errors with the caller's default); inherited
from Node, owner to confirm (the `PROVIDER_NOT_READY` and `DISABLED` rows); chosen by the suite, owner to confirm
(`STATIC`, the reason flagd gives a flag without targeting).

Held flags are served the same way while the provider is `STALE` or `ERROR`. Source: owner.

## Logging

The host can supply the logger. A logger has four levels: `debug`, `info`, `warn` and `error`. Source: owner.

Every line at `info` or above belongs to one of these categories, and nothing else is logged at `info` or above.
Source: inherited from Node, owner to confirm, except where marked.

| Category          | Level   | When                                                                                     |
| ----------------- | ------- | ---------------------------------------------------------------------------------------- |
| `not-ready`       | `error` | startup ended without a file, for a reason other than `404` or `403`                     |
| `key-not-found`   | `error` | a `404` arrives while the provider is not already in `ERROR` for a `404`                  |
| `request-refused` | `error` | a `403` arrives while the provider is not already in `ERROR` for a `403`                  |
| `stale`           | `warn`  | the status becomes `STALE`                                                               |
| `file-rejected`   | `warn`  | a `200` file is rejected, unless the same file (same `ETag`) was rejected since the last successful poll |
| `recovered`       | `info`  | the status returns to `READY` from `STALE` or `ERROR`                                    |

A `404` or `403` that arrives while the provider is already in `ERROR` for another reason is logged even though the
status and events do not change, so the host learns the key is the problem. The provider is in `ERROR` for the last
key error it received since it entered `ERROR`; other failures do not change that. Source: chosen by the suite, owner
to confirm.

Every other failed poll, including failed attempts during startup, is logged at `debug` or not at all. Source:
inherited from Node, owner to confirm.

No log line, at any level, contains the key, the key's body, the path ID or the flag file URL or path. A line may name
the key by its last four characters. Source: owner (the key, the URL and the path ID never appear in logs);
inherited from Node, owner to confirm (the last-four hint).

The category is not part of the line's wording, and the suite never checks wording. How a harness tells a line's
category is up to the harness and its provider.
