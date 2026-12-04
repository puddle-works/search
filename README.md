# Search

`@puddleworks/search` answers one question before anyone builds something:
**does something already do this?**

Give it what someone asked for, in their own words. It looks for swamp
extensions that may already do it, first in your organisation's own collectives
and then in the whole swamp registry. For each one it finds, it says what might
stop your team adopting it, such as no licence or no review. It then suggests
whether to **reuse** what exists, **smoosh** (build a recipe or workflow on top
of it), or **create** something new.

It only reads. It never logs requests, changes extensions or contacts anyone.

## Who uses it

- **Capture** asks Search about every new request and shows the candidates on
  the request page. If Search isn't installed, Capture logs the request without
  candidates.
- **Builders** run it before the Factory's `assess`, to gather candidates.
- **Harvester**, from stage 3, asks it about one extension it is inspecting.

## Install

```sh
swamp extension pull @puddleworks/search
swamp behavior create @puddleworks/search search
```

Search is private in the swamp registry for now, so only members of the
`@puddleworks` collective can pull it. It becomes public only when a named
person says yes ([ADR 0002](docs/adr/0002-private-first-in-the-registry.md)).
The code on GitHub is public either way.

## Use

Find candidates for a request:

```sh
swamp behavior run search find \
  --input '{"text": "which branches are stale", "max": 3}' --json
```

Check one extension's adoption barriers:

```sh
swamp behavior run search assess_extension \
  --input '{"extension": "@team-a/thing"}' --json
```

Both store the answer as the `result` resource, in the
[`search-result/v1`](docs/contracts/search-result-v1.md) shape. With `--json`,
it is in the output's `dataArtifacts` entry named `result`.

### What `find` does

1. It keeps up to four content words of what was asked ("which branches are
   stale" becomes "branches stale").
2. It searches each of your organisation's collectives, then the whole registry,
   and keeps up to `max` (3) extensions. Your organisation's come first and are
   marked `fromCollective`.
3. For each, it reads the registry entry and the review rubric
   (`swamp-extension-review/*.json`) in its GitHub repository, and lists the
   barriers to adopting it.
4. It suggests:
   - **Reuse** when one already ships puddlerouter recipes;
   - **Smoosh** when something was found;
   - **Create** when nothing was.

   Deprecated or yanked extensions are listed but never suggested.

Set `"barriers": false` to skip step 3 when only names are needed.

When more extensions matched than `max`, the result says `truncated: true`.
Anything Search couldn't read, such as a registry entry that timed out or a
GitHub rate limit, is logged as a warning with the reason, and the search
carries on without it.

### Barriers

| Barrier                 | Means                                                        |
| ----------------------- | ------------------------------------------------------------ |
| `licence`               | No licence, so you can't tell whether you may reuse it.      |
| `repository-missing`    | No source repository linked.                                 |
| `repository-unverified` | The registry hasn't confirmed the code comes from that repo. |
| `score`                 | Registry quality score below 80.                             |
| `labels`                | No labels, so it is hard to find.                            |
| `stale`                 | Not updated for 180 days or more.                            |
| `deprecated`, `yanked`  | Withdrawn by its owner, with their reason.                   |
| `review-missing`        | No review rubric, or none that could be read.                |
| `review-unreadable`     | A review file that isn't a valid rubric.                     |
| `review-outdated`       | The review covers an older version than the one published.   |
| `review-issues`         | The review of this version left findings open.               |

A rubric that couldn't be checked this time, because of a GitHub rate limit or
because the repository is Amp-hosted, is not a barrier: `reviewChecked` is
false.

## Settings

Set when creating the behaviour, for example
`swamp behavior create @puddleworks/search search --global-arg licensed=true`.

| Setting       | Default | Meaning                                                                         |
| ------------- | ------- | ------------------------------------------------------------------------------- |
| `collectives` | empty   | Collectives searched first. Empty: your swamp account's collectives.            |
| `label`       | empty   | Only extensions with this label.                                                |
| `contentType` | empty   | Only `behaviors`, `workflows`, `vaults`, `datastores` or `reports`.             |
| `licensed`    | false   | Only extensions with a licence. Off, so unlicensed ones show up with a barrier. |
| `githubToken` | none    | A read-only GitHub token from a vault, to read more rubrics an hour. Sensitive. |

Set it from a vault, never as plain text: swamp refuses a literal value, for
example `--global-arg "githubToken=${{ vault.get('my-vault', 'github') }}"`. It
is sent only to `api.github.com`, never to the hosts review files are downloaded
from, and is never logged. A token GitHub refuses (expired or revoked) makes
rubrics read as "not checked", not as missing.

Without a token GitHub allows 60 reads an hour. Reads are remembered for a day,
so repeated candidates cost nothing.

## Develop

Needs Deno 2.9.7 and swamp.

```sh
deno fmt --check
deno check extensions/models/
deno lint extensions/models/
make test
make contracts-check guardrails-check
```

The code is in `extensions/models/`:

- `search.ts`: the swamp model, its settings and the swamp and GitHub readers.
- `_lib/search.ts`: the query, scope, cache and hint.
- `_lib/supply.ts`: the barrier rules, moved from Harvester.
- `_lib/registry.ts` and `_lib/github.ts`: reading registry output and rubrics.
- `_lib/contract.ts`: the `search-result/v1` contract.

Decisions are recorded in [docs/adr](docs/adr).

## Publish

CI runs the publish check on every pull request and on `main`, but only as a dry
run: it never pushes. Publishing a version is a separate, approved step:

```sh
make publish VISIBILITY=private DRY_RUN=1   # every check, nothing pushed
make publish VISIBILITY=private             # push the version in manifest.yaml
```

It runs the tests, swamp's format and quality checks, and the registry's dry
run, and stops on any warning. One of those checks is the review report: each
version's code is reviewed, and the report is committed in
`swamp-extension-review/`, named after the content hash it covers. Any change to
the published files (the code, `manifest.yaml`, `README.md` or `LICENSE`)
changes the hash, so it needs a new report.

`VISIBILITY` must match `visibility:` in `manifest.yaml`, which is `private`.
Making Search public is a different step, not a publish: someone runs
`swamp extension visibility @puddleworks/search --set public` once a named
person has said yes, and the manifest and CI then switch to `public` in the same
pull request. [ADR 0002](docs/adr/0002-private-first-in-the-registry.md) has the
commands and the checks.

## Licence

MIT.
