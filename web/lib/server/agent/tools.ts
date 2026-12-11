import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { marketConfig } from "@/lib/markets";
import { bandsForBirthYears, bandsInQuestion, focusInQuestion } from "@/lib/matching";
import { applyFit } from "@/lib/answer-fit";
import { inAnotherState, keyFactsFirst, mentionsName } from "@/lib/public-info";
import { subcategoryWord } from "@/lib/answer";
import { PRICE_BAND, PRICE_UNIT, WORTH_IT } from "@/lib/seed-chat/scripts";
import { planSegments, toGsm7 } from "@/lib/sms-segments";
import type { KnownProfile } from "@/lib/onboarding";
import { childAgeYears, type AgentSource, type AgentState } from "@/lib/agent-voice";
import { focusOptions, retrieveFor, type ShareCandidate } from "@/lib/server/repo/retrieval";
import { judgeFit } from "@/lib/server/answer-fit";
import { placeForQuestion, searchLocationFor } from "@/lib/server/place-for-question";
import { searchPublicInformation } from "@/lib/server/web-search";
import { findListings } from "@/lib/server/geocode";
import { upcomingEvents } from "@/lib/server/repo/agent";

/**
 * The agent's tools (11 Dec, docs/plans/2026-12-11-pando-agent.md, B1–B4).
 *
 * The rule the whole design rests on: **a tool hands the model only what Pando may say.** Parents'
 * records come through the same retrieval and fit check as the old answer (invariant 1's caregivers are
 * never asked for — `caregivers: false`), web findings through the same reader with its person filter
 * and its state check, events only when still ahead. So a model that would like to say something else
 * has nothing to say it with — and the reviewer checks it said only what is here.
 *
 * Every item gets a short ref ("p1", "w2", "e1", "g1") that the reply names in `offered_refs`, so the
 * answer row can say which parents' records it used (`share_ids`, the thanks loop) and the next turn
 * knows what "the first one" was.
 */

export interface TurnItem {
  ref: string;
  name: string;
  source: AgentSource;
  shareId?: string;
  labels?: string[];
  area?: string | null;
  detail?: string | null;
  url?: string | null;
}

/** What one turn's tools found, by ref. */
export class TurnRegistry {
  readonly items = new Map<string, TurnItem>();
  private counts: Record<string, number> = {};
  /** Every tool call made, by name, in order (the report and the trace). */
  readonly calls: string[] = [];
  webSearches = 0;

  add(prefix: "p" | "w" | "e" | "g", item: Omit<TurnItem, "ref">): string {
    const existing = [...this.items.values()].find((i) => i.source === item.source && i.name.toLowerCase() === item.name.toLowerCase());
    if (existing) return existing.ref;
    this.counts[prefix] = (this.counts[prefix] ?? 0) + 1;
    const ref = `${prefix}${this.counts[prefix]}`;
    this.items.set(ref, { ref, ...item });
    return ref;
  }

  /**
   * What the last reply offered, under the same refs, so "the first one" and a ref the model carries
   * over mean the same item, and a new lookup numbers on from them.
   */
  seed(offered: AgentState["offered"]): void {
    for (const o of offered) {
      const m = /^([pweg])(\d+)$/.exec(o.ref);
      if (!m || this.items.has(o.ref)) continue;
      this.items.set(o.ref, { ref: o.ref, name: o.name, source: o.source, area: o.area ?? null, detail: o.detail ?? null, ...(o.share_id ? { shareId: o.share_id } : {}) });
      this.counts[m[1]!] = Math.max(this.counts[m[1]!] ?? 0, Number(m[2]));
    }
  }

  urls(): string[] {
    return [...this.items.values()].map((i) => i.url).filter((u): u is string => !!u);
  }
}

export interface ToolContext {
  marketId: string;
  personId: string | null;
  profile: KnownProfile | null;
  forSelf: boolean;
  /** "Tuesday 9 December 2026" etc. — the market's today, yyyy-mm-dd. */
  today: string;
  /** The children with their birth month when known (F4), for an event's age range. */
  children?: Array<{ birth_year: number | null; birth_month: number | null }>;
}

