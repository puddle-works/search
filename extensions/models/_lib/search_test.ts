/**
 * Tests for finding what already exists: the query, the scope (the
 * organisation's collectives first, then the registry), the filters, each
 * candidate's barriers, the cache and the Reuse / Smoosh / Create hint.
 *
 * Run with: make test
 */
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  type Cache,
  find,
  type FindPorts,
  reuseHint,
  searchArgs,
  searchQuery,
  type SearchSettings,
} from "./search.ts";
import type { ReviewFile } from "./supply.ts";

const NOW = "2026-12-01T12:00:00.000Z";
const ANY: SearchSettings = {
  collectives: [],
  label: "",
  contentType: "",
  licensed: false,
};

function info(name: string, over: Record<string, unknown> = {}) {
  return {
    name,
    latestVersion: "2026.11.20.1",
    labels: ["github"],
    license: "MIT",
    repository: `https://github.com/acme/${name.split("/")[1]}`,
    repositoryVerified: true,
    score: { percentage: 90 },
    pullCount: 3,
    updatedAt: "2026-11-20T10:00:00.000Z",
    deprecatedAt: null,
    yankedAt: null,
    ...over,
  };
}

const CLEAN_REVIEW: ReviewFile[] = [{
  name: "r.json",
  text: JSON.stringify({
    version: "2026.11.20.1",
    reviewedAt: "2026-11-20T11:00:00Z",
    dimensions: [{ id: "data-access", verdict: "pass", note: "" }],
  }),
}];

/** Stub ports: search rows by collective ("*" for the registry), info by name. */
function ports(
  rows: Record<string, { name: string; labels?: string[] }[]>,
  infos: Record<string, Record<string, unknown>> = {},
  opts: { collectives?: string[]; failSearch?: boolean } = {},
) {
  const calls: string[] = [];
  const p: FindPorts = {
    whoami: () => {
      calls.push("whoami");
      return Promise.resolve({
        username: "ada",
        collectives: opts.collectives ?? [],
      });
    },
    search: (args) => {
      calls.push(`search ${args.join(" ")}`);
      if (opts.failSearch) return Promise.reject(new Error("no swamp"));
      const at = args.indexOf("--collective");
      const key = at === -1 ? "*" : args[at + 1];
      return Promise.resolve(
        (rows[key] ?? []).map((r) => ({
          description: `${r.name} does it`,
          labels: [],
          ...r,
        })),
      );
    },
    info: (name) => {
      calls.push(`info ${name}`);
      return Promise.resolve(infos[name] ?? info(name));
    },
    reviews: (repository) => {
      calls.push(`reviews ${repository}`);
      return Promise.resolve(CLEAN_REVIEW);
    },
  };
  return { ports: p, calls };
}

const input = (
  text: string,
  over: Partial<Parameters<typeof find>[0]> = {},
) => ({
  text,
  max: 3,
  barriers: true,
  ref: null,
  ...over,
});

Deno.test("the query is at most four content words of what was asked", () => {
  assertEquals(
    searchQuery("How many open issues does my repo have this week?"),
    "open issues repo week",
  );
  assertEquals(searchQuery("what is it"), "");
});

Deno.test("search flags come only from the filters that are set, and a collective scopes it", () => {
  assertEquals(searchArgs("stale branches", ANY), [
    "extension",
    "search",
    "stale branches",
    "--json",
  ]);
  assertEquals(
    searchArgs(
      "stale branches",
      { ...ANY, label: "github", contentType: "workflows", licensed: true },
      "acme",
    ),
    [
      "extension",
      "search",
      "stale branches",
      "--collective",
      "acme",
      "--label",
      "github",
      "--content-type",
      "workflows",
      "--licensed",
      "--json",
    ],
  );
});

