/**
 * Finding what already exists for a request: the content words of what was
 * asked, searched in the organisation's collectives first and then the whole
 * registry, each candidate's adoption barriers, and a hint whether to reuse,
 * smoosh or create.
 *
 * The query, filters and hint moved from Capture's registry_search.ts
 * (main d7bad0c), which took them from puddlerouter's searchExtensions. Pure
 * apart from the ports, so it is tested without swamp or the network.
 *
 * @module
 */
import {
  FORMAT,
  type Found,
  type Hint,
  type SearchResult,
} from "./contract.ts";
import {
  ampRepository,
  assess,
  clean,
  parseReviewFiles,
  parseSupply,
  type Review,
  type ReviewFile,
} from "./supply.ts";

/** The registry's content types, as `swamp extension search` takes them. */
export const CONTENT_TYPES = [
  "behaviors",
  "workflows",
  "vaults",
  "datastores",
  "reports",
] as const;

/** Search's settings: the scope and deterministic filters every caller gets. */
export interface SearchSettings {
  /** Collectives searched first; empty for the account's own. */
  collectives: string[];
  /** `--label`; blank for any. */
  label: string;
  /** `--content-type`; blank for any. */
  contentType: "" | (typeof CONTENT_TYPES)[number];
  /** `--licensed`: only extensions that declare a licence. Off by default. */
  licensed: boolean;
}

/** How Search reads the registry and repositories. Tests pass stubs. */
export interface FindPorts {
  whoami(): Promise<{ username: string; collectives: string[] }>;
  /** Runs `swamp <args>` and returns its `extensions` rows; throws on failure. */
  search(args: string[]): Promise<unknown[]>;
  /** The raw `swamp extension info --json` output. */
  info(extension: string): Promise<Record<string, unknown>>;
  /**
   * The repository's review files; null when they cannot be read. Throws when
   * the read failed for a reason that says nothing about the repository.
   */
  reviews(repository: string): Promise<ReviewFile[] | null>;
}

/** Remembered reads, keyed by what was read, with when. */
export type Cache = Record<string, { at: string; value: unknown }>;

/** How long a remembered read counts. */
export const CACHE_MS = 86_400_000;

/** Scopes whose extensions are ours, so a fit becomes a recipe in its own repo. */
export const OUR_SCOPES = ["@puddleworks"];

/** The label of an extension that ships puddlerouter recipes. */
const RECIPE_LABEL = "puddlerouter-recipe";

const SLUG = /^[a-z0-9][a-z0-9_-]*$/;

const STOPWORDS = new Set(
  `all and any about are can could did does for from get give had has have how
  its list many much show tell that the their there these this those was what
  whats with would you your please our not but which when where who why will
  into out off than then them they been being also just some such only own
  same too very more most other another each every both few`
    .split(/\s+/),
);

/** The content words of what was asked, for searching the registry; at most four. */
export function searchQuery(text: string): string {
  const seen = new Set<string>();
  for (const w of text.toLowerCase().match(/[a-z0-9][a-z0-9_-]*/g) ?? []) {
    if (w.length < 3 || STOPWORDS.has(w) || /^\d+$/.test(w)) continue;
    seen.add(w);
  }
  return [...seen].slice(0, 4).join(" ");
}

/** The `swamp` arguments for one search, flags only for the filters set. */
export function searchArgs(
  query: string,
  settings: SearchSettings,
  collective?: string,
): string[] {
  return [
    "extension",
    "search",
    query,
    ...(collective ? ["--collective", collective] : []),
    ...(settings.label ? ["--label", settings.label] : []),
    ...(settings.contentType ? ["--content-type", settings.contentType] : []),
    ...(settings.licensed ? ["--licensed"] : []),
    "--json",
  ];
}

/**
 * Whether to reuse, smoosh or create, from what was found, with the verdicts
 * of the Factory's `assess` each could become. A hint for the builder: assess
 * decides, once the builder has checked each candidate fits.
 */
