/**
 * Search's first registry version goes out private (ADR 0002). Making it
 * public is a separate step, on a named person's yes; until then the manifest
 * and CI's publish job both say private.
 *
 * Run with: make test
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";

function read(path: string): string {
  return Deno.readTextFileSync(new URL(`../../${path}`, import.meta.url));
}

/** Each `visibility:` value in the text, in order, without quotes or comments. */
function visibilities(text: string): string[] {
  return [...text.matchAll(/^\s*visibility:\s*"?([a-z]+)"?/gm)].map((m) =>
    m[1]
  );
}

Deno.test("the manifest publishes Search private", () => {
  assertEquals(visibilities(read("manifest.yaml")), ["private"]);
});

Deno.test("CI's publish job asks for private, as the manifest says", () => {
  assertEquals(visibilities(read(".github/workflows/ci.yml")), ["private"]);
});