Deno.test("the hint: reuse a recipe pack, smoosh with Factory's verdicts, or create", () => {
  const f = (name: string, labels: string[] = []) => ({ name, labels });
  assertEquals(
    reuseHint([f("@x/tools"), f("@x/recipes", ["puddlerouter-recipe"])])
      .verdicts,
    ["done"],
  );
  assertEquals(reuseHint([f("@puddleworks/stock")]).verdicts, [
    "recipe-in-our-extension",
    "workflow-in-our-extension",
  ]);
  assertEquals(reuseHint([f("@puddleworksx/stock")]), {
    suggestion: "smoosh",
    verdicts: ["recipe-in-pack", "workflow-app"],
    reason:
      "@puddleworksx/stock may do most of it; put a recipe or workflow on top of the one that fits.",
  });
  assertEquals(reuseHint([]).suggestion, "create");
});

Deno.test("a deprecated or yanked candidate is shown but never suggested (S7)", async () => {
  const { ports: p } = ports(
    { "*": [{ name: "@x/old", labels: ["puddlerouter-recipe"] }] },
    {
      "@x/old": info("@x/old", {
        deprecatedAt: "2026-11-25T00:00:00Z",
        deprecationReason: "Use @x/new",
      }),
    },
  );
  const r = await find(input("stale branches"), p, ANY, NOW, {});
  assertEquals(r.result.found.map((f) => f.name), ["@x/old"]);
  assertEquals(r.result.found[0].barriers.map((b) => b.key), ["deprecated"]);
  assertEquals(r.result.hint?.suggestion, "create");
});

Deno.test("the organisation's collectives are searched first, then the registry, up to max in all", async () => {
  const { ports: p, calls } = ports(
    {
      acme: [{ name: "@acme/stale" }, { name: "@other/leak" }],
      "*": [
        { name: "@pub/one" },
        { name: "@acme/stale" },
        { name: "@pub/two" },
        { name: "@pub/three" },
      ],
    },
    {},
    { collectives: ["acme"] },
  );
  const { result } = await find(input("list stale branches"), p, ANY, NOW, {});
  // A collective's search keeps only names in that collective.
  assertEquals(result.found.map((f) => [f.name, f.fromCollective]), [
    ["@acme/stale", true],
    ["@pub/one", false],
    ["@pub/two", false],
  ]);
  assertEquals(result.scope, { collectives: ["acme"], registry: true });
  assertEquals(calls.slice(0, 3), [
    "whoami",
    "search extension search stale branches --collective acme --json",
    "search extension search stale branches --json",
  ]);
});

Deno.test("collectives set in the settings replace the account's", async () => {
  const { ports: p, calls } = ports({}, {}, { collectives: ["acme"] });
  const { result } = await find(
    input("stale branches"),
    p,
    {
      ...ANY,
      collectives: ["Team-A", "bad name"],
    },
    NOW,
    {},
  );
  assert(!calls.includes("whoami"));
  // A name that isn't a slug never becomes an argument.
  assertEquals(result.scope.collectives, ["team-a"]);
});

Deno.test("licensed is off by default, and a missing licence is a barrier instead (S5)", async () => {
  const { ports: p, calls } = ports(
    { "*": [{ name: "@x/free" }] },
    { "@x/free": info("@x/free", { license: null }) },
  );
  const { result } = await find(input("stale branches"), p, ANY, NOW, {});
  assert(!calls.some((c) => c.includes("--licensed")));
  assertEquals(result.filters.licensed, false);
  assertEquals(result.found[0].barriers.map((b) => b.key), ["licence"]);
  assertEquals(result.found[0].facts?.license, null);
});

