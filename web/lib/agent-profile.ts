/**
 * Getting to know a parent in the agent's conversation (14 Dec — the developer: *now the cases where Pando
 * knows nothing about the person or the child and has to ask it all, shown in full*).
 *
 * The lab walk that asked for this: five new numbers, and the old questions ("How old are your kids? Like 3
 * and 7", "Roughly where do you live?") ran beside the agent, which answered the replies to them as small
 * talk — so nothing was kept, the same question came again, and "18 months" was stored as "1". The agent
 * now asks, in its own words, and keeps what it hears through one tool (`save_profile`); this file is the
 * pure half — what counts as said, and what is still missing.
 *
 * The rule the tool rests on: **only what the parent's own message says is kept.** The model names the
 * words (`said`), the code checks they are in the message and that the numbers it read are in those words.
 * A model that would like to guess an age has nothing to store it with.
 */

export type ProfileKind = "children" | "no_children" | "area" | "first_name" | "declined";

export interface ProfileFact {
  kind: ProfileKind;
  /** The parent's own words, copied from their message. */
  said: string;
  children?: Array<{ years: number; months?: number }>;
  /** For `area`: one of the market's area names, when `said` names it another way ("Old Town"). */
  area?: string;
  /** For `declined`: which question they would rather not answer. */
  what?: "ages" | "area" | "name";
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Whether `said` is (loosely) in the message: case, punctuation and spacing aside. */
export function saidIn(said: string, message: string): boolean {
  const s = fold(said);
  return s.length > 0 && fold(message).includes(s);
}

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, "twenty one": 21, "twenty two": 22, "twenty three": 23, "twenty four": 24, thirty: 30, "thirty six": 36,
};

/** Every number written in the words, as digits or as words ("two and a half" → 2, and a half). */
export function numbersIn(text: string): { numbers: Set<number>; half: boolean } {
  const t = fold(text);
  const numbers = new Set<number>();
  for (const m of t.matchAll(/\b\d{1,2}\b/g)) numbers.add(Number(m[0]));
  for (const [word, n] of Object.entries(NUMBER_WORDS)) if (new RegExp(`\\b${word}\\b`).test(t)) numbers.add(n);
  return { numbers, half: /\b(?:and a half|half)\b|½/.test(t) };
}

/**
 * Whether the children the model read are what the words say: every child's age is in them — in months
 * when it was said in months ("18 months", "a baby, 7 months"), in years otherwise, a half year only when
 * "half" is said. An age nobody wrote is not kept.
 */
export function childrenInWords(said: string, children: ReadonlyArray<{ years: number; months?: number }>): boolean {
  if (children.length === 0 || children.length > 8) return false;
  const { numbers, half } = numbersIn(said);
  const inMonths = /\bmonths?\b|\bmos?\b/.test(fold(said));
  return children.every((c) => {
    const years = Math.trunc(c.years);
    const months = Math.trunc(c.months ?? 0);
    if (years < 0 || years > 17 || months < 0 || months > 11) return false;
    if (months === 0) return numbers.has(years);
    if (months === 6 && half && numbers.has(years)) return true;
    return inMonths && (numbers.has(years * 12 + months) || (years === 0 && numbers.has(months)));
  });
}

/** Birth year and month from an age, counted back from today (the market's date, "YYYY-MM-DD"). */
export function bornFrom(age: { years: number; months?: number }, todayIso: string): { year: number; month: number } {
  const y = Number(todayIso.slice(0, 4));
  const m = Number(todayIso.slice(5, 7));
  const total = y * 12 + (m - 1) - (Math.trunc(age.years) * 12 + Math.trunc(age.months ?? 0));
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

/** The keys `raw_answers.skipped` holds for a question they would rather not answer (the web profile's own mark for ages). */
export const SKIP_KEY = { ages: "child_ages", area: "neighborhood", name: "first_name" } as const;

export interface ProfileNow {
  /** "children: 18 months", "area: Pasadena", "first name: known" — what Pando already knows. */
  known: string[];
  /** What is still to ask, in the order it is asked. */
  missing: Array<"ages" | "area" | "name">;
  declined: Array<"ages" | "area" | "name">;
}

/**
 * What Pando knows about them and what is still to ask. Ages are not needed for a request that is the
 * parent's own (25 Nov, `forSelf`), and a question they would rather not answer is never asked again.
 */
export function profileNow(input: {
  childrenLine: string | null;
  childAgesKnown: boolean;
  childrenDeclined: boolean;
  area: string | null;
  firstNameKnown: boolean;
  skipped: readonly string[];
  forSelf: boolean;
  /** Pando already asked their name in this conversation: it is not asked again, answered or not. */
  nameAsked?: boolean;
}): ProfileNow {
  const declined: ProfileNow["declined"] = [];
  /* Only while it is still unknown: "rather not say", then "ok it's Pasadena" a message later (14 Dec). */
  if (!input.childAgesKnown && (input.childrenDeclined || input.skipped.includes(SKIP_KEY.ages))) declined.push("ages");
  if (!input.area && input.skipped.includes(SKIP_KEY.area)) declined.push("area");
  if (!input.firstNameKnown && input.skipped.includes(SKIP_KEY.name)) declined.push("name");
  const known: string[] = [];
  const missing: ProfileNow["missing"] = [];
  if (input.childAgesKnown) known.push(`children: ${input.childrenLine ?? "ages known"}`);
  else if (!declined.includes("ages") && !input.forSelf) missing.push("ages");
  if (input.area) known.push(`area: ${input.area}`);
  else if (!declined.includes("area")) missing.push("area");
  if (input.firstNameKnown) known.push("first name: known");
  else if (!declined.includes("name") && !input.nameAsked) missing.push("name");
  return { known, missing, declined };
}

/**
 * Whether they still owe what the access model asks before an answer (25 Nov: the first question is free,
 * the second needs the ages — or "none", or that it is for themselves — and roughly where they live).
 * While it is owed the agent has no lookups, only the question.
 */
export function profileOwed(now: ProfileNow, freeAnswerGiven: boolean): boolean {
  return freeAnswerGiven && (now.missing.includes("ages") || now.missing.includes("area"));
}

/** Pando's reply asked their first name ("What's your first name?", "What should I call you?"). */
export function asksName(text: string): boolean {
  return /\b(?:your (?:first )?name\b|what should i call you|what can i call you|who (?:am i|i'm) (?:talking|texting) (?:to|with))/i.test(text);
}
