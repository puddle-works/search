/**
 * Tests for reading the registry's output: facts, the account's collectives,
 * names and readiness. Moved from Harvester's harvest_test.ts (main 9754cbc).
 *
 * Run with: make test
 */
import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1.0.19";
import {
  collectiveOf,
  MIN_SCORE,
  parseInfo,
  parseWhoami,
  readiness,
} from "./registry.ts";

Deno.test("a name must be @collective/name", () => {
  assertEquals(collectiveOf("@Acme/tool"), "acme");
  assertThrows(() => collectiveOf("capture"), Error, "@collective/name");
});

Deno.test("parseInfo keeps only the facts it needs", () => {
  const facts = parseInfo({
    name: "@a/b",
    pullCount: 12,
    latestVersion: "1.0.0",
    labels: ["x"],
    license: "MIT",
    repositoryVerified: null,
    score: { percentage: 90, grade: "A" },
    author: { username: "ada", displayName: "Ada L" },
    description: "kept out",
  });
  assertEquals(facts, {
    latestVersion: "1.0.0",
    labels: ["x"],
    license: "MIT",
    repositoryVerified: false,
    scorePercentage: 90,
    pullCount: 12,
  });
  assert(!JSON.stringify(facts).includes("Ada"));
});

Deno.test("parseInfo refuses output without a pull count", () => {
  assertThrows(() => parseInfo({ name: "@a/b" }), Error, "pullCount");
});

Deno.test("parseWhoami keeps only the username and collectives", () => {
  const who = parseWhoami({
    authenticated: true,
    username: "ada",
    email: "ada@example.com",
    name: "Ada L",
    collectives: ["acme", "ada"],
  });
  assertEquals(who, { username: "ada", collectives: ["acme", "ada"] });
});

Deno.test("parseWhoami accepts a collective token, which has no username", () => {
  // The shape `swamp auth whoami --json` prints for a collective token.
  const token = {
    authenticated: true,
    collectiveToken: true,
    collectiveSlug: "acme",
  };
  assertEquals(parseWhoami({ ...token, collectives: ["acme"] }), {
    username: "acme",
    collectives: ["acme"],
  });
  // An older server lists no collectives; the token still acts for its own.
  assertEquals(parseWhoami(token).collectives, ["acme"]);
  assertThrows(() => parseWhoami({}), Error, "Not signed in");
  assertThrows(
    () => parseWhoami({ collectiveSlug: "acme" }),
    Error,
    "Not signed in",
  );
});

Deno.test("readiness names a missing licence, an unverified repository and a score below 80", () => {
  const base = {
    latestVersion: "1",
    labels: [],
    license: "MIT",
    repositoryVerified: true,
    scorePercentage: MIN_SCORE,
    pullCount: 0,
  };
  assertEquals(readiness(base), []);
  assertEquals(
    readiness({
      ...base,
      license: null,
      repositoryVerified: false,
      scorePercentage: MIN_SCORE - 1,
    }).map((r) => r.key),
    ["licence", "repository", "score"],
  );
  assertEquals(readiness({ ...base, scorePercentage: null })[0].key, "score");
});
