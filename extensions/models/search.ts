/**
 * @puddleworks/search — finds what already exists for a request, and what may
 * stop a team adopting it.
 *
 * `find` searches the organisation's collectives first, then the whole swamp
 * registry, and returns up to `max` candidates, each with its registry facts,
 * review rubric and adoption barriers, plus a Reuse / Smoosh / Create hint.
 * `assess_extension` does the same for one named extension.
 *
 * It only reads: the registry through the swamp CLI, and review rubrics from
 * GitHub over HTTPS. It holds no requests and calls no other app.
 *
 * Output: the `result` resource (`puddleworks.dev/search-result/v1`), and a
 * `cache` resource that remembers reads for a day.
 *
 * @module
 */
import { z } from "npm:zod@4.6.7";
import {
  FORMAT,
  type SearchResult,
  SearchResultSchema,
} from "./_lib/contract.ts";
import { githubReviews } from "./_lib/github.ts";
import { collectiveOf, parseWhoami } from "./_lib/registry.ts";
import {
  type Cache,
  candidate,
  CONTENT_TYPES,
  find,
  type FindPorts,
  type SearchSettings,
} from "./_lib/search.ts";
import { githubRepository } from "./_lib/supply.ts";

/** Search's settings: every caller gets the same scope and filters. */
export const GlobalArgsSchema = z.object({
  collectives: z.array(z.string()).default([]).describe(
    "Collectives searched before the whole registry. Empty: the collectives of the signed-in swamp account.",
  ),
  label: z.string().default("").describe(
    "Only extensions with this label (swamp extension search --label). Empty: any.",
  ),
  contentType: z.enum(["", ...CONTENT_TYPES]).default("").describe(
    "Only extensions with this content type. Empty: any.",
  ),
  licensed: z.boolean().default(false).describe(
    "Only extensions that declare a licence. Off by default: a missing licence is shown as a barrier instead.",
  ),
  githubToken: z.string().optional().meta({
    sensitive: true,
    description:
      "Optional read-only GitHub token, from a vault, to raise GitHub's rate limit when reading review rubrics.",
  }),
});

type Settings = z.infer<typeof GlobalArgsSchema>;

/** Longest one swamp command may take. */
const SWAMP_TIMEOUT_MS = 15_000;

async function swampJson(args: string[]): Promise<Record<string, unknown>> {
  // swamp-quality-ignore deno-command
  const out = await new Deno.Command("swamp", {
    args: args.includes("--json") ? args : [...args, "--json"],
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(SWAMP_TIMEOUT_MS),
  }).output();
  if (!out.success) {
    throw new Error(
      `swamp ${args.join(" ")} failed: ${new TextDecoder().decode(out.stderr)}`,
    );
  }
  return JSON.parse(new TextDecoder().decode(out.stdout));
}

/** The real registry through the swamp CLI, and rubrics from GitHub. */
export function swampPorts(token?: string): FindPorts {
  return {
    whoami: async () => parseWhoami(await swampJson(["auth", "whoami"])),
    search: async (args) => {
      const rows = (await swampJson(args)).extensions;
      if (!Array.isArray(rows)) throw new Error("No extensions in the output.");
      return rows;
    },
    info: (extension) => {
      // The name becomes a subprocess argument; refuse anything else.
      collectiveOf(extension);
      return swampJson(["extension", "info", extension]);
    },
    reviews: (repository) => {
      const github = githubRepository(repository);
      // Other hosts are never tried; the barrier says so.
      if (!github) return Promise.resolve(null);
      return githubReviews(github.owner, github.repo, fetch, token);
    },
  };
}

