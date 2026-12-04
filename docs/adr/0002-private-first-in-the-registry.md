# 0002. Search goes into the registry private first

## Status

Accepted, 4 December 2026. Mark's answer PSV (a) in the Puddleworks manager
thread. Follows
[Factory's ADR 0004](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0004-private-first-publish-and-app-definition.md).

## Context

The manifest said `visibility: public`, and CI's publish dry run checked for a
public push. Nothing had been published yet.

Making an extension public can't be taken back by the people who publish it:
swamp's collective token, which CI and the publish script use, can make an
extension public but not private again. Only a signed-in owner of the
`@puddleworks` collective can. Factory's ADR 0004 already decided that its
packages go out private, and that going public is a later decision by a named
person, often after they have tried the published version.

The GitHub repository stays public under MIT (ADR 0001); this decision is only
about the registry entry.

## Decision

1. The first version of `@puddleworks/search` goes into the registry private.
   `manifest.yaml` says `visibility: private`, and CI's publish job asks for
   `private` too (the publish script refuses a mismatch).
   `extensions/models/publish_test.ts` fails if either says anything else.
2. Making Search public is a separate step, taken only when a named person has
   said yes. Someone with the `@puddleworks` collective's publish token runs:

   ```sh
   swamp extension visibility @puddleworks/search --json                         # read: private
   swamp extension visibility @puddleworks/search --set public --dry-run --json  # preview
   swamp extension visibility @puddleworks/search --set public --yes --json      # apply
   ```

   and checks that the registry now answers without a login, as Factory's
   `publication` step does:
   `curl -s -o /dev/null -w '%{http_code}' https://swamp-club.com/api/v1/extensions/@puddleworks/search`
   gives 200 once public and 404 while private.
3. The same day, one pull request records the yes and switches the publish path
   to match: a new ADR naming who said yes and when, `visibility: public` in the
   manifest and in CI's publish job, and `publish_test.ts` changed to expect
   public. swamp refuses a private push to an extension that is already public,
   so the next version can't be published until this is done. A `public`
   manifest only keeps the registry's visibility; it never makes Search public
   by itself.
4. That step isn't built as a workflow here. Search is one package that goes
   public once. Factory's `publication` workflow exists because Factory
   publishes every app it builds.

## Consequences

- Until Search is public, only members of the `@puddleworks` collective can find
  and pull it. Capture is public: anyone else who installs Capture can't install
  Search, and Capture then logs their requests without candidates, as it already
  does when Search isn't installed.
- Changing `visibility` changes the content hash, so the review report was
  recorded again for the private content.
- Going public later doesn't need a new version or a new review: the published
  code doesn't change. The next version's review covers its `public` manifest.
- If Search should ever go private again after being public, a collective owner
  has to do it by hand.
