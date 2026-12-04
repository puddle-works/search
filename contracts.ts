import type { Contracts } from "https://raw.githubusercontent.com/puddle-works/puddle-tooling/v0.2.3/contracts/check.ts";
import { model as search } from "./extensions/models/search.ts";

// Maps each model instance a workflow reads with data.latest(...) to its type
// and the data names it writes. No workflow reads Search's data: callers run
// its methods and read the JSON output, as ADR 0001 says.
export const CONTRACTS: Contracts = {
  search: { model: search, data: { result: "result", cache: "cache" } },
};
