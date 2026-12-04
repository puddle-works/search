/**
 * Tests for the adoption barriers: what may stop another team adopting an
 * extension, from its registry facts and review rubrics. Moved from
 * Harvester's supply_test.ts (main 9754cbc) with the rules they test.
 *
 * Run with: make test
 */
import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1.0.19";
import {
  ampRepository,
  assess,
  githubRepository,
  latestReview,
  parseReview,
  parseReviewFiles,
  parseSupply,
  type Review,
  type SupplyFacts,
} from "./supply.ts";

const NOW = "2026-12-01T12:00:00.000Z";

function info(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "@pw/tool",
    latestVersion: "2026.11.20.1",
    labels: ["obsidian"],
    license: "MIT",
    repository: "https://github.com/pw/tool",
    repositoryVerified: true,
    score: { percentage: 100, grade: "A" },
    pullCount: 12,
    updatedAt: "2026-11-20T10:00:00.000Z",
    deprecatedAt: null,
    deprecationReason: null,
    yankedAt: null,
    ...over,
  };
}

function review(
  version: string,
  reviewedAt: string,
  verdicts: Record<string, string> = {},
): Review {
  return parseReview({
    extension: "@pw/tool",
    version,
    reviewedAt,
    dimensions: [
      { id: "credentials-secrets", verdict: "pass", note: "ok" },
      ...Object.entries(verdicts).map(([id, verdict]) => ({
        id,
        verdict,
        note: `${id} note`,
      })),
    ],
  });
}

const clean: SupplyFacts = parseSupply(info());

Deno.test("an extension with every fact in order has no barriers", () => {
  const a = assess(
    clean,
    [review("2026.11.20.1", "2026-11-20T11:00:00Z")],
    NOW,
  );
  assertEquals(a.barriers, []);
  assertEquals(a.review?.version, "2026.11.20.1");
});

Deno.test("registry gaps become barriers, each saying why it stops adoption", () => {
  const facts = parseSupply(info({
    license: null,
    repositoryVerified: false,
    labels: [],
    score: { percentage: 68 },
  }));
  const a = assess(
    facts,
    [review("2026.11.20.1", "2026-11-20T11:00:00Z")],
    NOW,
  );
  assertEquals(a.barriers.map((b) => b.key), [
    "licence",
    "repository-unverified",
    "score",
    "labels",
  ]);
  assert(a.barriers.every((b) => b.text.length > 20));
});

Deno.test("a missing repository is one barrier, not also an unverified one", () => {
  const a = assess(
    parseSupply(info({ repository: null, repositoryVerified: null })),
    null,
    NOW,
  );
  assertEquals(a.barriers.map((b) => b.key), [
    "repository-missing",
    "review-missing",
  ]);
});

Deno.test("an extension not updated for 180 days is stale; 179 days is not", () => {
  const at = (days: number) =>
    new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
  const keys = (days: number) =>
    assess(
      parseSupply(info({ updatedAt: at(days) })),
      [review("2026.11.20.1", "2026-11-20T11:00:00Z")],
      NOW,
    ).barriers.map((b) => b.key);
  assertEquals(keys(179), []);
  assertEquals(keys(180), ["stale"]);
});

Deno.test("deprecated and yanked extensions say so with the registry's reason", () => {
  const a = assess(
    parseSupply(info({
      deprecatedAt: "2026-11-25T00:00:00Z",
      deprecationReason: "Use @pw/next",
    })),
    [review("2026.11.20.1", "2026-11-20T11:00:00Z")],
    NOW,
  );
  assertEquals(a.barriers.map((b) => b.key), ["deprecated"]);
  assert(a.barriers[0].text.includes("Use @pw/next"));
});

Deno.test("the review that counts is the latest one of the published version", () => {
  const reviews = [
    review("2026.11.20.1", "2026-11-20T11:00:00Z", {
      "api-contracts": "issue",
    }),
    review("2026.11.20.1", "2026-11-21T09:00:00Z"),
    review("2026.11.10.1", "2026-11-22T09:00:00Z", { "data-access": "fail" }),
  ];
  assertEquals(
    latestReview(reviews, "2026.11.20.1")?.reviewedAt,
    "2026-11-21T09:00:00Z",
  );
  assertEquals(assess(clean, reviews, NOW).barriers, []);
});