export function reuseHint(
  found: { name: string; labels: string[] }[],
  ours: readonly string[] = OUR_SCOPES,
  setAside = 0,
): Hint {
  const recipes = found.filter((f) => f.labels.includes(RECIPE_LABEL));
  if (recipes.length > 0) {
    return {
      suggestion: "reuse",
      verdicts: ["done"],
      reason: `${
        recipes.map((r) => r.name).join(", ")
      } already ships puddlerouter recipes; one may answer it as asked.`,
    };
  }
  if (found.length > 0) {
    const isOurs = (name: string) => ours.some((s) => name.startsWith(`${s}/`));
    return {
      suggestion: "smoosh",
      verdicts: [
        ...(found.some((f) => isOurs(f.name))
          ? ["recipe-in-our-extension", "workflow-in-our-extension"]
          : []),
        ...(found.some((f) => !isOurs(f.name))
          ? ["recipe-in-pack", "workflow-app"]
          : []),
      ],
      reason: `${
        found.map((f) => f.name).join(", ")
      } may do most of it; put a recipe or workflow on top of the one that fits.`,
    };
  }
  return {
    suggestion: "create",
    verdicts: ["build-functionality"],
    reason: setAside > 0
      ? "Only deprecated or yanked extensions matched, so it may need building."
      : "Nothing in the registry matched, so it may need building.",
  };
}

/** A read remembered for a day, or done now and remembered. */
async function remembered<T>(
  cache: Cache,
  key: string,
  now: string,
  read: () => Promise<T>,
): Promise<T> {
  const hit = cache[key];
  if (hit && Date.parse(now) - Date.parse(hit.at) < CACHE_MS) {
    return hit.value as T;
  }
  const value = await read();
  cache[key] = { at: now, value };
  return value;
}

/**
 * What each cached read is keyed by. Entries under any other key were written
 * in another shape, such as the first version's raw registry output, and are
 * dropped rather than read.
 */
const CACHE_KEYS = /^(rows|facts|rubric):/;

/**
 * Only the entries still fresh and in this version's shape, so the stored
 * cache does not grow forever and never hands back an old shape.
 */
function fresh(cache: Cache, now: string): Cache {
  return Object.fromEntries(
    Object.entries(cache).filter(([key, e]) =>
      CACHE_KEYS.test(key) && Date.parse(now) - Date.parse(e.at) < CACHE_MS
    ),
  );
}

interface Row {
  name: string;
  description: string;
  labels: string[];
}

/** An error's message, on one line. */
function why(error: unknown): string {
  return clean(error instanceof Error ? error.message : String(error), 200);
}

function rowOf(r: unknown): Row | null {
  const o = r as Record<string, unknown> | null;
  if (typeof o?.name !== "string") return null;
  return {
    name: o.name,
    description: typeof o.description === "string" ? o.description : "",
    labels: Array.isArray(o.labels)
      ? o.labels.filter((l): l is string => typeof l === "string")
      : [],
  };
}

/**
 * One candidate, with its registry facts, review and barriers when `barriers`
 * is set. Facts that can't be read leave the candidate without them; each
 * read that fails adds a line to `warnings`.
 */
export async function candidate(
  row: Row,
  fromCollective: boolean,
  barriers: boolean,
  ports: FindPorts,
  now: string,
  cache: Cache,
  warnings: string[] = [],
): Promise<Found> {
  const bare: Found = {
    name: row.name,
    description: clean(row.description),
    labels: row.labels.map((l) => clean(l, 60)),
    fromCollective,
    version: null,
    facts: null,
    barriers: [],
  };
  if (!barriers) return bare;
  let facts;
  try {
    // Only the parsed facts are remembered: the raw output names people.
    facts = await remembered(
      cache,
      `facts:${row.name}`,
      now,
      async () => parseSupply(await ports.info(row.name)),
    );
  } catch (error) {
    warnings.push(
      `Could not read ${row.name} from the registry: ${why(error)}`,
    );
    return bare;
  }
  let reviews: Review[] | null | undefined = null;
  let broken: string[] = [];
  // Amp-hosted rubrics are not checked by Search: no clone on a request (S6).
  if (facts.repository && ampRepository(facts.repository)) {
    reviews = undefined;
  } else if (facts.repository) {
    const repository = facts.repository;
    try {
      const files = await remembered(
        cache,
        `rubric:${row.name}@${facts.latestVersion}`,
        now,
        () => ports.reviews(repository),
      );
      if (files) ({ reviews, broken } = parseReviewFiles(files));
    } catch (error) {
      // A rate limit or outage says nothing about the extension.
      reviews = undefined;
      warnings.push(
        `Could not check ${row.name}'s review rubric: ${why(error)}`,
      );
    }
  }
  const a = assess(facts, reviews, now, broken);
  return {
    ...bare,
    labels: facts.labels,
    version: facts.latestVersion,
    facts: {
      license: facts.license,
      repository: facts.repository,
      repositoryVerified: facts.repositoryVerified,
      score: facts.scorePercentage,
      updatedAt: facts.updatedAt,
      deprecated: facts.deprecated,
      yanked: facts.yanked,
      review: a.review
        ? { version: a.review.version, issues: a.review.issues }
        : null,
      reviewChecked: a.reviewChecked,
    },
    barriers: a.barriers,
  };
}

