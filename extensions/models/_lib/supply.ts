/**
 * Adoption barriers: what may stop another team adopting an extension, read
 * only from facts that already exist (the registry entry and the repository's
 * `swamp-extension-review/*.json` rubrics). Pure, so it is tested without
 * swamp or the network.
 *
 * Moved from Harvester's supply.ts (main 9754cbc), without the Capture drafts
 * and the report: Search reports barriers and writes no requests.
 *
 * @module
 */
import {
  collectiveOf,
  parseInfo,
  readiness,
  type RegistryFacts,
} from "./registry.ts";

/** Registry facts the assessment reads, beyond those tracking stores. */
export interface SupplyFacts extends RegistryFacts {
  extension: string;
  repository: string | null;
  updatedAt: string | null;
  deprecated: string | null;
  yanked: string | null;
}

/** One dimension of a review rubric. */
export interface Verdict {
  id: string;
  verdict: string;
  note: string;
}

/** One `swamp-extension-review/*.json` file. */
export interface Review {
  version: string;
  reviewedAt: string;
  dimensions: Verdict[];
}

/** Something that may stop another team adopting the extension. */
export interface Barrier {
  key: BarrierKey;
  text: string;
}

export type BarrierKey =
  | "licence"
  | "repository-missing"
  | "repository-unverified"
  | "score"
  | "labels"
  | "stale"
  | "deprecated"
  | "yanked"
  | "review-missing"
  | "review-unreadable"
  | "review-outdated"
  | "review-issues";

/** What the assessment found for one extension. */
export interface Assessment {
  extension: string;
  version: string | null;
  facts: SupplyFacts;
  /** The review of the published version that counts, if any. */
  review: { version: string; reviewedAt: string; issues: string[] } | null;
  /** False when the review rubric could not be checked this run. */
  reviewChecked: boolean;
  barriers: Barrier[];
}

