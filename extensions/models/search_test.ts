/**
 * Tests for the search model: its methods, settings and stored data, with
 * stub ports in place of swamp and GitHub.
 *
 * Run with: make test
 */
import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { createModelTestContext } from "jsr:@swamp-club/swamp-testing@0.20261030.68";
import { GlobalArgsSchema, model } from "./search.ts";
import { parseSearchResult } from "./_lib/contract.ts";
import type { FindPorts } from "./_lib/search.ts";

function stub(calls: string[] = []): FindPorts {
  return {
    whoami: () => Promise.resolve({ username: "ada", collectives: ["acme"] }),
    search: (args) => {
      calls.push(args.join(" "));
      return Promise.resolve(
        args.includes("--collective")
          ? [{ name: "@acme/stale", description: "Ours", labels: [] }]
          : [{ name: "@pub/stale", description: "Theirs", labels: [] }],
      );
    },
    info: (name) =>
      Promise.resolve({
        name,
        latestVersion: "1.0.0",
        labels: ["git"],
        license: "MIT",
        repository: null,
        repositoryVerified: false,
        score: { percentage: 90 },
        pullCount: 1,
        updatedAt: "2026-11-20T00:00:00Z",
      }),
    reviews: () => Promise.resolve([]),
  };
}

type Written = { specName: string; name: string; data: unknown };

Deno.test("the model type is @puddleworks/search", () => {
  assertEquals(model.type, "@puddleworks/search");
  assertEquals(Object.keys(model.methods).sort(), ["assess_extension", "find"]);
});

Deno.test("find writes a search-result/v1 and keeps a cache for the next run", async () => {
  const calls: string[] = [];
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: GlobalArgsSchema.parse({}),
  });
  await model.methods.find.execute(
    {
      text: "list stale branches",
      max: 3,
      barriers: true,
      _ports: stub(calls),
    },
    context,
  );
  const written = getWrittenResources() as unknown as Written[];
  const result = parseSearchResult(
    written.find((w) => w.specName === "result")!.data,
  );
  assertEquals(result.found.map((f) => f.name), ["@acme/stale", "@pub/stale"]);
  assertEquals(result.found[1].barriers.map((b) => b.key), [
    "repository-missing",
    "review-missing",
  ]);
  assert(written.some((w) => w.specName === "cache"));

  // A second run reads the stored cache and searches nothing again.
  const before = calls.length;
  await model.methods.find.execute(
    {
      text: "list stale branches",
      max: 3,
      barriers: true,
      _ports: stub(calls),
    },
    context,
  );
  assertEquals(calls.length, before);
});

Deno.test("the settings' filters and collectives scope every caller's search", async () => {
  const calls: string[] = [];
  const { context } = createModelTestContext({
    globalArgs: GlobalArgsSchema.parse({
      collectives: ["team-a"],
      label: "git",
      licensed: true,
    }),
  });
  await model.methods.find.execute(
    { text: "stale branches", max: 1, barriers: false, _ports: stub(calls) },
    context,
  );
  assertEquals(calls, [
    "extension search stale branches --collective team-a --label git --licensed --json",
    "extension search stale branches --label git --licensed --json",
  ]);
});

Deno.test("assess_extension reports one named extension's barriers", async () => {
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: GlobalArgsSchema.parse({}),
  });
  await model.methods.assess_extension.execute(
    { extension: "@team-a/thing", _ports: stub() },
    context,
  );
  const result = parseSearchResult(
    (getWrittenResources() as unknown as Written[])
      .find((w) => w.specName === "result")!.data,
  );
  assertEquals(result.query, "@team-a/thing");
  assertEquals(result.hint, null);
  assertEquals(result.found[0].name, "@team-a/thing");
  assertEquals(result.found[0].fromCollective, false);
  assertEquals(result.found[0].version, "1.0.0");
  assertEquals(result.found[0].barriers.map((b) => b.key), [
    "repository-missing",
    "review-missing",
  ]);
});

Deno.test("the GitHub token is optional and marked sensitive", () => {
  assertEquals(GlobalArgsSchema.parse({}).licensed, false);
  const meta = GlobalArgsSchema.shape.githubToken.meta();
  assertEquals(meta?.sensitive, true);
});

Deno.test("find logs what it is doing, and each failed read as a warning", async () => {
  const ports = stub();
  ports.info = () => Promise.reject(new Error("timed out"));
  const { context, getLogs } = createModelTestContext({
    globalArgs: GlobalArgsSchema.parse({ collectives: ["acme"] }),
  });
  await model.methods.find.execute(
    { text: "stale branches", max: 1, barriers: true, _ports: ports },
    context,
  );
  const logs = getLogs().map((l) => [l.level, l.message, l.args[0]]);
  assertEquals(logs[0], ["info", "Searching for {text}", {
    text: "stale branches",
  }]);
  assert(
    logs.some(([level, message, args]) =>
      level === "warning" && message === "{warning}" &&
      (args as { warning: string }).warning ===
        "Could not read @acme/stale from the registry: timed out"
    ),
    JSON.stringify(logs),
  );
});

Deno.test("assess_extension says why it couldn't read an extension", async () => {
  const ports = stub();
  ports.info = () => Promise.reject(new Error("not found"));
  const { context, getLogs, getWrittenResources } = createModelTestContext({
    globalArgs: GlobalArgsSchema.parse({}),
  });
  await model.methods.assess_extension.execute(
    { extension: "@team-a/gone", _ports: ports },
    context,
  );
  const result = parseSearchResult(
    (getWrittenResources() as unknown as Written[])
      .find((w) => w.specName === "result")!.data,
  );
  assertEquals([result.ok, result.found], [false, []]);
  assert(
    getLogs().some((l) =>
      l.level === "warning" &&
      (l.args[0] as { warning?: string })?.warning ===
        "Could not read @team-a/gone from the registry: not found"
    ),
  );
});