/** What a caller asks `find` for. */
export interface FindInput {
  text: string;
  max: number;
  barriers: boolean;
  ref: string | null;
}

/**
 * Search the organisation's collectives, then the registry, for what was
 * asked, keeping up to `max` candidates with the organisation's first. A
 * search that fails, or finds nothing to search for, is `ok: false`. Each
 * read that failed is described in `warnings`, for the caller to log.
 */
export async function find(
  input: FindInput,
  ports: FindPorts,
  settings: SearchSettings,
  now: string,
  stored: Cache,
): Promise<{ result: SearchResult; cache: Cache; warnings: string[] }> {
  const cache = fresh(stored, now);
  const warnings: string[] = [];
  for (const c of settings.collectives) {
    if (!SLUG.test(c.toLowerCase())) {
      warnings.push(
        `Ignored '${
          clean(c, 60)
        }' in the collectives setting: not a collective name.`,
      );
    }
  }
  const query = searchQuery(input.text);
  const slugs = (names: string[]) => [
    ...new Set(names.map((c) => c.toLowerCase()).filter((c) => SLUG.test(c))),
  ];
  const base = {
    format: FORMAT,
    ref: input.ref,
    query,
    filters: {
      label: settings.label,
      contentType: settings.contentType,
      licensed: settings.licensed,
    },
    searchedAt: now,
  } as const;
  if (!query) {
    return {
      result: {
        ...base,
        scope: { collectives: slugs(settings.collectives), registry: true },
        ok: false,
        found: [],
        truncated: false,
        hint: null,
      },
      cache,
      warnings,
    };
  }
  let collectives = slugs(settings.collectives);
  if (settings.collectives.length === 0) {
    try {
      collectives = slugs((await ports.whoami()).collectives);
    } catch (error) {
      collectives = [];
      warnings.push(
        `Could not read the account's collectives, so only the registry was searched: ${
          why(error)
        }`,
      );
    }
  }
  const rows: { row: Row; fromCollective: boolean }[] = [];
  let ok = false;
  let truncated = false;
  const scopes = [...collectives, null];
  for (const collective of scopes) {
    if (rows.length >= input.max) {
      // Stopped before this scope was searched: there may be more.
      truncated = true;
      break;
    }
    const args = searchArgs(query, settings, collective ?? undefined);
    let found: Row[];
    try {
      // Only the fields Search reads are remembered.
      found = await remembered(
        cache,
        `rows:${args.join(" ")}`,
        now,
        async () =>
          (await ports.search(args)).map(rowOf).filter((r): r is Row =>
            r !== null
          ),
      );
      ok = true;
    } catch (error) {
      warnings.push(
        `${
          collective ? `The search of @${collective}` : "The registry search"
        } failed: ${why(error)}`,
      );
      continue;
    }
    // Scope locally too; do not trust a search result's prefix match.
    const usable = found.filter((row, i) =>
      found.findIndex((r) => r.name === row.name) === i &&
      !rows.some((k) => k.row.name === row.name) &&
      (!collective || row.name.toLowerCase().startsWith(`@${collective}/`))
    );
    const room = input.max - rows.length;
    if (usable.length > room) truncated = true;
    for (const row of usable.slice(0, room)) {
      rows.push({ row, fromCollective: collective !== null });
    }
  }
  const found: Found[] = [];
  for (const { row, fromCollective } of rows) {
    found.push(
      await candidate(
        row,
        fromCollective,
        input.barriers,
        ports,
        now,
        cache,
        warnings,
      ),
    );
  }
  // Deprecated or yanked candidates are shown, never suggested (S7).
  const usable = found.filter((f) =>
    !f.barriers.some((b) => b.key === "deprecated" || b.key === "yanked")
  );
  return {
    result: {
      ...base,
      scope: { collectives, registry: true },
      ok,
      found,
      truncated,
      hint: ok
        ? reuseHint(usable, OUR_SCOPES, found.length - usable.length)
        : null,
    },
    cache,
    warnings,
  };
}