const AMP_REPO =
  /^https:\/\/ampcode\.com\/(@[a-z0-9][a-z0-9_-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*?)\/?$/;

/**
 * The clone URL of an Amp-hosted repository (`https://ampcode.com/@ns/name`),
 * or null. The result becomes a git argument, so anything else is refused.
 */
export function ampRepository(url: string): string | null {
  const match = AMP_REPO.exec(url);
  if (!match || match[1].includes("..")) return null;
  return `https://ampcode.com/${match[1]}`;
}

const GITHUB_REPO =
  /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/;

/**
 * The owner and name of a GitHub repository URL, or null. They become parts
 * of API paths, so dot segments are refused.
 */
export function githubRepository(
  url: string,
): { owner: string; repo: string } | null {
  const match = GITHUB_REPO.exec(url);
  if (!match) return null;
  const [, owner, repo] = match;
  if ([owner, repo].some((part) => part === "." || part === "..")) return null;
  return { owner, repo };
}

/** One review file as read from a repository; text is null when too large. */
export interface ReviewFile {
  name: string;
  text: string | null;
}

/**
 * Registry and repository text is untrusted and ends up in barriers that
 * callers show to people: keep it to one line of bounded length.
 */
export function clean(text: string, max = 300): string {
  // deno-lint-ignore no-control-regex
  const flat = text.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Days without a registry update before an extension counts as stale. */
export const STALE_DAYS = 180;

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

/** Pick the facts the assessment needs out of `swamp extension info --json`. */
export function parseSupply(info: Record<string, unknown>): SupplyFacts {
  const extension = str(info.name);
  if (!extension) throw new Error("Registry output has no extension name.");
  collectiveOf(extension);
  const deprecatedAt = str(info.deprecatedAt);
  const yankedAt = str(info.yankedAt);
  const reason = (v: unknown) => clean(str(v) ?? "no reason given");
  const facts = parseInfo(info);
  const text = (v: string | null) => (v === null ? null : clean(v));
  return {
    ...facts,
    latestVersion: text(facts.latestVersion),
    license: text(facts.license),
    labels: facts.labels.map((l) => clean(l, 60)),
    extension,
    repository: text(str(info.repository)),
    updatedAt: text(str(info.updatedAt)),
    deprecated: deprecatedAt ? reason(info.deprecationReason) : null,
    yanked: yankedAt ? reason(info.yankReason) : null,
  };
}

/** Check a review file's shape, keeping only what the assessment reads. */
export function parseReview(raw: Record<string, unknown>): Review {
  const version = str(raw.version);
  if (!version) throw new Error("A review has no version.");
  if (!Array.isArray(raw.dimensions)) {
    throw new Error(`The review of ${version} has no dimensions.`);
  }
  return {
    version: clean(version, 60),
    reviewedAt: clean(str(raw.reviewedAt) ?? "", 40),
    // Ids and verdicts end up in barrier text, so they are reduced to the rubric's
    // own shapes; a dimension is never dropped, so no finding can be hidden.
    dimensions: raw.dimensions.map((d: Record<string, unknown>) => {
      const id = typeof d?.id === "string"
        ? d.id.trim().toLowerCase().replace(/_/g, "-")
        : "";
      const verdict = typeof d?.verdict === "string"
        ? d.verdict.trim().toLowerCase()
        : "";
      return {
        id: DIMENSION_ID.test(id) ? id : "unnamed",
        verdict: /^[a-z]{1,20}$/.test(verdict) ? verdict : "unknown",
        note: String(d?.note ?? ""),
      };
    }),
  };
}

const DIMENSION_ID = /^[a-z0-9][a-z0-9-]{0,59}$/;

/**
 * Parse every review file. A file that isn't a valid rubric is a defect in the
 * repository, so it is reported by name rather than skipped.
 */
export function parseReviewFiles(
  files: ReviewFile[],
): { reviews: Review[]; broken: string[] } {
  const reviews: Review[] = [];
  const broken: string[] = [];
  for (const file of files) {
    try {
      if (file.text === null) throw new Error("too large");
      const raw = JSON.parse(file.text);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error("not an object");
      }
      reviews.push(parseReview(raw));
    } catch {
      broken.push(clean(file.name, 120));
    }
  }
  return { reviews, broken };
}

/** The latest review of `version`; repos keep one file per review round. */
export function latestReview(
  reviews: Review[],
  version: string | null,
): Review | null {
  return reviews.filter((r) => r.version === version)
    .sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt)).at(-1) ?? null;
}

const READINESS_TEXT: Record<string, Barrier> = {
  licence: {
    key: "licence",
    text:
      "No licence in the registry, so another team can't tell whether they may reuse it.",
  },
  repository: {
    key: "repository-unverified",
    text:
      "The registry has not verified the repository, so a team can't confirm the published code comes from it.",
  },
  score: {
    key: "score",
    text: "The registry quality score is below the local guideline of 80.",
  },
};

function unreadableText(repository: string | null): string {
  if (!repository) {
    return "There is no repository to read a review rubric from, so nothing shows the published version was reviewed.";
  }
  if (ampRepository(repository)) {
    return `The repository is Amp-hosted (${repository}) and its review rubric couldn't be read, so nothing shows the published version was reviewed.`;
  }
  if (/^https:\/\/github\.com\//.test(repository)) {
    if (!githubRepository(repository)) {
      return `${repository} is not a valid repository URL, so no review rubric can be read from it.`;
    }
    return `The review rubric in ${repository} could not be read publicly (the repository may be private), so another team can't see that the published version was reviewed.`;
  }
  let host = repository;
  try {
    host = new URL(repository).host || repository;
  } catch {
    // Not a URL: name it as given.
  }
  return `Search can't read review rubrics from ${host} (only GitHub and Amp-hosted repositories), so nothing here shows the published version was reviewed.`;
}