/** A parent's note, GSM-7 or not at all (the rule `inbound.ts`'s `sendableNote` keeps). */
function sendable(text: string | null): string | null {
  if (!text) return null;
  const cleaned = toGsm7(text);
  if (cleaned) return cleaned;
  return planSegments(text).encoding === "gsm7" ? text : null;
}

function priceLine(band: string | null, unit: string | null): string | null {
  if (!band || band === "prefer_not_to_say") return null;
  const bandLabel = PRICE_BAND.find((o) => o.id === band)?.label;
  if (!bandLabel) return null;
  const unitLabel = unit ? PRICE_UNIT.find((o) => o.id === unit)?.label : null;
  const text = unitLabel ? `${bandLabel} a ${unitLabel.toLowerCase()}` : bandLabel;
  return toGsm7(text) ?? text;
}

const monthYear = (iso: string | null): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
};

function ageOf(profile: KnownProfile | null, forSelf: boolean, today: string, children?: ToolContext["children"]): number | null {
  if (!profile || forSelf || profile.child_birth_years.length !== 1) return null;
  /* With the birth month (F4, 12 Dec): an 18-month-old is 1, a child born in December is not a year older in January. */
  const one = children?.length === 1 && children[0]!.birth_year ? children[0]! : null;
  if (one) return childAgeYears({ birth_year: one.birth_year!, birth_month: one.birth_month }, today);
  return Number(today.slice(0, 4)) - profile.child_birth_years[0]!;
}

/* ── The tool definitions, as the model sees them ───────────────────────────── */

export const AGENT_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "find_recommendations",
    description:
      "What Pando parents have shared: places, classes, camps and tips, with how many parents, what they said and when it was confirmed. Already narrowed to the area and the ages in the query (or the family's). Write the query as a full request: what, for whom, where.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "e.g. 'free toddler activities in Pasadena for an 18 month old'" } },
      required: ["query"],
    },
  },
  {
    name: "search_public",
    description:
      "Search the web for what is published right now about local options: event times, opening hours, prices, ages. Returns findings with where each came from. Put the date in the query when timing matters.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "e.g. 'toddler storytime Pasadena library Tuesday 9 Dec 2026'" } },
      required: ["query"],
    },
  },
  {
    name: "whats_on",
    description:
      "Dated events, classes and openings Pando has already checked for its weekly digest, on or after a date. Use for 'what's on today / this weekend / this week'.",
    input_schema: {
      type: "object",
      properties: {
        from: { type: "string", description: "yyyy-mm-dd, default today" },
        to: { type: "string", description: "yyyy-mm-dd, default a week after from" },
        age: { type: "integer", description: "the child's age in years, when one child" },
      },
    },
  },
  {
    name: "place_details",
    description: "The address, opening hours, status and website of one named place, from Google.",
    input_schema: {
      type: "object",
      properties: { name: { type: "string", description: "the place's name, with its town when known" } },
      required: ["name"],
    },
  },
  {
    name: "send_reply",
    description: "Send your reply to the parent. Always finish with this.",
    input_schema: {
      type: "object",
      properties: {
        text: { type: "string", description: "the text message, as it should be sent" },
        offered_refs: { type: "array", items: { type: "string" }, description: "refs of the places or findings the text names, in order" },
        open_offer: { type: ["string", "null"], description: "a question your reply left open, in a few words, or null" },
        looking_for: { type: ["string", "null"], description: "what the parent is looking for, in a few words" },
      },
      required: ["text", "offered_refs"],
    },
  },
];

/* ── The executors ──────────────────────────────────────────────────────────── */

