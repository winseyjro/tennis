// The Runtime_Config (S10 R7.1 to R7.3): the /config.json S09's WebHosting writes beside the app at deploy time
// (S09 D13). Read at start-up rather than baked in at build time, so one build serves every stage and the source never
// reads import.meta.env (R4.4).
import "./zodConfig";
import { z } from "zod";

/**
 * https anywhere; plain http only on localhost, for a local API in development. Any other http URL would send the ID
 * token in the clear. The hostname is compared after parsing, so "http://localhost.example.com" and
 * "http://localhost@example.com" don't pass as localhost.
 */
function isAllowedApiUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost");
}

const nonEmpty = z.string().min(1);

export const RuntimeConfig = z.strictObject({
  apiUrl: nonEmpty.refine(isAllowedApiUrl, { message: "apiUrl must be https, or http on localhost" }),
  userPoolId: nonEmpty,
  userPoolClientId: nonEmpty,
  region: nonEmpty,
});
export type RuntimeConfig = z.infer<typeof RuntimeConfig>;

/**
 * Fetches and checks /config.json. Rejects when the request fails, the answer isn't 2xx, the body isn't JSON (such as
 * the app's own HTML from a misrouted request) or the body fails the schema; start-up shows the same page for each.
 *
 * `no-store` because the file changes on deploy while its URL doesn't, and a stale apiUrl or pool ID would break
 * every request (R7.1). This is the one fetch outside lib/api/ (R5.10).
 */
export async function loadRuntimeConfig(fetchImpl: typeof fetch): Promise<RuntimeConfig> {
  // Called as a plain function: a browser's fetch throws "Illegal invocation" when `this` is another object.
  const response: Response = await fetchImpl("/config.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`/config.json answered ${response.status}`);
  const body: unknown = await response.json();
  return RuntimeConfig.parse(body);
}
