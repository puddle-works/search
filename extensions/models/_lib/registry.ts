/**
 * Reading the registry's output: the facts about an extension, the account's
 * collectives and names. Pure, so it is tested without swamp.
 *
 * Moved from Harvester's harvest.ts (main 9754cbc).
 *
 * @module
 */

/** A registry fact worth inspecting before reuse. */
export type ReadinessKey = "licence" | "repository" | "score";

/** Local readiness guidance for the registry quality score. */
export const MIN_SCORE = 80;

/** The registry facts the rules read. Nothing about people is kept here. */
export interface RegistryFacts {
  latestVersion: string | null;
  labels: string[];
  license: string | null;
  repositoryVerified: boolean;
  scorePercentage: number | null;
  pullCount: number;
}

const NAME = /^@([a-z0-9][a-z0-9_-]*)\/([^/\s]+)$/i;

/** The collective part of `@collective/name`. */
export function collectiveOf(extension: string): string {
  const match = NAME.exec(extension);
  if (!match) {
    throw new Error(
      `'${extension}' is not an @collective/name extension name.`,
    );
  }
  return match[1].toLowerCase();
}

/** The registry facts a platform should inspect, with the reason for each. */
export function readiness(
  facts: RegistryFacts | null,
): { key: ReadinessKey; text: string }[] {
  if (!facts) return [];
  const out: { key: ReadinessKey; text: string }[] = [];
  if (!facts.license) {
    out.push({
      key: "licence",
      text: "review the missing licence before reuse.",
    });
  }
  if (!facts.repositoryVerified) {
    out.push({ key: "repository", text: "the repository is not verified." });
  }
  if ((facts.scorePercentage ?? 0) < MIN_SCORE) {
    out.push({
      key: "score",
      text: `quality score is below the local guideline of ${MIN_SCORE}.`,
    });
  }
  return out;
}

/** Pick the facts the rules need out of `swamp extension info --json`. */
export function parseInfo(info: Record<string, unknown>): RegistryFacts {
  if (typeof info.pullCount !== "number") {
    throw new Error("Registry output has no numeric pullCount.");
  }
  const score = info.score as { percentage?: unknown } | null | undefined;
  return {
    latestVersion: typeof info.latestVersion === "string"
      ? info.latestVersion
      : null,
    labels: Array.isArray(info.labels)
      ? info.labels.filter((l): l is string => typeof l === "string")
      : [],
    license: typeof info.license === "string" ? info.license : null,
    repositoryVerified: info.repositoryVerified === true,
    scorePercentage: typeof score?.percentage === "number"
      ? score.percentage
      : null,
    pullCount: info.pullCount,
  };
}

/**
 * Pick the username and collectives out of `swamp auth whoami --json`. A
 * collective token (as used in CI) has no username: it acts for the one
 * collective in `collectiveSlug`, which stands in for the name.
 */
export function parseWhoami(
  who: Record<string, unknown>,
): { username: string; collectives: string[] } {
  const slug = who.collectiveToken === true &&
      typeof who.collectiveSlug === "string" && who.collectiveSlug
    ? who.collectiveSlug
    : null;
  const username = typeof who.username === "string" && who.username
    ? who.username
    : slug;
  if (!username) throw new Error("Not signed in: run `swamp auth login`.");
  const listed = Array.isArray(who.collectives)
    ? who.collectives.filter((c): c is string => typeof c === "string")
    : [];
  return {
    username,
    collectives: slug && !listed.includes(slug) ? [...listed, slug] : listed,
  };
}