interface Ctx {
  globalArgs: Settings;
  readResource?: (name: string) => Promise<Record<string, unknown> | null>;
  writeResource: (
    spec: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<unknown>;
  logger: {
    info: (msg: string, props: Record<string, unknown>) => void;
    warn: (msg: string, props: Record<string, unknown>) => void;
  };
}

const CacheSchema = z.object({
  entries: z.record(
    z.string(),
    z.object({ at: z.string(), value: z.unknown() }),
  ),
});

async function loadCache(context: Ctx): Promise<Cache> {
  const stored = await context.readResource?.("cache");
  const parsed = CacheSchema.safeParse(stored ?? { entries: {} });
  return parsed.success ? parsed.data.entries as Cache : {};
}

function settingsOf(args: Settings): SearchSettings {
  const s = GlobalArgsSchema.parse(args ?? {});
  return {
    collectives: s.collectives,
    label: s.label,
    contentType: s.contentType,
    licensed: s.licensed,
  };
}

async function save(context: Ctx, result: SearchResult, cache: Cache) {
  const handles = [
    await context.writeResource(
      "result",
      "result",
      SearchResultSchema.parse(result),
    ),
    await context.writeResource("cache", "cache", { entries: cache }),
  ];
  return { dataHandles: handles };
}

const Ports = z.any().optional().describe("Test hook: stub ports.");

/** The model type. */
export const model = {
  type: "@puddleworks/search",
  version: "2026.12.01.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
      description:
        "The latest search: puddleworks.dev/search-result/v1, with each candidate's barriers and the hint.",
      schema: SearchResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 50,
    },
    cache: {
      description: "Registry and rubric reads remembered for a day.",
      schema: CacheSchema,
      lifetime: "infinite" as const,
      garbageCollection: 2,
    },
  },
  methods: {
    find: {
      description:
        "Find extensions that may already do what was asked: the organisation's collectives first, then the registry, up to max, each with its adoption barriers, and a Reuse / Smoosh / Create hint.",
      arguments: z.object({
        text: z.string().min(1).describe("What was asked, in words."),
        max: z.number().int().min(1).max(10).default(3),
        barriers: z.boolean().default(true).describe(
          "Read each candidate's registry facts and review rubric.",
        ),
        ref: z.string().optional().describe(
          "The caller's reference, echoed back.",
        ),
        _ports: Ports,
      }),
      execute: async (
        args: {
          text: string;
          max?: number;
          barriers?: boolean;
          ref?: string;
          _ports?: FindPorts;
        },
        context: Ctx,
      ) => {
        context.logger.info("Searching for {text}", { text: args.text });
        const settings = GlobalArgsSchema.parse(context.globalArgs ?? {});
        const ports = args._ports ?? swampPorts(settings.githubToken);
        const { result, cache, warnings } = await find(
          {
            text: args.text,
            max: args.max ?? 3,
            barriers: args.barriers ?? true,
            ref: args.ref ?? null,
          },
          ports,
          settingsOf(settings),
          new Date().toISOString(),
          await loadCache(context),
        );
        for (const warning of warnings) {
          context.logger.warn("{warning}", { warning });
        }
        context.logger.info("Found {n} for {query}: {hint}", {
          n: result.found.length,
          query: result.query,
          hint: result.hint?.suggestion ?? "no hint",
        });
        return await save(context, result, cache);
      },
    },
    assess_extension: {
      description:
        "Report one named extension's registry facts, review rubric and adoption barriers. Gives no hint.",
      arguments: z.object({
        extension: z.string().describe("@collective/name"),
        _ports: Ports,
      }),
      execute: async (
        args: { extension: string; _ports?: FindPorts },
        context: Ctx,
      ) => {
        collectiveOf(args.extension);
        context.logger.info("Assessing {e}", { e: args.extension });
        const settings = GlobalArgsSchema.parse(context.globalArgs ?? {});
        const ports = args._ports ?? swampPorts(settings.githubToken);
        const now = new Date().toISOString();
        const cache = await loadCache(context);
        const warnings: string[] = [];
        const found = await candidate(
          { name: args.extension, description: "", labels: [] },
          false,
          true,
          ports,
          now,
          cache,
          warnings,
        );
        for (const warning of warnings) {
          context.logger.warn("{warning}", { warning });
        }
        const result: SearchResult = {
          format: FORMAT,
          ref: null,
          query: args.extension,
          scope: { collectives: [], registry: true },
          filters: {
            label: settings.label,
            contentType: settings.contentType,
            licensed: settings.licensed,
          },
          searchedAt: now,
          ok: found.facts !== null,
          found: found.facts ? [found] : [],
          truncated: false,
          hint: null,
        };
        context.logger.info("{e}: {n} barriers", {
          e: args.extension,
          n: found.barriers.length,
        });
        return await save(context, result, cache);
      },
    },
  },
};