const str = (v: unknown, n = 300): string => (typeof v === "string" ? v.trim().slice(0, n) : "");
const isoDate = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);
const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** B1. Parents' records for a query. Never caregivers. */
export async function findRecommendations(query: string, ctx: ToolContext, reg: TurnRegistry): Promise<unknown> {
  reg.calls.push("find_recommendations");
  if (!query) return { error: "query is empty" };
  const place = await placeForQuestion({ question: query, profile: ctx.profile, marketId: ctx.marketId });
  const asked = bandsInQuestion(query);
  const known = ctx.profile && !ctx.forSelf ? bandsForBirthYears(ctx.profile.child_birth_years, new Date()) : [];
  const focus = focusInQuestion(query, await focusOptions(ctx.marketId));
  const found = await retrieveFor({
    marketId: ctx.marketId,
    area: place.area,
    near: place.near,
    bands: asked.length > 0 ? asked : known,
    focus,
    question: query,
    namedAnywhere: place.near === null || place.near.length > 0,
    shares: true,
    caregivers: false,
  });
  if (!found.configured) return { error: "Pando's records could not be read just now" };
  const fit = applyFit(found.shares, await judgeFit(query, found.shares), (s: ShareCandidate) => mentionsName(query, s.name));
  const records = fit.shares.slice(0, 6).map((s) => {
    const ref = reg.add("p", {
      name: s.name,
      source: "parents",
      shareId: s.share_id,
      labels: s.trust.labels,
      area: s.neighborhoods[0] ?? null,
      detail: [subcategoryWord(s.subcategory) ?? s.kind, priceLine(s.price_band, s.price_unit)].filter(Boolean).join(", ") || null,
    });
    return {
      ref,
      name: s.name,
      what: subcategoryWord(s.subcategory) ?? s.kind,
      area: s.neighborhoods[0] ?? null,
      ages: s.age_bands,
      parents_who_used_it: s.firsthand_count,
      labels: s.trust.labels,
      confirmed: monthYear(s.last_confirmed_at),
      price: priceLine(s.price_band, s.price_unit),
      worth_it: s.worth_it ? (WORTH_IT.find((o) => o.id === s.worth_it)?.label ?? null) : null,
      no_longer_sure: s.withdrawn > 0 ? `${s.withdrawn} parent(s) said it may have changed` : null,
      great: sendable(s.note_great),
      caveat: sendable(s.note_caveat),
      who_for: sendable(s.note_who_for),
      tip: sendable(s.note_tip),
    };
  });
  return {
    area: place.label,
    records,
    ...(fit.unmet ? { not_found: `No Pando parent has mentioned ${fit.unmet} yet.` } : {}),
    ...(records.length === 0 ? { note: "No Pando parent has shared anything on this yet." } : {}),
  };
}

/** B2. The open web, through the existing search and its reader. */
export async function searchPublic(query: string, ctx: ToolContext, reg: TurnRegistry): Promise<unknown> {
  reg.calls.push("search_public");
  if (!query) return { error: "query is empty" };
  const place = await placeForQuestion({ question: query, profile: ctx.profile, marketId: ctx.marketId });
  const asked = bandsInQuestion(query);
  const known = ctx.profile && !ctx.forSelf ? bandsForBirthYears(ctx.profile.child_birth_years, new Date()) : [];
  reg.webSearches++;
  const found = await searchPublicInformation({
    question: query,
    market: ctx.marketId,
    area: place.area,
    placeLabel: place.label,
    location: searchLocationFor(place),
    bands: asked.length > 0 ? asked : known,
    focus: focusInQuestion(query, await focusOptions(ctx.marketId)),
    forAdult: ctx.forSelf,
    /* A place parents already backed is said as theirs, not again as the web's (one place, one label). */
    exclude: [...reg.items.values()].filter((i) => i.source === "parents").map((i) => i.name),
  });
  if (!found.configured) return { error: "web search is not available just now" };
  const state = marketConfig(ctx.marketId).stateName;
  const findings = found.findings
    /* Every field read for another state, not only the name (F1's first half). */
    .filter((f) => !inAnotherState(f, state))
    .map((f) => ({ ...f, name: sendable(f.name), detail: keyFactsFirst(sendable(f.detail)), what: sendable(f.what), area: sendable(f.area) }))
    .filter((f): f is typeof f & { name: string } => !!f.name)
    .slice(0, 5)
    .map((f) => {
      const ref = reg.add("w", { name: f.name, source: "web", area: f.area, detail: [f.what, f.detail].filter(Boolean).join(", ") || null });
      return { ref, name: f.name, what: f.what, area: f.area, detail: f.detail, source: "public web page, read just now" };
    });
  return { area: place.label, findings, ...(findings.length === 0 ? { note: "Nothing useful found on the web for this." } : {}) };
}

