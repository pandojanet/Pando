/**
 * A Google Places listing, read for Pando MCP's `find_places` (30 Nov).
 *
 * Why it exists: the plugin's Researcher, Source agent and Fact-checker check a place on its own page —
 * and a page says little about whether the place is still open, where it is, or what its hours are.
 * Google's listing says exactly that, on the key the app already uses for the profile's place picker
 * (`lib/server/geocode.ts`, the only file that talks to Google Maps).
 *
 * What is read, and what is not, is a rule rather than a saving:
 *
 * - **Read:** name, address, the kind of place, open or closed (`businessStatus`), the place's own
 *   website (tracking parameters off), its Google Maps page and the weekly hours.
 * - ⚠ **Never a phone number.** A listing's number is a business's, but the same search can return a
 *   private tutor or a nanny listed under their own name, and invariant 13 keeps a caregiver's contact
 *   details out of Pando entirely; an agent that needs to reach a place has its website.
 * - ⚠ **Never a rating or a review.** A star average is strangers' opinion, and a Pando answer that
 *   carried it would present public information as human trust (invariant 3). An agent reports a
 *   listing as Google's public listing, never as a parent's word — `source` says so on every answer.
 * - A listing named like a person (`isPerson`, the strong half of `looksLikePerson`, passed in by the
 *   server) is dropped and counted, as in the place picker.
 *
 * Pure and import-free, so `npm run test:place-listing` loads it in plain node.
 */

/** What every answer says it is, so no agent can mistake it for a recommendation. */
export const LISTING_SOURCE = "Google Places — a public listing, not a parent's recommendation";

/** At most this many listings a call: an agent checks a place, it does not survey a town. */
export const LISTING_MAX = 10;

/**
 * The field mask. Every field here is one the reader below reads, and nothing else: the mask is what
 * Google bills by (website and hours put a Text Search in its Enterprise tier), so a field added here is
 * money as well as data. ⚠ No `nationalPhoneNumber`, `internationalPhoneNumber`, `rating`,
 * `userRatingCount` or `reviews` — see the header.
 */
export const LISTING_FIELDS = [
  "places.displayName",
  "places.formattedAddress",
  "places.primaryTypeDisplayName",
  "places.businessStatus",
  "places.websiteUri",
  "places.googleMapsUri",
  "places.regularOpeningHours.weekdayDescriptions",
].join(",");

export interface PlaceListing {
  name: string;
  address: string | null;
  /** Google's own word for the kind of place: "Gym", "Preschool", "Swimming pool". */
  kind: string | null;
  /** `open`, `closed for now` or `closed for good`; null when Google does not say. */
  status: "open" | "closed for now" | "closed for good" | null;
  website: string | null;
  maps: string | null;
  /** One line a day, as Google writes it: "Monday: 9:00 AM – 5:00 PM". */
  hours: string[] | null;
}

export type ListingFailure = "denied" | "over_limit" | "bad_request" | "unavailable";

export type ListingOutcome =
  | { ok: true; places: PlaceListing[]; dropped_as_person: number }
  | { ok: false; reason: ListingFailure };

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

const STATUS: Record<string, PlaceListing["status"]> = {
  OPERATIONAL: "open",
  CLOSED_TEMPORARILY: "closed for now",
  CLOSED_PERMANENTLY: "closed for good",
};

/** Query keys that track a click rather than name a page: taken off a listing's website. */
const TRACKING = /^(utm_[a-z]+|gclid|fbclid|msclkid|mc_[a-z]+|_ga|ref|y_source)$/i;

/** A listing's website, https or http only, without tracking parameters or a fragment. */
export function cleanWebsite(raw: unknown): string | null {
  const s = str(raw);
  if (!s) return null;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  url.hash = "";
  return url.toString();
}

/** Only a Google Maps address passes as `maps`: anything else in that field is not what it claims. */
function mapsPage(raw: unknown): string | null {
  const s = str(raw);
  if (!s) return null;
  try {
    const url = new URL(s);
    return url.protocol === "https:" && /(^|\.)google\.com$|^maps\.app\.goo\.gl$|^goo\.gl$/.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Google's Text Search answer, read into listings. A missing `places` is an empty answer, not a fault. */
export function readListings(
  body: unknown,
  opts: { limit?: number; isPerson?: (name: string) => boolean } = {},
): ListingOutcome {
  if (typeof body !== "object" || body === null) return { ok: false, reason: "unavailable" };
  const err = (body as { error?: unknown }).error;
  if (typeof err === "object" && err !== null) {
    const status = str((err as { status?: unknown }).status);
    if (status === "PERMISSION_DENIED" || status === "UNAUTHENTICATED") return { ok: false, reason: "denied" };
    if (status === "RESOURCE_EXHAUSTED") return { ok: false, reason: "over_limit" };
    if (status === "INVALID_ARGUMENT") return { ok: false, reason: "bad_request" };
    return { ok: false, reason: "unavailable" };
  }
  const raw = (body as { places?: unknown }).places;
  const list = Array.isArray(raw) ? raw : [];
  const limit = Math.max(1, Math.min(opts.limit ?? LISTING_MAX, LISTING_MAX));
  const places: PlaceListing[] = [];
  let dropped = 0;
  for (const p of list) {
    if (places.length >= limit) break;
    if (typeof p !== "object" || p === null) continue;
    const o = p as Record<string, unknown>;
    const name = str((o.displayName as { text?: unknown } | undefined)?.text);
    if (!name) continue;
    if (opts.isPerson?.(name)) {
      dropped++;
      continue;
    }
    const hours = (o.regularOpeningHours as { weekdayDescriptions?: unknown } | undefined)?.weekdayDescriptions;
    places.push({
      name,
      address: str(o.formattedAddress),
      kind: str((o.primaryTypeDisplayName as { text?: unknown } | undefined)?.text),
      status: STATUS[str(o.businessStatus) ?? ""] ?? null,
      website: cleanWebsite(o.websiteUri),
      maps: mapsPage(o.googleMapsUri),
      hours: Array.isArray(hours) ? hours.map(str).filter((h): h is string => h !== null).slice(0, 7) : null,
    });
  }
  return { ok: true, places, dropped_as_person: dropped };
}
