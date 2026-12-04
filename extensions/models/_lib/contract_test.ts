/**
 * Tests for the search-result/v1 contract: the published example is valid,
 * readers ignore fields they don't know, and a required field is required.
 *
 * Run with: make test
 */
import { assertEquals, assertThrows } from "jsr:@std/assert@1.0.19";
import { FORMAT, parseSearchResult } from "./contract.ts";

const example = JSON.parse(
  await Deno.readTextFile(
    new URL(
      "../../../docs/contracts/search-result-v1.example.json",
      import.meta.url,
    ),
  ),
);

Deno.test("the published example is a valid search-result/v1", () => {
  const r = parseSearchResult(example);
  assertEquals(r.format, FORMAT);
  assertEquals(r.found[0].fromCollective, true);
  assertEquals(r.hint?.suggestion, "reuse");
  assertEquals(r.truncated, false);
});

Deno.test("a result written before truncated was added reads as not truncated", () => {
  const { truncated: _, ...older } = example;
  assertEquals(parseSearchResult(older).truncated, false);
});

Deno.test("a reader ignores fields it doesn't know", () => {
  const r = parseSearchResult({ ...example, extra: 1 });
  assertEquals("extra" in r, false);
});

Deno.test("another format, or a result without found, is refused", () => {
  assertThrows(() => parseSearchResult({ ...example, format: "x/v2" }));
  const { found: _, ...rest } = example;
  assertThrows(() => parseSearchResult(rest));
});