/** B3. Dated events Pando already checked. */
export async function whatsOn(input: { from?: unknown; to?: unknown; age?: unknown }, ctx: ToolContext, reg: TurnRegistry): Promise<unknown> {
  reg.calls.push("whats_on");
  const from = isoDate(input.from) && isoDate(input.from)! >= ctx.today ? isoDate(input.from)! : ctx.today;
  const to = isoDate(input.to) && isoDate(input.to)! >= from ? isoDate(input.to)! : addDays(from, 7);
  const age = typeof input.age === "number" && Number.isFinite(input.age) ? Math.round(input.age) : ageOf(ctx.profile, ctx.forSelf, ctx.today, ctx.children);
  const events = await upcomingEvents({ marketId: ctx.marketId, from, to, age });
  return {
    from,
    to,
    events: events.map((e) => {
      const ref = reg.add("e", { name: sendable(e.title) ?? e.title, source: "digest", area: e.place, detail: e.when_text, url: e.url });
      return {
        ref,
        title: sendable(e.title),
        when: sendable(e.when_text),
        starts_on: e.starts_on,
        ends_on: e.ends_on,
        place: sendable(e.place),
        ages: e.age_min !== null || e.age_max !== null ? `${e.age_min ?? 0}-${e.age_max ?? "adult"}` : "all ages",
        price: sendable(e.price),
        what: sendable(e.summary),
        about: sendable(e.about),
        source: "checked by Pando from the organizer's page",
      };
    }),
    ...(events.length === 0 ? { note: "Nothing dated in Pando's checked list for those days." } : {}),
  };
}

/** B4. One place's listing. Never a phone number or a rating (`place-listing.ts`). */
export async function placeDetails(name: string, ctx: ToolContext, reg: TurnRegistry): Promise<unknown> {
  reg.calls.push("place_details");
  if (!name) return { error: "name is empty" };
  const home = ctx.profile?.neighborhood ?? undefined;
  const found = await findListings({ query: name, near: home ?? undefined, limit: 1, marketId: ctx.marketId });
  if (!found.ok) return { error: found.reason === "not_configured" ? "place details are not available here" : "the listing could not be read just now" };
  const p = found.places[0];
  if (!p) return { note: "No listing found under that name." };
  if (p.status === "closed for good") return { name: p.name, note: "Google lists it as permanently closed." };
  const ref = reg.add("g", { name: sendable(p.name) ?? p.name, source: "listing", area: p.address, detail: p.address, url: p.website });
  return { ref, name: sendable(p.name), address: sendable(p.address), status: p.status, hours: p.hours, website: p.website, source: "Google listing" };
}

/** Run one tool call; an error is a result the model reads, never a throw. */
export async function runTool(name: string, input: unknown, ctx: ToolContext, reg: TurnRegistry): Promise<{ content: string; isError: boolean }> {
  const args = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  try {
    const result =
      name === "find_recommendations"
        ? await findRecommendations(str(args.query), ctx, reg)
        : name === "search_public"
          ? await searchPublic(str(args.query), ctx, reg)
          : name === "whats_on"
            ? await whatsOn(args, ctx, reg)
            : name === "place_details"
              ? await placeDetails(str(args.name, 160), ctx, reg)
              : { error: `no tool called ${name}` };
    const isError = !!(result && typeof result === "object" && "error" in result);
    return { content: JSON.stringify(result).slice(0, 12_000), isError };
  } catch (err) {
    console.warn("[agent] tool failed", { tool: name, kind: err instanceof Error ? err.constructor?.name : "unknown" });
    return { content: JSON.stringify({ error: "the lookup failed just now" }), isError: true };
  }
}
