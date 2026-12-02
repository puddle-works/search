/**
 * Reading review rubrics (`swamp-extension-review/*.json`) from GitHub, with
 * a timeout on every read and a cap on file size and count.
 *
 * Moved from Harvester's harvester.ts (main 9754cbc), with an optional
 * read-only token added.
 *
 * @module
 */
import { z } from "npm:zod@4.6.7";
import type { ReviewFile } from "./supply.ts";

/** Longest a single network read may take. */
export const FETCH_TIMEOUT_MS = 15_000;
/** Largest review file read; larger ones are reported as not valid rubrics. */
const MAX_REVIEW_BYTES = 1_000_000;
/** Most review files read from one repository. */
const MAX_REVIEW_FILES = 20;

/**
 * A status that says nothing about the repository itself: a refused or
 * expired token (401), a rate limit (403, 429) or an outage.
 */
const transient = (status: number) =>
  status === 401 || status === 403 || status === 429 || status >= 500;

/** Read a body as text, or null if it is larger than the cap. */
async function cappedText(response: Response): Promise<string | null> {
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_REVIEW_BYTES) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_REVIEW_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return new TextDecoder().decode(all);
}

const RAW_HOST = "https://raw.githubusercontent.com/";
const API_HOST = "https://api.github.com/";

/**
 * Review files from a GitHub repository. Null when the repository can't
 * be read; throws on a rate limit, an outage or a timeout. Files are fetched
 * only from raw.githubusercontent.com. An optional read-only token raises the
 * API's rate limit; it is sent to api.github.com only, never to file hosts.
 */
export async function githubReviews(
  owner: string,
  repo: string,
  get: typeof fetch = fetch,
  token?: string,
): Promise<ReviewFile[] | null> {
  const read = async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (token && url.startsWith(API_HOST)) {
      headers.set("authorization", `Bearer ${token}`);
    }
    const response = await get(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (transient(response.status)) {
      await response.body?.cancel();
      throw new Error(`GitHub refused the read (${response.status})`);
    }
    return response;
  };
  const api = `${API_HOST}repos/${owner}/${repo}`;
  const listing = await read(`${api}/contents/swamp-extension-review`, {
    headers: { accept: "application/vnd.github+json" },
  });
  if (listing.status === 404) {
    await listing.body?.cancel();
    // A missing folder and a private repository look the same here.
    const exists = await read(api);
    await exists.body?.cancel();
    return exists.ok ? [] : null;
  }
  if (!listing.ok) {
    await listing.body?.cancel();
    return null;
  }
  const parsed = z.array(
    z.object({ name: z.string(), download_url: z.string().nullable() }),
  ).safeParse(await listing.json());
  // swamp-extension-review is a file, not a folder: not a valid rubric.
  if (!parsed.success) return [{ name: "swamp-extension-review", text: null }];
  const out: ReviewFile[] = [];
  for (const entry of parsed.data.slice(0, MAX_REVIEW_FILES)) {
    if (!entry.name.endsWith(".json") || !entry.download_url) continue;
    if (!entry.download_url.startsWith(RAW_HOST)) {
      // Never fetched from anywhere else.
      out.push({ name: entry.name, text: null });
      continue;
    }
    const file = await read(entry.download_url);
    if (!file.ok) {
      await file.body?.cancel();
      out.push({ name: entry.name, text: null });
      continue;
    }
    out.push({ name: entry.name, text: await cappedText(file) });
  }
  return out;
}