Deno.test("each candidate carries its version, facts and review", async () => {
  const { ports: p } = ports({ "*": [{ name: "@x/tool" }] });
  const { result } = await find(input("stale branches"), p, ANY, NOW, {});
  assertEquals(result.found[0], {
    name: "@x/tool",
    description: "@x/tool does it",
    labels: ["github"],
    fromCollective: false,
    version: "2026.11.20.1",
    facts: {
      license: "MIT",
      repository: "https://github.com/acme/tool",
      repositoryVerified: true,
      score: 90,
      updatedAt: "2026-11-20T10:00:00.000Z",
      deprecated: null,
      yanked: null,
      review: { version: "2026.11.20.1", issues: [] },
      reviewChecked: true,
    },
    barriers: [],
  });
  assertEquals(result.hint?.suggestion, "smoosh");
  assertEquals(result.ok, true);
});

Deno.test("an Amp-hosted rubric is not checked by Search: no clone, no barrier (S6)", async () => {
  const { ports: p, calls } = ports(
    { "*": [{ name: "@x/amp" }] },
    {
      "@x/amp": info("@x/amp", {
        repository: "https://ampcode.com/@pw/amp",
      }),
    },
  );
  const { result } = await find(input("stale branches"), p, ANY, NOW, {});
  assert(!calls.some((c) => c.startsWith("reviews")));
  assertEquals(result.found[0].facts?.reviewChecked, false);
  assertEquals(result.found[0].barriers, []);
});

Deno.test("barriers: false reads no facts", async () => {
  const { ports: p, calls } = ports({ "*": [{ name: "@x/tool" }] });
  const { result } = await find(
    input("stale branches", { barriers: false }),
    p,
    ANY,
    NOW,
    {},
  );
  assertEquals(calls, [
    "whoami",
    "search extension search stale branches --json",
  ]);
  assertEquals(result.found[0].facts, null);
  assertEquals(result.found[0].version, null);
});

Deno.test("an extension whose facts can't be read is kept without them", async () => {
  const { ports: p } = ports({ "*": [{ name: "@x/tool" }] });
  p.info = () => Promise.reject(new Error("timeout"));
  const { result } = await find(input("stale branches"), p, ANY, NOW, {});
  assertEquals(result.found.map((f) => [f.name, f.facts]), [["@x/tool", null]]);
});

Deno.test("a failed search, or nothing to search for, is ok: false with no hint", async () => {
  const failed = await find(
    input("stale branches"),
    ports({}, {}, { failSearch: true }).ports,
    ANY,
    NOW,
    {},
  );
  assertEquals(
    [failed.result.ok, failed.result.found, failed.result.hint],
    [false, [], null],
  );
  const { ports: p, calls } = ports({ "*": [{ name: "@x/tool" }] });
  const empty = await find(input("what is it"), p, ANY, NOW, {});
  assertEquals([empty.result.ok, empty.result.query], [false, ""]);
  assertEquals(calls, []);
});

Deno.test("searches and facts are cached for a day; a new version reads its rubric again", async () => {
  const { ports: p, calls } = ports({ "*": [{ name: "@x/tool" }] });
  let cache: Cache = {};
  ({ cache } = await find(input("stale branches"), p, ANY, NOW, cache));
  const first = calls.length;
  const later = "2026-12-02T11:59:00.000Z";
  ({ cache } = await find(input("branches stale"), p, ANY, later, cache));
  // Same words, other order: a different query, so it searches; the rest is cached.
  assertEquals(calls.slice(first), [
    "whoami",
    "search extension search branches stale --json",
  ]);
  const dayAfter = "2026-12-02T12:00:00.000Z";
  const mark = calls.length;
  await find(input("stale branches"), p, ANY, dayAfter, cache);
  assert(calls.slice(mark).includes("info @x/tool"));
  assert(calls.slice(mark).includes("reviews https://github.com/acme/tool"));
});

Deno.test("the ref is echoed back and the result names its format", async () => {
  const { ports: p } = ports({});
  const { result } = await find(
    input("stale branches", { ref: "capture:r-1" }),
    p,
    ANY,
    NOW,
    {},
  );
  assertEquals(result.format, "puddleworks.dev/search-result/v1");
  assertEquals(result.ref, "capture:r-1");
  assertEquals(result.searchedAt, NOW);
});
