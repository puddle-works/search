# 0001. Search is its own component

## Status

Accepted, 1 December 2026. Mark approved S1–S8 (a) of the proposal "Search as
its own component".

## Context

Three places worked out "what already exists" for a request:

- Capture searched the registry on every new request (its ADR 0022), with logic
  moved from puddlerouter.
- puddlerouter has its own copy, `searchExtensions`.
- Harvester worked out each extension's adoption barriers (its ADR 0002).

Mark asked for search to come out of Capture, with the two talking to each
other. The Puddleworks rules (Capture's ADR 001) are that apps share no code,
don't read each other's data, each runs alone, and meet through versioned file
contracts.

## Decision

1. Search is a swamp extension of its own, `@puddleworks/search`, in a public
   MIT repository. It only reads: the registry through the swamp CLI, and review
   rubrics from GitHub. It holds no requests and calls nobody.
2. Callers run its methods as their own swamp run and read the JSON result,
   `puddleworks.dev/search-result/v1`. Capture does this for every new request.
   Builders, and Harvester from point 3, run it when they need it.
3. The barrier rules and their readers move here from Harvester, with their
   tests, so they are worked out in one place.
4. Scope: the organisation's collectives first, then the whole registry, up to
   `max` (3) in all. The `collectives` setting lists them; blank means the
   signed-in swamp account's collectives. A collective's results keep only names
   in that collective.
5. `licensed` is off by default. A missing licence is shown as a barrier
   instead, so unlicensed shadow IT isn't hidden.
6. Rubrics are read from GitHub only, with an optional read-only token from a
   vault (`githubToken`, marked sensitive). It is sent to `api.github.com` only.
   Amp-hosted repositories are not cloned; their rubric reads "not checked",
   which adds no barrier.
7. Deprecated or yanked candidates are listed with their barriers but left out
   of the Reuse and Smoosh hint. Other barriers are shown, not scored.
8. Search says what it couldn't read. Each failed read (the account's
   collectives, a search, an extension's facts, a rubric) is logged as a warning
   with the reason, and `truncated` says when more matched than `max`.
9. Reads are remembered for a day: each search, each extension's registry facts,
   and each `extension@version`'s rubric. Only the fields Search reads are kept,
   so the stored cache names no one. Each swamp command and each GitHub read
   times out after 15 seconds.

## Consequences

- Capture, the Factory's builder, Harvester and, once it is unpaused, the router
  all get the same candidates and barriers, from one set of rules.
- Capture works without Search installed: it records that the search failed and
  logs the request without candidates.
- A new request costs about 1 s of swamp start-up plus the searches and up to
  three `extension info` reads, around 5 s uncached and 1–2 s cached.
- Without a token, GitHub allows 60 API reads an hour from one address. A large
  batch of new requests can run out; the rubrics then read "not checked", which
  is not a barrier.
- One more repository, CI and release to look after.
