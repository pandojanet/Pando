/**
 * Google's listing of a place, read for Pando MCP's `find_places` (30 Nov): what is kept, what never is
 * (a phone, a rating, a review), a person-named listing dropped, a website without its tracking.
 */
import fs from "node:fs";

let pass = 0;
let fail = 0;
const ok = (label: string, cond: boolean, detail = "") => {
  if (cond) {
    pass++;
    console.log(`  ok    ${label}`);
  } else {
    fail++;
    console.log(`  FAIL  ${label}${detail ? `  ${detail}` : ""}`);
  }
};
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const m = (await import(`../lib/place-listing.ts?v=${Date.now()}`)) as typeof import("../lib/place-listing.ts");

const google = {
  places: [
    {
      displayName: { text: "Kidspace Children's Museum" },
      formattedAddress: "480 N Arroyo Blvd, Pasadena, CA 91103, USA",
      primaryTypeDisplayName: { text: "Children's museum" },
      businessStatus: "OPERATIONAL",
      websiteUri: "https://kidspacemuseum.org/?utm_source=google&utm_medium=organic&visit=1#top",
      googleMapsUri: "https://maps.google.com/?cid=123",
      regularOpeningHours: { weekdayDescriptions: ["Monday: Closed", "Tuesday: 9:30 AM – 5:00 PM"] },
      nationalPhoneNumber: "(626) 555-0142",
      rating: 4.7,
      reviews: [{ text: { text: "We loved it" } }],
    },
    { displayName: { text: "Ms. Diane Tutoring" }, formattedAddress: "Altadena, CA" },
    { displayName: { text: "Old Gym" }, businessStatus: "CLOSED_PERMANENTLY", websiteUri: "javascript:alert(1)", googleMapsUri: "https://evil.example/maps" },
    { displayName: { text: "" } },
    "junk",
  ],
};
const isPerson = (n: string) => /^Ms\.? /.test(n);
const r = m.readListings(google, { isPerson });

ok("a listing keeps name, address, kind, status, website, maps and hours", r.ok && r.places[0].name === "Kidspace Children's Museum" &&
  r.places[0].address?.startsWith("480 N Arroyo") === true && r.places[0].kind === "Children's museum" && r.places[0].status === "open" &&
  r.places[0].maps === "https://maps.google.com/?cid=123" && r.places[0].hours?.length === 2, JSON.stringify(r));
ok("the website loses its tracking parameters and fragment, keeps its own", r.ok && r.places[0].website === "https://kidspacemuseum.org/?visit=1", r.ok ? String(r.places[0].website) : "");
const out = JSON.stringify(r);
ok("never a phone number, a rating or a review (invariants 13 and 3)", !/555-0142|4\.7|loved it|rating|review|phone/i.test(out), out);
ok("a listing named like a person is dropped and counted", r.ok && r.dropped_as_person === 1 && !out.includes("Diane"));
ok("closed for good is said; a javascript: website and a non-Google maps page are refused", r.ok && r.places[1]?.status === "closed for good" && r.places[1].website === null && r.places[1].maps === null, JSON.stringify(r.ok && r.places[1]));
ok("a nameless listing and junk are skipped", r.ok && r.places.length === 2);
ok("the limit holds, and never above LISTING_MAX", (() => {
  const many = { places: Array.from({ length: 30 }, (_, i) => ({ displayName: { text: `Place ${i}` } })) };
  const a = m.readListings(many, { limit: 3 });
  const b = m.readListings(many, { limit: 99 });
  return a.ok && a.places.length === 3 && b.ok && b.places.length === m.LISTING_MAX;
})());
ok("no `places` is an empty answer, not a fault", (() => { const e = m.readListings({}); return e.ok && e.places.length === 0; })());
ok("Google's errors are named: denied, over the limit, a bad request, anything else unavailable",
  (m.readListings({ error: { status: "PERMISSION_DENIED" } }) as { reason: string }).reason === "denied" &&
  (m.readListings({ error: { status: "RESOURCE_EXHAUSTED" } }) as { reason: string }).reason === "over_limit" &&
  (m.readListings({ error: { status: "INVALID_ARGUMENT" } }) as { reason: string }).reason === "bad_request" &&
  (m.readListings({ error: { status: "INTERNAL" } }) as { reason: string }).reason === "unavailable" &&
  (m.readListings(null) as { reason: string }).reason === "unavailable");
ok("the field mask asks for nothing the reader drops: no phone, rating, reviews", !/Phone|rating|Rating|reviews/.test(m.LISTING_FIELDS) && m.LISTING_FIELDS.split(",").every((f) => f.startsWith("places.")));
ok("every answer says it is Google's public listing, not a parent's", /not a parent's recommendation/.test(m.LISTING_SOURCE));
ok("cleanWebsite refuses a URL with credentials", m.cleanWebsite("https://user:pw@example.com/") === null);

/* The wiring the pure module cannot see. */
const geo = read("lib/server/geocode.ts");
const server = read("lib/server/mcp/server.ts");
ok("find_places is a read tool in the registry", /find_places: "read"/.test(read("lib/mcp/tool-names.ts")));
ok("the server's call has a whole-server daily ceiling, counted before Google is asked", /rateLimitedKey\("server", "mcp_places"\)/.test(geo) && geo.indexOf('rateLimitedKey("server", "mcp_places")') < geo.indexOf("${base}/v1/places:searchText"));
ok("the tool runs outside a transaction and refuses contact details in a search", /tool\("find_places"[\s\S]{0,2500}outside: true[\s\S]{0,400}hasContactDetail\(query\)/.test(server));
ok("the log line carries counts only", /console\.info\("\[geocode\] listing", \{ found: outcome\.places\.length, dropped: outcome\.dropped_as_person, centred: centre !== null \}\)/.test(geo));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
