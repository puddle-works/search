/**
 * Tests for reading review rubrics from GitHub: timeouts, rate limits, where
 * files may come from, size caps and the optional read-only token. The first
 * two moved from Harvester's harvester_test.ts (main 9754cbc).
 *
 * Run with: make test
 */
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1.0.19";
import { githubReviews } from "./github.ts";

/** A fetch stub answering by URL, recording each call and whether it had a timeout. */
function stubFetch(routes: Record<string, () => Response>) {
  const calls: { url: string; signal: boolean }[] = [];
  const get = (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, signal: init?.signal instanceof AbortSignal });
    const route = routes[url];
    return Promise.resolve(route ? route() : new Response("", { status: 404 }));
  };
  return { get: get as typeof fetch, calls };
}

const API = "https://api.github.com/repos/acme/tool";
const RAW =
  "https://raw.githubusercontent.com/acme/tool/main/swamp-extension-review";
const listing = (files: { name: string; download_url: string }[]) => () =>
  Response.json(files);

Deno.test("GitHub reads time out, and an outage or rate limit is never a barrier", async () => {
  const outage = stubFetch({
    [`${API}`]: () => new Response("", { status: 503 }),
  });
  await assertRejects(
    () => githubReviews("acme", "tool", outage.get),
    Error,
    "503",
  );
  assert(outage.calls.every((c) => c.signal));

  const limited = stubFetch({
    [`${API}/contents/swamp-extension-review`]: listing([
      { name: "a.json", download_url: `${RAW}/a.json` },
    ]),
    [`${RAW}/a.json`]: () => new Response("", { status: 429 }),
  });
  await assertRejects(
    () => githubReviews("acme", "tool", limited.get),
    Error,
    "429",
  );
});

Deno.test("GitHub review files come only from raw.githubusercontent.com and are size-capped", async () => {
  const big = "x".repeat(1_100_000);
  const s = stubFetch({
    [`${API}/contents/swamp-extension-review`]: listing([
      { name: "a.json", download_url: `${RAW}/a.json` },
      { name: "big.json", download_url: `${RAW}/big.json` },
    ]),
    [`${RAW}/a.json`]: () => new Response('{"version":"1"}'),
    [`${RAW}/big.json`]: () => new Response(big),
  });
  assertEquals(await githubReviews("acme", "tool", s.get), [
    { name: "a.json", text: '{"version":"1"}' },
    { name: "big.json", text: null },
  ]);
  // A file elsewhere is never fetched, and is reported as not a valid rubric.
  const elsewhere = stubFetch({
    [`${API}/contents/swamp-extension-review`]: listing([
      { name: "a.json", download_url: "http://169.254.169.254/a.json" },
    ]),
  });
  assertEquals(await githubReviews("acme", "tool", elsewhere.get), [
    { name: "a.json", text: null },
  ]);
  assert(!elsewhere.calls.some((c) => c.url.startsWith("http://169")));
  // swamp-extension-review is a file, not a folder.
  const file = stubFetch({
    [`${API}/contents/swamp-extension-review`]: () =>
      Response.json({ name: "swamp-extension-review", type: "file" }),
  });
  assertEquals(await githubReviews("acme", "tool", file.get), [
    { name: "swamp-extension-review", text: null },
  ]);
});

Deno.test("a token goes only to api.github.com, never to raw file hosts", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const get = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({
      url,
      auth: new Headers(init?.headers).get("authorization"),
    });
    if (url === `${API}/contents/swamp-extension-review`) {
      return Promise.resolve(
        Response.json([{ name: "a.json", download_url: `${RAW}/a.json` }]),
      );
    }
    return Promise.resolve(new Response('{"version":"1"}'));
  }) as typeof fetch;
  await githubReviews("acme", "tool", get, "ghp_secret");
  assertEquals(seen, [
    {
      url: `${API}/contents/swamp-extension-review`,
      auth: "Bearer ghp_secret",
    },
    { url: `${RAW}/a.json`, auth: null },
  ]);
  // Without a token nothing is sent.
  seen.length = 0;
  await githubReviews("acme", "tool", get);
  assert(seen.every((s) => s.auth === null));
});

Deno.test("a refused token is never a barrier: 401 is a failed read, not a missing rubric", async () => {
  const s = stubFetch({
    [`${API}/contents/swamp-extension-review`]: () =>
      new Response("", { status: 401 }),
  });
  await assertRejects(
    () => githubReviews("acme", "tool", s.get, "ghp_expired"),
    Error,
    "401",
  );
});