function reviewBarriers(
  facts: SupplyFacts,
  reviews: Review[] | null | undefined,
  broken: string[],
): { barriers: Barrier[]; review: Assessment["review"] } {
  const version = facts.latestVersion;
  // Not checked this run: no judgement either way.
  if (reviews === undefined) return { review: null, barriers: [] };
  const unreadable: Barrier[] = broken.length
    ? [{
      key: "review-unreadable",
      text: `These review files are not valid rubrics: ${broken.join(", ")}.`,
    }]
    : [];
  const result = reviewResult(facts, version, reviews, broken.length > 0);
  return { ...result, barriers: [...unreadable, ...result.barriers] };
}

function reviewResult(
  facts: SupplyFacts,
  version: string | null,
  reviews: Review[] | null,
  anyBroken: boolean,
): { barriers: Barrier[]; review: Assessment["review"] } {
  if (reviews === null) {
    return {
      review: null,
      barriers: [{
        key: "review-missing",
        text: unreadableText(facts.repository),
      }],
    };
  }
  if (reviews.length === 0) {
    // Broken files were found, so the folder exists: no second barrier.
    if (anyBroken) return { review: null, barriers: [] };
    return {
      review: null,
      barriers: [{
        key: "review-missing",
        text:
          "The repository has no swamp-extension-review files, so nothing shows the extension was reviewed.",
      }],
    };
  }
  const current = latestReview(reviews, version);
  if (!current) {
    const newest = [...reviews].sort((a, b) =>
      a.reviewedAt.localeCompare(b.reviewedAt)
    ).at(-1)!;
    return {
      review: null,
      barriers: [{
        key: "review-outdated",
        text:
          `The published version ${version} has no review; the latest review covers ${newest.version}.`,
      }],
    };
  }
  const issues = current.dimensions.filter((d) =>
    // Anything but pass or na is open, including an unfinished "pending".
    d.verdict !== "pass" && d.verdict !== "na"
  );
  return {
    review: {
      version: current.version,
      reviewedAt: current.reviewedAt,
      issues: issues.map((d) => d.id),
    },
    barriers: issues.length === 0 ? [] : [{
      key: "review-issues",
      text: `The review of ${version} left open findings: ${
        issues.map((d) => `${d.id} (${d.verdict})`).join(", ")
      }.`,
    }],
  };
}

/**
 * Assess one extension. `reviews` is null when the repository's rubrics could
 * not be read, empty when it has none, and undefined when the read failed this
 * run for a reason that says nothing about the repository, such as a rate limit.
 * `broken` names review files that are not valid rubrics.
 */
export function assess(
  facts: SupplyFacts,
  reviews: Review[] | null | undefined,
  now: string,
  broken: string[] = [],
): Assessment {
  const barriers: Barrier[] = [];
  for (const concern of readiness(facts)) {
    if (concern.key === "repository" && !facts.repository) {
      barriers.push({
        key: "repository-missing",
        text:
          "The registry links no repository, so a team can't read the source or raise an issue.",
      });
    } else {
      barriers.push(READINESS_TEXT[concern.key]);
    }
  }
  if (facts.labels.length === 0) {
    barriers.push({
      key: "labels",
      text: "No labels, so it is hard to find by searching the registry.",
    });
  }
  if (
    facts.updatedAt &&
    Date.parse(now) - Date.parse(facts.updatedAt) >= STALE_DAYS * 86_400_000
  ) {
    barriers.push({
      key: "stale",
      text: `Not updated in the registry since ${
        facts.updatedAt.slice(0, 10)
      }, over ${STALE_DAYS} days ago.`,
    });
  }
  if (facts.deprecated) {
    barriers.push({
      key: "deprecated",
      text: `Deprecated in the registry: ${facts.deprecated}.`,
    });
  }
  if (facts.yanked) {
    barriers.push({
      key: "yanked",
      text: `Yanked from the registry: ${facts.yanked}.`,
    });
  }
  const checked = reviewBarriers(facts, reviews, broken);
  barriers.push(...checked.barriers);
  const found: Assessment = {
    extension: facts.extension,
    version: facts.latestVersion,
    facts,
    review: checked.review,
    reviewChecked: reviews !== undefined,
    barriers,
  };
  return found;
}