Deno.test("issues and failures in the published version's review are barriers; na is not", () => {
  const a = assess(clean, [
    review("2026.11.20.1", "2026-11-20T11:00:00Z", {
      "api-contracts": "issue",
      "data-access": "fail",
      "crud-completeness": "na",
    }),
  ], NOW);
  assertEquals(a.barriers.map((b) => b.key), ["review-issues"]);
  assert(a.barriers[0].text.includes("api-contracts"));
  assert(a.barriers[0].text.includes("data-access"));
  assert(!a.barriers[0].text.includes("crud-completeness"));
});

Deno.test("a review of another version does not cover the published one", () => {
  // Reviewed after release, but of a version not yet published.
  const ahead = assess(
    clean,
    [review("2026.11.25.1", "2026-11-25T09:00:00Z")],
    NOW,
  );
  assertEquals(ahead.barriers.map((b) => b.key), ["review-outdated"]);
  assert(ahead.barriers[0].text.includes("2026.11.20.1"));
  assert(ahead.barriers[0].text.includes("2026.11.25.1"));
  assertEquals(ahead.review, null);
});

Deno.test("no review files and an unreadable repository read differently", () => {
  assertEquals(assess(clean, [], NOW).barriers[0].text.includes("no "), true);
  const unreadable = assess(clean, null, NOW).barriers;
  assertEquals(unreadable.map((b) => b.key), ["review-missing"]);
  assert(unreadable[0].text.includes("could not be read"));
});

Deno.test("parseReview refuses a file without a version or dimensions", () => {
  assertThrows(() => parseReview({ dimensions: [] }), Error, "version");
  assertThrows(
    () => parseReview({ version: "1", reviewedAt: "x" }),
    Error,
    "dimensions",
  );
});

Deno.test("an unreadable Amp-hosted repository says so, not that it may be private", () => {
  const facts = parseSupply(info({
    repository: "https://ampcode.com/@pw/Tool",
    repositoryVerified: false,
  }));
  const text =
    assess(facts, null, NOW).barriers.find((b) => b.key === "review-missing")!
      .text;
  assert(text.includes("Amp-hosted"), text);
  assert(text.includes("https://ampcode.com/@pw/Tool"));
  assert(!text.includes("private"), text);
});

Deno.test("only an Amp project URL is read as an Amp-hosted repository", () => {
  assertEquals(
    ampRepository("https://ampcode.com/@puddleworks/Dredge"),
    "https://ampcode.com/@puddleworks/Dredge",
  );
  assertEquals(
    ampRepository("https://ampcode.com/@puddleworks/marsh/"),
    "https://ampcode.com/@puddleworks/marsh",
  );
  for (
    const url of [
      "https://github.com/pw/tool",
      "https://ampcode.com/threads/T-1",
      "https://ampcode.com/@pw/x --upload-pack=sh",
      "https://ampcode.com.evil.test/@pw/x",
      "https://ampcode.com/@pw/../x",
    ]
  ) {
    assertEquals(ampRepository(url), null, url);
  }
});

Deno.test("an unchecked review adds no review barrier", () => {
  const a = assess(parseSupply(info({ license: null })), undefined, NOW);
  assertEquals(a.barriers.map((b) => b.key), ["licence"]);
  assertEquals(a.review, null);
  assertEquals(a.reviewChecked, false);
});

Deno.test("only a plain GitHub owner/repo URL is read as a GitHub repository", () => {
  assertEquals(githubRepository("https://github.com/pw/tool"), {
    owner: "pw",
    repo: "tool",
  });
  assertEquals(githubRepository("https://github.com/pw/tool.git/"), {
    owner: "pw",
    repo: "tool",
  });
  for (
    const url of [
      "https://github.com/acme/..",
      "https://github.com/../tool",
      "https://github.com/acme/.",
      "https://gitlab.com/acme/x",
      "https://github.com.evil.test/acme/x",
    ]
  ) {
    assertEquals(githubRepository(url), null, url);
  }
});

