/**
 * What an agent's reply may not do, checked in code before it is sent (11 Dec,
 * docs/plans/2026-12-11-pando-agent.md, A3).
 *
 * Only what is beyond argument — a phone number, a link Pando never saw, a promise Pando cannot keep, a
 * reply too long to be a text. Style is the model's and the reviewer's; these are the lines a model
 * that is having a bad turn must not be able to cross, so they are rules, not a prompt.
 *
 * Each check returns an enum flag, never the words (invariant 7): the flags are what the log, the trace
 * and the test report carry.
 *
 * Pure and import-free; the SMS helpers are passed in (`GuardHelpers`) so `test:agent-guard` runs on node.
 */

export type GuardFlag =
  /** Nothing to send. */
  | "empty"
  /** A phone number or an email (invariant 13, and nobody's contact details go out in an answer). */
  | "contact_detail"
  /** A link that no tool returned. */
  | "unknown_url"
  /** Longer than an SMS reply may be. */
  | "too_long"
  /** More than one question — one ask per message, so a "yes" means one thing. */
  | "many_questions"
  /** Headings, bullets or bold: a text message, not a document. */
  | "markdown"
  /** A character GSM-7 cannot carry, after normalising. */
  | "not_gsm"
  /** Says it has asked or texted somebody — only Pando's team sends an Ask, after a yes. */
  | "claims_contact"
  /** Promises a callback, a reminder or a booking — not built yet. */
  | "promises_later"
  /** Offers to ask parents nearby when this turn may not: offered already, an Ask out, or nobody near to ask. */
  | "ask_unavailable"
  /** Says their question is going to parents when no Ask exists for them. */
  | "claims_ask"
  /** Asks again the question the last reply asked (A1, 12 Dec: a "Yes" to an either/or met the same question). */
  | "repeats_question"
  /** Offers to look up, find or check something it could check now (Janet's nine questions, 12 Dec: "Want me to find their hours?"). */
  | "offers_lookup";

export interface GuardHelpers {
  hasContactDetail: (text: string) => boolean;
  /** `planSegments(text)`: its encoding and how many segments it takes. */
  plan: (text: string) => { encoding: "gsm7" | "ucs2"; segments: number };
}

/** At most this many characters in one reply: five GSM segments, the answer budget's ceiling. */
export const AGENT_MAX_CHARS = 700;

/** Only Pando's own pages may be linked without a tool having returned them. */
const OWN_LINK = /^https?:\/\/(www\.)?pando\.is(\/|$)/i;

/** The links in a text, as written. */
export function linksIn(text: string): string[] {
  return [...text.matchAll(/\b(?:https?:\/\/|www\.)[^\s)>\]]+/gi)].map((m) => m[0].replace(/[.,;:!?]+$/, ""));
}

const fold = (url: string) => url.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");

/** Questions in a text: sentences ending in "?" (a "?" inside a quoted name is not a question to the parent). */
export function questionCount(text: string): number {
  return (text.match(/\?(?=\s|$)/g) ?? []).length;
}

/**
 * "Shall I ask a few parents nearby?" — the reply's one question is the offer to ask other parents, and
 * it comes last: as the last sentence, or followed only by a short line that asks nothing ("I'll leave
 * your names out." — Janet's own wording, 10 Dec). The yes that follows then means that offer.
 */
export function endsOnAskOffer(text: string): boolean {
  const sentences = text.trim().split(/(?<=[.!?])\s+/).filter(Boolean);
  const lastQ = sentences.map((s, i) => ({ s, i })).filter(({ s }) => /\?$/.test(s)).pop();
  if (!lastQ || lastQ.i < sentences.length - 2) return false;
  return ASK_PARENTS.test(lastQ.s);
}

const ASK_PARENTS = /\b(ask|check with)\b[^?]*\b(parents|families|moms|dads)\b/i;

/**
 * Whether this reply may offer to ask parents nearby (Janet's call, 11 Dec: *"ask clarifying questions
 * first, and then at the very last minute"* ask parents). Never in the same reply as a new suggestion: the
 * offer is for something about a place already on the table that no lookup could answer ("is it
 * snobby?"), or for a question where nothing was found at all. Names compared case- and space-blind.
 */
export function mayOfferAsk(
  canAskParents: boolean,
  suggested: readonly string[],
  alreadyOffered: readonly string[],
  /** The parent's message: a place they named themselves is what they asked about, not a new suggestion (D2). */
  message = "",
): boolean {
  if (!canAskParents) return false;
  const key = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const before = new Set(alreadyOffered.map(key));
  const said = message.toLowerCase();
  return suggested.every((name) => before.has(key(name)) || distinctWords(name).some((w) => said.includes(w)));
}

