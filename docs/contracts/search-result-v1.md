# Contract: `puddleworks.dev/search-result/v1`

What Search's `find` and `assess_extension` methods return. It is stored as the
`result` resource, so a caller that runs Search with
`swamp behavior run <search> find --input '{…}' --json` reads it from the
output's `dataArtifacts[]` entry named `result`, under `attributes`.

The example is [search-result-v1.example.json](search-result-v1.example.json).
Search's tests check it, and callers keep their own copy of this contract and
test it against the same file.

## Request

`find` takes these method arguments (`puddleworks.dev/search-request/v1`):

| Field      | Type    | Meaning                                                         |
| ---------- | ------- | --------------------------------------------------------------- |
| `text`     | string  | What was asked, in words. Required.                             |
| `max`      | number  | Most candidates kept, 1 to 10. Default 3.                       |
| `barriers` | boolean | Read each candidate's registry facts and rubric. Default true.  |
| `ref`      | string  | Optional. The caller's own reference, echoed back for its logs. |

`assess_extension` takes `extension`, one `@collective/name`.

## Result

| Field        | Meaning                                                                                 |
| ------------ | --------------------------------------------------------------------------------------- |
| `format`     | Always `puddleworks.dev/search-result/v1`.                                              |
| `ref`        | The caller's `ref`, or null.                                                            |
| `query`      | The words searched for: at most four content words of `text`.                           |
| `scope`      | `collectives` searched first, and `registry: true` for the whole registry after them.   |
| `filters`    | The `label`, `contentType` and `licensed` filters from Search's settings.               |
| `searchedAt` | When, as an ISO time.                                                                   |
| `ok`         | False when no search succeeded or there was nothing to search for. Carry on without it. |
| `found[]`    | Up to `max` candidates, the organisation's first.                                       |
| `truncated`  | True when more matched than `max`, so `found` isn't everything. Missing reads as false. |
| `hint`       | `{suggestion, verdicts, reason}`, or null when `ok` is false or for `assess_extension`. |

Each `found[]` entry has:

- `name`, `description` (one line, at most 300 characters) and `labels`;
- `fromCollective`: true when it came from one of the organisation's
  collectives;
- `version`: the latest published version, or null when the facts weren't read;
- `facts`: `license`, `repository`, `repositoryVerified`, `score`, `updatedAt`,
  `deprecated` and `yanked` (the registry's reason, or null), `review`
  (`{version, issues}` of the rubric that covers `version`, or null), and
  `reviewChecked` (false when the rubric couldn't be checked this time, such as
  an Amp-hosted repository or a GitHub rate limit). Null when not read;
- `barriers[]`: `{key, text}`, where `key` is one of `licence`,
  `repository-missing`, `repository-unverified`, `score`, `labels`, `stale`,
  `deprecated`, `yanked`, `review-missing`, `review-unreadable`,
  `review-outdated` or `review-issues`.

`hint.suggestion` is `reuse`, `smoosh` or `create`, and `hint.verdicts` are the
Factory `assess` verdicts it could become: `done`; `recipe-in-our-extension`,
`workflow-in-our-extension`, `recipe-in-pack`, `workflow-app`; or
`build-functionality`.

## Compatibility

Writers may add optional fields. Readers ignore fields they don't know. Any
other change is a new format version.
