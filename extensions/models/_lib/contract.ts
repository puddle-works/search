/**
 * The `puddleworks.dev/search-result/v1` contract: what `find` and
 * `assess_extension` return. Writers may add optional fields; readers ignore
 * fields they don't know. Callers such as Capture keep their own copy and
 * test it against `docs/contracts/search-result-v1.example.json`.
 *
 * @module
 */
import { z } from "npm:zod@4.6.7";

/** The format this module reads and writes. */
export const FORMAT = "puddleworks.dev/search-result/v1";

const BarrierSchema = z.object({ key: z.string(), text: z.string() });

const FactsSchema = z.object({
  license: z.string().nullable(),
  repository: z.string().nullable(),
  repositoryVerified: z.boolean(),
  score: z.number().nullable(),
  updatedAt: z.string().nullable(),
  deprecated: z.string().nullable(),
  yanked: z.string().nullable(),
  review: z.object({ version: z.string(), issues: z.array(z.string()) })
    .nullable(),
  reviewChecked: z.boolean(),
});

const FoundSchema = z.object({
  name: z.string(),
  description: z.string(),
  labels: z.array(z.string()),
  fromCollective: z.boolean(),
  version: z.string().nullable(),
  facts: FactsSchema.nullable(),
  barriers: z.array(BarrierSchema),
});

const HintSchema = z.object({
  suggestion: z.enum(["reuse", "smoosh", "create"]),
  verdicts: z.array(z.string()),
  reason: z.string(),
});

/** One search-result/v1. */
export const SearchResultSchema = z.object({
  format: z.literal(FORMAT),
  ref: z.string().nullable().default(null),
  query: z.string(),
  scope: z.object({
    collectives: z.array(z.string()),
    registry: z.boolean(),
  }),
  filters: z.object({
    label: z.string(),
    contentType: z.string(),
    licensed: z.boolean(),
  }),
  searchedAt: z.string(),
  ok: z.boolean(),
  found: z.array(FoundSchema),
  // True when more matched than max. Results written before it read as false.
  truncated: z.boolean().default(false),
  hint: HintSchema.nullable(),
});

export type SearchResult = z.infer<typeof SearchResultSchema>;
export type Found = z.infer<typeof FoundSchema>;
export type Facts = z.infer<typeof FactsSchema>;
export type Hint = z.infer<typeof HintSchema>;

/** Read a search-result/v1; throws when it is another format or malformed. */
export function parseSearchResult(raw: unknown): SearchResult {
  return SearchResultSchema.parse(raw);
}