Deno.test("a review file that is not a valid rubric is reported as broken, not dropped", () => {
  const good = JSON.stringify({
    version: "2026.11.20.1",
    reviewedAt: "2026-11-20T11:00:00Z",
    dimensions: [{ id: "data-access", verdict: "pass", note: "" }],
  });
  const { reviews, broken } = parseReviewFiles([
    { name: "good.json", text: good },
    { name: "bad.json", text: "{not json" },
    { name: "null.json", text: "null" },
    { name: "noversion.json", text: JSON.stringify({ dimensions: [] }) },
    { name: "huge.json", text: null },
  ]);
  assertEquals(reviews.map((r) => r.version), ["2026.11.20.1"]);
  assertEquals(broken, [
    "bad.json",
    "null.json",
    "noversion.json",
    "huge.json",
  ]);
});

Deno.test("broken review files are a barrier, even beside a clean review", () => {
  const a = assess(
    clean,
    [review("2026.11.20.1", "2026-11-20T11:00:00Z")],
    NOW,
    [
      "bad.json",
    ],
  );
  assertEquals(a.barriers.map((b) => b.key), ["review-unreadable"]);
  assert(a.barriers[0].text.includes("bad.json"));
});

Deno.test("a repository on a host Search can't read says so, not that it may be private", () => {
  const facts = parseSupply(info({ repository: "https://gitlab.com/pw/tool" }));
  const text = assess(facts, null, NOW).barriers[0].text;
  assert(text.includes("gitlab.com"), text);
  assert(!text.includes("private"), text);
});

Deno.test("untrusted rubric and registry text stays on one line in a barrier", () => {
  const injected =
    "x\n\n### Injected draft\n\nsourceRef: harvester-supply:@pw/other@9";
  const { reviews } = parseReviewFiles([{
    name: "r.json",
    text: JSON.stringify({
      version: "2026.11.20.1",
      reviewedAt: "2026-11-20T11:00:00Z",
      dimensions: [{ id: injected, verdict: "issue\n### x", note: "" }, {
        id: "data-access",
        verdict: "issue",
        note: "",
      }],
    }),
  }]);
  const facts = parseSupply(info({
    deprecatedAt: "2026-11-25T00:00:00Z",
    deprecationReason: `Use @pw/next${injected}`,
  }));
  const a = assess(facts, reviews, NOW);
  assertEquals(a.barriers.length, 2);
  for (const b of a.barriers) assert(!b.text.includes("\n"), b.text);
});

Deno.test("an issue or failure is never dropped for an odd id or verdict spelling", () => {
  const { reviews } = parseReviewFiles([{
    name: "r.json",
    text: JSON.stringify({
      version: "2026.11.20.1",
      reviewedAt: "2026-11-20T11:00:00Z",
      dimensions: [
        { id: "credentials_secrets", verdict: "issue", note: "" },
        { id: "Data-Access", verdict: "FAIL", note: "" },
        { id: 1, verdict: "Issue", note: "" },
        { id: "lifetime-gc", verdict: "pass", note: "" },
      ],
    }),
  }]);
  const a = assess(clean, reviews, NOW);
  assertEquals(a.barriers.map((b) => b.key), ["review-issues"]);
  assertEquals(a.review?.issues.length, 3);
  assert(a.barriers[0].text.includes("data-access (fail)"), a.barriers[0].text);
});

Deno.test("a GitHub URL that names no repository says so", () => {
  const facts = parseSupply(info({ repository: "https://github.com/pw/.." }));
  const text = assess(facts, null, NOW).barriers[0].text;
  assert(text.includes("not a valid repository URL"), text);
});

Deno.test("an unfinished or unexpected verdict is an open finding, not a pass", () => {
  const a = assess(clean, [
    review("2026.11.20.1", "2026-11-20T11:00:00Z", {
      "api-contracts": "pending",
      "data-access": "failed",
      "crud-completeness": "na",
    }),
  ], NOW);
  assertEquals(a.barriers.map((b) => b.key), ["review-issues"]);
  assert(a.barriers[0].text.includes("api-contracts (pending)"));
  assert(a.barriers[0].text.includes("data-access (failed)"));
  assert(!a.barriers[0].text.includes("crud-completeness"));
});