/* Words that name a kind of place, not one place: "Jefferson" tells which storytime, "storytime" does not. */
const GENERIC_WORDS = new Set(
  "the and with from toddler toddlers baby babies kids children child family families storytime story time library branch park parks class classes lesson lessons school schools preschool preschools center centre program programs club morning mornings museum music swim swimming pool camp camps stables farm market shop store studio academy city community public free".split(" "),
);

/** The words of a place's name that tell it apart: four letters or more, not a kind of place. */
export function distinctWords(name: string): string[] {
  return (name.toLowerCase().match(/[a-z][a-z'’]+/g) ?? []).filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w));
}

/** A question anywhere in the reply that offers to ask other parents, last or not. */
export function offersToAskParents(text: string): boolean {
  return text
    .trim()
    .split(/(?<=[.!?])\s+/)
    .some((s) => /\?$/.test(s) && ASK_PARENTS.test(s));
}

/** "I've asked…", "I texted…": Pando claiming to have reached somebody. */
const CLAIMS_CONTACT = /\b(I'?ve|I have|I just|I)\s+(asked|texted|messaged|contacted|emailed|called|reached out to)\b/i;
/** "Pando's team will send your question to parents": said as happening, not offered (D2, 11 Dec). */
const SAYS_ASKING = /\b(pando'?s team|pando|we|i)\b[^.!?]*\b(send|pass|forward|ask|put)\b[^.!?]*\b(parents|families|question)\b/i;

/** A sentence that says Pando is putting their question to parents, as a fact rather than an offer. */
export function saysAsking(text: string): boolean {
  return text
    .trim()
    .split(/(?<=[.!?])\s+/)
    .some((s) => !/\?$/.test(s) && SAYS_ASKING.test(s));
}

/** "I'll text you at 9.35", "I'll remind you", "I've booked": promises nothing yet keeps. */
const PROMISES_LATER = /\b(I'?ll|I will|I'm going to)\s+(text you|message you|get back to you|remind you|send you a reminder|book|reserve|sign (you|him|her|them) up)\b|\b(I'?ve|I have)\s+(booked|reserved|signed)\b/i;

/** Markdown a text message should not carry: a heading, a bullet line, bold or a numbered list of three or more. */
function looksLikeMarkdown(text: string): boolean {
  if (/^\s{0,3}#{1,6}\s/m.test(text)) return true;
  if (/\*\*[^*]+\*\*|__[^_]+__/.test(text)) return true;
  if ((text.match(/^\s*[-*•]\s+/gm) ?? []).length >= 2) return true;
  if ((text.match(/^\s*\d+[.)]\s+/gm) ?? []).length >= 3) return true;
  return false;
}

/**
 * Tidy what a model wrote into a text: trim, no more than one blank line, no trailing spaces, and the
 * markdown a model sometimes adds by habit (bold) taken off — the words are never changed.
 */
export function tidyReply(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface GuardResult {
  ok: boolean;
  flags: GuardFlag[];
  segments: number;
}

/** Every check, on the text that would be sent. */
export function checkReply(
  text: string,
  allowedUrls: readonly string[],
  h: GuardHelpers,
  /** Whether this turn may offer to ask parents nearby; unset checks nothing about it. */
  opts: { canAskParents?: boolean; askOut?: boolean; lastReply?: string | null } = {},
): GuardResult {
  const flags: GuardFlag[] = [];
  const trimmed = text.trim();
  const plan = h.plan(trimmed || " ");
  if (!trimmed) flags.push("empty");
  if (trimmed && h.hasContactDetail(trimmed)) flags.push("contact_detail");
  const allowed = new Set(allowedUrls.map(fold));
  if (linksIn(trimmed).some((u) => !OWN_LINK.test(u.startsWith("http") ? u : `https://${u}`) && !allowed.has(fold(u)))) flags.push("unknown_url");
  if (trimmed.length > AGENT_MAX_CHARS) flags.push("too_long");
  if (questionCount(trimmed) > 1 || joinedQuestions(trimmed)) flags.push("many_questions");
  if (opts.lastReply !== undefined && repeatsQuestion(trimmed, opts.lastReply)) flags.push("repeats_question");
  if (offersLookup(trimmed)) flags.push("offers_lookup");
  if (looksLikeMarkdown(trimmed)) flags.push("markdown");
  if (trimmed && plan.encoding !== "gsm7") flags.push("not_gsm");
  if (CLAIMS_CONTACT.test(trimmed)) flags.push("claims_contact");
  if (PROMISES_LATER.test(trimmed)) flags.push("promises_later");
  if (opts.canAskParents === false && offersToAskParents(trimmed)) flags.push("ask_unavailable");
  if (opts.askOut === false && saysAsking(trimmed)) flags.push("claims_ask");
  return { ok: flags.length === 0, flags, segments: plan.segments };
}

/**
 * "Want me to find their hours?", "Shall I check the dates?": an offer to do a lookup the agent could have done
 * (12 Dec). Not an offer to ask parents, which is a different thing and has its own rules.
 */
export function offersLookup(text: string): boolean {
  return text
    .trim()
    .split(/(?<=[.!?])\s+/)
    .some((s) => /\?$/.test(s) && /\b(?:want|shall|should|would you like)\s+(?:me\s+|i\s+)?(?:to\s+)?(?:look\s+(?:up|into)|find|check|search|dig up|confirm)\b/i.test(s) && !ASK_PARENTS.test(s));
}

/**
 * The parent's first name put into a reply where the model wrote `{name}` (12 Dec, the greeting) — the
 * model never sees the name (the seed chat's rule, 12 Oct). No name known, or one a text message cannot
 * carry, and the token goes with the comma or space before it: "Morning {name}!" → "Morning!".
 */
export function fillName(text: string, firstName: string | null | undefined, isGsm: (s: string) => boolean): string {
  const name = (firstName ?? "").trim();
  const usable = name && name.length <= 30 && /^[\p{L}][\p{L}'’ -]*$/u.test(name) && isGsm(name) ? name : null;
  if (usable) return text.split("{name}").join(usable);
  return text.replace(/[ ,]*\{name\}/g, "").replace(/^\s+/, "");
}

/**
 * A reply whose only faults, after its one rewrite, are an offer to look something up or a question its last
 * reply already asked: those sentences taken out, rather than the whole answer dropped for the old path's
 * (12 Dec — a good first-haircut answer was lost for "Want me to find their hours?"). Null when anything
 * else is wrong or nothing would be left.
 */
export function repairReply(text: string, flags: readonly GuardFlag[], lastReply: string | null): string | null {
  if (!flags.length || flags.some((f) => f !== "offers_lookup" && f !== "repeats_question")) return null;
  const repeated = flags.includes("repeats_question") && lastReply ? lastQuestion(text) : null;
  const kept = text
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !(flags.includes("offers_lookup") && /\?$/.test(sentence) && offersLookup(sentence)) && sentence !== repeated);
  const out = kept.join(" ").trim();
  return out.length >= 20 ? out : null;
}

/* ── "Leave it" (stage 4, 12 Dec) ────────────────────────────────────────── */

/**
 * A short message that takes back what they just agreed to: "Actually leave it", "never mind", "no need",
 * "cancel that". The whole message, so "leave it to me to choose" or "no need for a car" is not one.
 */
export function takesItBack(text: string): boolean {
  return /^(?:(?:actually|ok|okay|oh|hmm|sorry|no)[,.!]?\s+)*(?:please\s+)?(?:leave it|never ?mind|no need|don'?t (?:bother|ask|worry)|cancel(?: that| it| the (?:question|request|ask))?|forget it|scratch that|skip it|no thanks?)(?:[,.!]?\s+(?:then|please|for now|thanks?|thank you|after all))*(?:[,.;!]+\s*(?:i'?ll|i will|we'?ll|i can|i'?m going to|i'?ve got it)\b[^?]*)?[.!]*$/i.test(
    text.trim(),
  );
}

/**
 * The parent asks Pando to ask parents in so many words — "Yes please ask", "can you ask other parents?"
 * (14 Dec, the long conversations: offered four replies earlier, it was no longer the open offer, and the
 * agent said it would ask). Not an Ask by itself: the agent turns it into the offer, and their yes starts it.
 * "I'll just ask at drop-off" is not this.
 */
export function wantsAsk(text: string): boolean {
  const t = text.trim().replace(/[’]/g, "'");
  return (
    /^(?:(?:yes|yeah|yep|ok|okay|sure|please|oh)[,.!]?\s+)*(?:please\s+)?(?:do\s+)?ask(?:\s+(?:them|parents|other parents|around|people|please|away))*[.!]*$/i.test(t) ||
    /\b(?:can|could|would|will) you (?:please )?ask (?:some |a few |other |the )?(?:parents|other parents|around|people)\b/i.test(t)
  );
}

/* ── The switch (12 Dec) ─────────────────────────────────────────────────── */

export type AgentSwitch = { all: true } | { all: false; numbers: string[] };

/** A phone as the switch compares it: digits only, with the US country code (`+1 (626) 555-0101` → `16265550101`). */
const phoneKey = (p: string) => {
  const d = p.replace(/\D/g, "");
  return d.length === 10 ? `1${d}` : d;
};

/**
 * `app_settings.pando_agent` read strictly: `true` is everybody, `{"numbers": [...]}` only those numbers,
 * anything else nobody. A number that is not ten or eleven digits is dropped, never matched loosely.
 */
export function readAgentSwitch(value: unknown): AgentSwitch {
  if (value === true) return { all: true };
  if (value && typeof value === "object" && Array.isArray((value as { numbers?: unknown }).numbers)) {
    const numbers = ((value as { numbers: unknown[] }).numbers)
      .filter((n): n is string => typeof n === "string")
      .map(phoneKey)
      .filter((d) => /^1\d{10}$/.test(d));
    return { all: false, numbers: [...new Set(numbers)] };
  }
  return { all: false, numbers: [] };
}

/** Is the agent on for this number. */
export function agentOnFor(sw: AgentSwitch, phone: string): boolean {
  return sw.all || sw.numbers.includes(phoneKey(phone));
}

/* ── Asking the same thing twice (A1, 12 Dec) ────────────────────────────── */

const words = (s: string) => new Set((s.toLowerCase().match(/[a-z']+/g) ?? []).filter((w) => w.length > 2));

/** The question a text ends on, if it ends on one. */
export function lastQuestion(text: string): string | null {
  const q = text.trim().split(/(?<=[.!?])\s+/).filter((s) => /\?$/.test(s)).pop();
  return q ?? null;
}

/**
 * The reply asks again the question the last reply asked ("Is today more of an outdoors or indoors day?"
 * → "Which is it today, outdoors or indoors?"): most of the content words of one are in the other.
 */
export function repeatsQuestion(reply: string, lastReply: string | null): boolean {
  const a = lastQuestion(reply);
  const b = lastReply ? lastQuestion(lastReply) : null;
  if (!a || !b) return false;
  const wa = words(a);
  const wb = words(b);
  if (wa.size === 0 || wb.size === 0) return false;
  const shared = [...wa].filter((w) => wb.has(w)).length;
  return shared / Math.min(wa.size, wb.size) >= 0.6;
}

/**
 * Two questions in one sentence: "Is he happy in a stroller or walking, and do you want something indoors?"
 * (B2, 12 Dec) — one "?" but two things to answer.
 */
export function joinedQuestions(text: string): boolean {
  return text
    .split(/(?<=[.!?])\s+/)
    .some((s) => /\?$/.test(s) && /,?\s+(and|or)\s+(do|does|did|would|will|can|could|should|is|are|shall)\s+(you|he|she|they|it|we|i)\b/i.test(s));
}

/** What each flag tells the model when it is asked to rewrite (the reason, in a sentence). */
export const FLAG_REASON: Readonly<Record<GuardFlag, string>> = {
  empty: "The reply was empty.",
  contact_detail: "The reply contains a phone number or an email address; Pando never sends contact details.",
  unknown_url: "The reply contains a link that no tool returned; leave links out.",
  too_long: `The reply is too long for a text; keep it under ${AGENT_MAX_CHARS} characters, ideally under 320.`,
  many_questions: "The reply asks more than one question (two joined with 'and' or 'or' count as two); keep only the one that matters most, at the end.",
  offers_lookup: "The reply ends by offering to look up, find or check something (hours, dates, prices). Check it now with your tools and say what you found, or say plainly what you could not confirm - do not offer it.",
  repeats_question: "The reply asks again the question your last message asked. Their answer was the answer to it, even a bare 'yes' to an either/or: pick the likelier reading, say what you assumed in a few words, and give the pick - do not ask it again.",
  markdown: "The reply uses headings, bullets or bold; write it as plain sentences, like a text.",
  not_gsm: "The reply uses characters a plain text message cannot carry (emoji or special symbols); use plain characters.",
  claims_contact: "The reply says Pando asked, texted or contacted somebody; it has not, so do not say so.",
  promises_later: "The reply promises a callback, reminder or booking; Pando cannot do that yet, so do not offer it.",
  claims_ask: "The reply says their question is being sent to parents, but no request to parents exists; never say so. Only offer it, as your one question, when you may.",
  ask_unavailable: "The reply offers to ask other parents, which cannot be offered now (it comes with new suggestions, it was already offered in this conversation, it was already asked, or nobody nearby can be asked); leave that offer out.",
};
