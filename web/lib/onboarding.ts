/**
 * M5.9 + M5.4 — the parent who texts Pando cold, and the one question at a time
 * that turns them into somebody it can match.
 *
 * ## Why a cold inbound is answered before anything is asked
 *
 * 5.9 is explicit: they are "answered immediately with clearly-labeled public
 * information — **never gated** — and the label itself explains why a profile is
 * worth having". The person on the other end typically arrived from a forwarded
 * answer, which means their entire impression of Pando is the next message. A
 * form would be the wrong one.
 *
 * So the order is: answer, then ask **one** thing, and only when the answer would
 * actually be better for knowing it. The full tap-through profile is not
 * requested until they try to use their free Ask — "framed as an unlock rather
 * than a restriction", which is the estimate's own wording and a real difference
 * in how the same sentence reads.
 *
 * ## Why the questions are ordered, and why there are only two
 *
 * A child's age and a neighborhood are what `matching.ts` needs before it can
 * rank anybody: the age band and the area are two of the seven weighted signals,
 * and without either the pool is everybody. Everything else the seed profile
 * collects makes matching *better*; these two make it possible.
 *
 * Age first, because it changes what an answer should even contain — a toddler
 * question and a teenager question are different questions about the same class.
 *
 * ## The profile is built over SMS, not on the web (21 Oct)
 *
 * The client: a person texts Pando, the bot asks their name, the children's
 * ages and so on, and the profile exists without a trip to the website —
 * *"no one will do that"*. So two more questions follow the two that make
 * matching possible: their **first name**, then **how many requests** they are
 * willing to receive (P14 over SMS). The order stays answer-first and one at a
 * time, in her words: *"mind if I ask one more thing so I can give you a better
 * answer?"*. The first question rides on an answer; each reply to one is
 * thanked and the next is asked in the same message, so a parent who keeps
 * answering has a profile four texts later, and one who stops has still given
 * what they gave.
 */

/* No runtime imports: this module is loaded directly by `test:onboarding` and
   `test:intent` under plain Node, which cannot resolve an extensionless
   specifier. The participation level's reader and confirmation live in
   `outreach-policy.ts` and are applied by the server (`inbound.ts`,
   `repo/onboarding.ts`); the weekly number below is pinned to it by the suite. */

export type ClarifyingQuestion = "child_age" | "neighborhood" | "first_name" | "participation";

/** What Pando knows about somebody so far. */
export interface KnownProfile {
  /** Birth years from `children`. Empty means it has never been asked. */
  child_birth_years: number[];
  neighborhood: string | null;
  /**
   * A place they gave on the web profile that no admin has approved yet
   * (`raw_answers.other.neighborhood`, 24 Sep) — "New York, NY". Not
   * matchable (invariant 9), but it *is* an answer: asking a parent where they
   * live after they told us is the question Pando must not repeat.
   */
  pending_place?: string | null;
  /**
   * `people.first_name`; null asks for it. **Absent (undefined) means "not
   * known to the caller" and is never asked** — a caller that did not read the
   * column must not make Pando ask a parent who gave their name on `/join`.
   */
  first_name?: string | null;
  /**
   * Whether they have chosen how many requests to receive (P14 or SETTINGS).
   * False asks; absent never asks, for the same reason as `first_name`.
   */
  allowance_chosen?: boolean;
  /**
   * They said they have no children, or would rather not say (3 Nov, open
   * signup) — `raw_answers.skipped` holds `child_ages`, the web profile's own
   * mark for passing the ages screen empty. The age question is then not asked
   * again, and the questions after it are.
   */
  children_declined?: boolean;
}

/**
 * The one question worth asking next, or null when Pando has enough.
 *
 * **One at a time, always.** Two questions in a text message get one answer, and
 * then Pando has to guess which — so the second is asked after the first is
 * answered, or not at all if the parent stops replying. Somebody who answers one
 * and ignores the next has still made Pando better than it was.
 *
 * `forSelf` (8 Dec): the request just answered was for the adult asking, so their
 * children's ages change nothing about it — the age is not the question to ride
 * under that answer. The next one is.
 */
export function nextQuestion(profile: KnownProfile, opts?: { forSelf?: boolean }): ClarifyingQuestion | null {
  if (!opts?.forSelf && profile.child_birth_years.length === 0 && !profile.children_declined) return "child_age";
  if (!profile.neighborhood && !profile.pending_place) return "neighborhood";
  if (profile.first_name === null) return "first_name";
  if (profile.allowance_chosen === false) return "participation";
  return null;
}

/**
 * Is the fact this question asks for still missing (25 Nov)? A clarifying
 * question is open while it is — the 21 Sep rule ("open only while the fact it
 * asks for is still missing"), which was written as `pending === nextQuestion`:
 * the same thing while questions were only ever asked in that order, and not
 * once an adult's own request asks the area before the children's ages — the
 * reply "Altadena" was then not read at all.
 */
export function stillMissing(profile: KnownProfile, question: ClarifyingQuestion): boolean {
  switch (question) {
    case "child_age":
      return profile.child_birth_years.length === 0 && !profile.children_declined;
    case "neighborhood":
      return !profile.neighborhood && !profile.pending_place;
    case "first_name":
      return profile.first_name === null;
    case "participation":
      return profile.allowance_chosen === false;
  }
}

/** The profile as it stands once `question` has been answered — for asking the next one. */
export function withAnswer(profile: KnownProfile, question: ClarifyingQuestion, text: string): KnownProfile {
  switch (question) {
    case "child_age": {
      if (declinesChildren(text)) return { ...profile, children_declined: true };
      const year = new Date().getFullYear();
      return { ...profile, child_birth_years: parseAges(text).map((a) => year - Math.max(0, a)) };
    }
    case "neighborhood":
      /* The parsed id is the repo's to compute; any non-empty value closes it. */
      return { ...profile, neighborhood: profile.neighborhood ?? "answered" };
    case "first_name":
      return { ...profile, first_name: parseFirstName(text) };
    case "participation":
      return { ...profile, allowance_chosen: true };
  }
}

/**
 * The wording.
 *
 * Kept here rather than in `sms-templates.ts` because these are **not registered
 * copy** — they are conversational, they will be rewritten as the pilot learns
 * what parents actually answer, and a change to one does not need a carrier
 * sample re-registered. `sms-templates.ts` is for the messages where a reword is
 * a compliance event; this is not one of those.
 *
 * Each explains why it is being asked. A bare "how old is your child?" from a
 * phone number reads as a form; the reason is what makes it read as a person.
 *
 * ## And it is written in GSM-7, which cost a punctuation mark
 *
 * The age question carried an em dash, which is the house voice and is **not in
 * GSM-7** — so the message it rides in fell to UCS-2 and the budget from 160
 * characters to 70. Measured with `planSegments`: the acknowledgement plus this
 * question is 194 characters and **three** segments with the dash, and 193
 * characters and **two** with a comma. That is a third of the cost of the most
 * frequently sent message in the onboarding path, for one character nobody will
 * miss. Safe to change precisely because this copy is *not* registered — the
 * paragraph above says so — where `sms-templates.ts` would have needed the
 * carrier sample re-registered instead.
 */
export const CLARIFYING_COPY: Record<ClarifyingQuestion, string> = {
  /* The client's own opening, on the two questions that do change an answer.
     Every child at once since 21 Oct — "3 and 7" is two children. */
  /* 3 Nov, open signup: the way to say "none" is in the question, so a person
     with no children has a clear answer to give. On RCS it is a button instead
     (`CHILD_AGE_CARD`). */
  child_age:
    "Mind if I ask one more thing so I can give you a better answer? How old are your kids? Like 3 and 7, or reply NONE if you don't have kids.",
  neighborhood:
    "Mind if I ask one more thing so I can give you a better answer? Roughly where do you live? I'll look for parents nearby rather than across town.",
  first_name: "Mind if I ask one more thing? What's your first name, so I know who I'm talking to?",
  /* P14 over SMS: the same three levels and the same digits as the SETTINGS
     menu, so one reader (`parseAllowanceChoice`) serves both. */
  /* "3 a week" is `OPEN_WEEKLY_LIMIT`, pinned by `test:onboarding`. Kept to the
     length of the others: riding on a full 765-character answer, the longer
     first draft was a seventh segment. The 48-hour promise is in the
     confirmation that answers it. */
  participation:
    "Last thing: how many questions from nearby parents could Pando send you? Reply 1 for up to 5 a month, 2 for up to 10, or 3 for up to 3 a week.",
};

/**
 * The participation question as an RCS card says it (29 Oct): its three buttons
 * are the levels, so the "Reply 1…" sentence goes — but not what "As relevant"
 * allows, which no button can say. "3 a week" is `OPEN_WEEKLY_LIMIT`, written out
 * as the SMS above writes it. The other questions take typed answers and have no
 * card version.
 */
export const PARTICIPATION_CARD =
  "Last thing: how many questions from nearby parents could Pando send you? As relevant means up to 3 a week.";

/**
 * The age question as an RCS card says it (3 Nov): the "No kids" button stands
 * for "reply NONE", so that sentence goes and the ages stay typed.
 */
export const CHILD_AGE_CARD =
  "Mind if I ask one more thing so I can give you a better answer? How old are your kids? Like 3 and 7.";

/** A message that asks the age question, in the card's words — or null, and no button. */
export function childAgeCard(text: string): string | null {
  return text.includes(CLARIFYING_COPY.child_age) ? text.replace(CLARIFYING_COPY.child_age, CHILD_AGE_CARD) : null;
}

/**
 * A message that asks the participation question, with the card's wording in
 * place of the SMS's — or null when the message does not ask it, so the caller
 * sends no buttons. The three places that ask it (under an answer, after a
 * clarifying answer, under a held reply) all carry `CLARIFYING_COPY.participation`
 * verbatim, which is what this finds.
 */
export function participationCard(text: string): string | null {
  return text.includes(CLARIFYING_COPY.participation)
    ? text.replace(CLARIFYING_COPY.participation, PARTICIPATION_CARD)
    : null;
}

/**
 * What Pando says when a clarifying answer lands, and the next question with it.
 *
 * The reply to an answer is a thank-you and, while the profile still misses
 * something, the next question — one outbound for one inbound, and still one
 * question at a time: the outbound's template names the question it carries,
 * so the next reply is read against it exactly as before. The last answer gets
 * `CLARIFY_THANKS`, which asks nothing — or, for the participation level,
 * `confirmed`: the SETTINGS menu's own confirmation, which the caller computes,
 * followed by a closing (22 Oct). The confirmation alone ended the SMS
 * onboarding on *"Done: up to 5 a month…"*, which is the last thing the parent
 * hears and told them neither how to change it nor that they can now just ask.
 */
export function clarifyReply(input: {
  question: ClarifyingQuestion;
  text: string;
  next: ClarifyingQuestion | null;
  confirmed?: string;
}): string {
  if (input.question === "participation") {
    return input.confirmed ? `${input.confirmed} ${SETTINGS_CLOSING}` : CLARIFY_THANKS;
  }
  const name = input.question === "first_name" ? parseFirstName(input.text) : null;
  if (!input.next) return name ? `Nice to meet you, ${name}! ${ANYTIME}` : CLARIFY_THANKS;
  const thanks = name ? `Nice to meet you, ${name}!` : "Got it, thanks!";
  return `${thanks} ${CLARIFYING_COPY[input.next]}`;
}

const ANYTIME = "Text me any question, anytime.";

/** After the last onboarding answer: how to change it, and that they can ask now. */
const SETTINGS_CLOSING = `Text SETTINGS to change it. ${ANYTIME}`;

/**
 * What Pando says when that answer lands.
 *
 * ⚠⚠ **Answering it used to be met with silence**, and the developer hit it on
 * the live relay: the question went out with a real answer, they replied *"4"*,
 * and the pipeline stored the age and `return`ed. From the phone it is
 * indistinguishable from a dead number — which is the one thing 5.9 exists to
 * prevent, and it lands on the parent who did exactly what was asked. The
 * 14 Sep decision named this and left it, because an acknowledgement is new
 * user-facing copy; it has now been reported, so it exists.
 *
 * ⚠ **It asks nothing**, for `SMALL_TALK`'s reason: 5.4 owns what gets asked
 * and when, and a question here would make the *next* message ambiguous all
 * over again — which is the fault above, one turn later.
 *
 * ⚠ **It promises nothing about this answer either.** The age sharpens what
 * `retrieveFor` filters on *next* time; re-running the question they just
 * asked with the new age would be a second answer nobody asked for and a
 * second bill, and it is the client's call rather than a side effect of a
 * thank-you. So the sentence says what is true: it is kept, and it is for what
 * comes next.
 *
 * One GSM-7 segment, pinned by `test:onboarding` — this is the reply to the
 * most-answered question in the onboarding path, so a curly apostrophe here
 * would double the cost of every one of them.
 */
export const CLARIFY_THANKS =
  /* "find parents closer to you" until 22 Oct, which was true of an area and
     not of an age — and an age is the answer this most often thanks. */
  "Got it, thanks. I'll use that to give you better answers next time you ask.";

/**
 * Is this message a reply to what Pando asked, or a fresh question?
 *
 * ⚠ **The parsers cannot answer this on their own, and assuming they could cost
 * a parent their question** (14 Sep). `parseAge` matches a one or two digit
 * number **anywhere** in the text — deliberately, because "he's 3" and "about 4
 * I think" are ordinary answers — so after *"how old is your child?"* the
 * message *"any camps for a 6 year old in Altadena?"* parsed as the age 6,
 * stored it, set `clarified`, and the pipeline returned **without answering the
 * question they had just asked**. Their age was recorded and they got silence.
 *
 * The discriminator is the shape of the message rather than its content, and it
 * has to be, because the content is legitimately ambiguous: a clarifying answer
 * is short and is not a question. A question mark is the clearest signal a
 * parent gives, and the length floor catches the ones who leave it out. Twelve
 * words, because "we moved to south pas last year from the valley" is still an
 * answer and anything longer is a sentence with its own agenda.
 *
 * ⚠ Deliberately **not** a check for question words: "how old" appears in a
 * parent's own answer often enough ("how old — she's 4") that a word list would
 * refuse real answers, and refusing one costs the profile a field it will never
 * be asked for again (one refusal is a parent who did not want to answer).
 */
export function isClarifyingAnswer(text: string): boolean {
  const body = text.trim();
  if (body.length === 0) return false;
  if (body.includes("?")) return false;
  return body.split(/\s+/).length <= 12;
}

/**
 * Read an age out of a reply.
 *
 * Deliberately narrow. A parent answering "3" means three years old; a parent
 * answering "18 months" means one. Anything that is not clearly an age comes back
 * null, and null means Pando asks nothing further and does not guess — a wrong
 * age is worse than no age, because it silently ranks the wrong parents for
 * every question they ever ask.
 */
export function parseAge(text: string): number | null {
  const body = text.trim().toLowerCase();

  /* Months, because "18 months" is how a parent of a toddler answers. Under
     twelve months is a baby, which is age 0 — not a rounding error. */
  const months = body.match(/\b(\d{1,2})\s*(?:months?|mos?|mo)\b/);
  if (months) {
    const n = Number(months[1]);
    if (n >= 0 && n <= 36) return Math.floor(n / 12);
  }

  /* Expecting is a real answer and the questionnaire already has a value for it. */
  if (/\b(expecting|pregnant|due in|on the way|not born yet)\b/.test(body)) return -1;

  /**
   * A bare number, or one with "years".
   *
   * The boundary is at the **start only**, with a negative lookahead for another
   * digit — not a trailing `\b`. Both halves were caught by the tests: "11yo" has
   * no word boundary between the digits and the letters, so a trailing `\b`
   * rejects a perfectly ordinary answer; and "2021" must not yield 20, which the
   * lookahead prevents by refusing a number that continues.
   *
   * With the 0–25 range that also keeps a phone number out: "6265550143" offers
   * only "62", which is out of range, and there is no later word boundary for it
   * to try again from.
   */
  const years = body.match(/\b(\d{1,2})(?!\d)(?:\s*(?:years?|yrs?|yo|y\/o))?/);
  if (years) {
    const n = Number(years[1]);
    if (n >= 0 && n <= 25) return n;
  }

  return null;
}

/**
 * Every child's age in one reply (21 Oct) — "3 and 7", "4, 9 and 18 months",
 * "a 6 year old and one on the way".
 *
 * The same narrow reading as `parseAge`, applied to each number in order: what
 * is not an age blanked first (a count of children, a grade, a date, a time, a
 * bound — 26 Oct), then months, weeks and days, removed from the text (so "18
 * months" is one child aged 1, not two), then whole numbers 0–25 that do not
 * continue into more digits (a year or a phone number offers nothing), then
 * "expecting" as -1. Two equal ages are two children — twins are a supported
 * answer (10 Sep), and "twins, both 2" says two of them once. Nothing readable
 * is `[]`, which stores nothing.
 */
/**
 * "No kids", "none", "not a parent", "rather not" — a reply to the age question
 * that answers it with no child (3 Nov, open signup). Checked before
 * `parseAges`, and only on a reply that carries no age at all, so "no, just one,
 * she's 4" is still a child.
 */
export function declinesChildren(text: string): boolean {
  const body = text.trim().toLowerCase().replace(/[’]/g, "'").replace(/[.!]+$/, "");
  if (parseAges(body).length > 0) return false;
  return (
    /^(no|nope|nah|none|zero|n\/a|skip|pass|rather not|prefer not|i'd rather not|not yet)\b/.test(body) ||
    /\b(no|don'?t have|do not have|haven'?t got|without)\s+(any\s+)?(kids|children|child)\b/.test(body) ||
    /\bnot (a )?(parent|mom|mum|dad)\b/.test(body) ||
    /\b(i'?m a |i am a )?(grandparent|grandma|grandmother|grandpa|grandfather)\b/.test(body)
  );
}

export function parseAges(text: string): number[] {
  let body = text.trim().toLowerCase().replace(/[’]/g, "'");
  const ages: Array<{ at: number; age: number; atLeast: number }> = [];
  const blank = (re: RegExp) => {
    body = body.replace(re, (s) => " ".repeat(s.length));
  };
  /* Read every match as an age (or nothing), then blank it so the bare-number
     pass below cannot read its digits a second time. */
  const take = (re: RegExp, toAge: (m: RegExpMatchArray) => number | null) => {
    for (const m of body.matchAll(re)) {
      const age = toAge(m);
      const at = m.index ?? 0;
      if (age !== null) ages.push({ at, age, atLeast: multipleBirth(body, at, at + m[0].length) });
    }
    blank(re);
  };

  /**
   * ⚠⚠ **Numbers that are not ages are blanked first** (26 Oct). Every one of
   * these invented a child: *"I have 2 kids, 3 and 7"* stored a two-year-old,
   * *"in 3rd grade"* a three-year-old, *"2.5 and 5"* three children, *"born
   * 3/15/2020"* a fifteen-year-old, *"6 weeks"* a six-year-old. A count of
   * children is not an age, and a reply that is only a count ("2 kids") reads
   * as nothing, which stores nothing.
   */
  blank(new RegExp(String.raw`\b\d{1,2}\s+(?:(?:${COUNT_ADJECTIVES})\s+)?(?:${COUNT_NOUNS})\b`, "g"));
  /* "2 under 5": the count, then the bound — both go. */
  blank(/\b\d{1,2}(?=\s+(?:under|over|below|above)\b)/g);
  blank(/\b(?:under|over|below|above|younger than|older than)\s+(?:the\s+age\s+of\s+|age\s+)?\d{1,2}(?!\d)/g);
  blank(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?!\d)/g); // a date, or "1/2"
  blank(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{1,2}:\d{2}\b/g); // a time
  blank(/\b\d{1,2}(?:st|nd|rd|th)\b|\bgrade\s+\d{1,2}(?!\d)/g); // a grade

  /* Months, weeks and days are a baby's age in the unit a parent uses: under
     twelve months is age 0, as `parseAge` has always read it. */
  take(/\b(\d{1,2})\s*(?:months?|mos?|mo)\b/g, (m) => {
    const n = Number(m[1]);
    return n <= 36 ? Math.floor(n / 12) : null;
  });
  take(/\b(\d{1,3})\s*(?:weeks?|wks?)\b/g, (m) => {
    const n = Number(m[1]);
    return n <= 156 ? Math.floor(n / 52) : null;
  });
  take(/\b(\d{1,3})\s*days?\b/g, (m) => (Number(m[1]) <= 365 ? 0 : null));
  /* "2.5" is one child of two, not a two and a five. */
  take(/\b(\d{1,2})\.\d(?!\d)(?:\s*(?:years?|yrs?|yo|y\/o))?/g, (m) => {
    const n = Number(m[1]);
    return n <= 25 ? n : null;
  });

  take(/\b(\d{1,2})(?!\d)(?:\s*(?:years?|yrs?|yo|y\/o))?/g, (m) => {
    const n = Number(m[1]);
    return n <= 25 ? n : null;
  });

  const expecting = body.match(/\b(expecting|pregnant|due in|on the way|not born yet)\b/);
  if (expecting) {
    const at = expecting.index ?? 0;
    ages.push({ at, age: -1, atLeast: multipleBirth(body, at, at + expecting[0].length) });
  }

  /* Twins said once ("twins, both 2", "4 year old twins") are two children;
     twins already spelled out ("twins, 4 and 4") are not doubled again. */
  const sorted = ages.sort((a, b) => a.at - b.at);
  const out: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    out.push(sorted[i].age);
    let run = 1;
    while (i + run < sorted.length && sorted[i + run].age === sorted[i].age) run++;
    for (let extra = run; extra < sorted[i].atLeast; extra++) out.push(sorted[i].age);
  }
  return out.slice(0, 8);
}

/**
 * The ages of the parent's **own** children a question states (25 Nov) — "for
 * my 8 year old", "my son is 6", "my kids are 3 and 7", "my daughter (4)" — so
 * a fact said in passing is kept on the profile as an answer to the age
 * question would be (the client: key information is extracted from the
 * conversation and stored, so the profile is partly pre-filled). Read only
 * where "my" owns the age: "a 5 year old", "my friend's 4 year old", "my
 * niece is 9" and "my 3rd grader" give nothing, because a wrong child on the
 * profile narrows every later answer. The numbers themselves are read by
 * `parseAges`, which already blanks counts, grades, dates and times.
 */
const AGE_UNIT = String.raw`(?:[\s-]*(?:years?|yrs?|yo|y\/o|months?|mos?)\b(?:[\s-]*olds?)?)`;
const AGE_LIST = String.raw`\d{1,2}(?:\.\d)?(?:\s*(?:,|and|&)\s*\d{1,2}(?:\.\d)?)*`;
const OWN_CHILD = "sons?|daughters?|kids?|child|children|boys?|girls?|toddlers?|baby|twins|little ones?|oldest|youngest|eldest|older one|younger one";
const OWN_AGE_SHAPES: readonly RegExp[] = [
  /* "my 8 year old", "my 3 and 7 year olds", "my 18 month old" — the unit is required. */
  new RegExp(String.raw`\bmy\s+(${AGE_LIST}${AGE_UNIT})`, "gi"),
  /* "my son is 6", "my kids are 3 and 7", "my daughter (4)", "my son, 5", "my girl who's 9". */
  new RegExp(
    String.raw`\bmy\s+(?:${OWN_CHILD})\s*(?:,\s*|\(\s*|\s(?:is|are|was|turns|turned|just turned|who is|who's|who are|aged?)\s+)(${AGE_LIST}${AGE_UNIT}?)(?!\s*(?:st|nd|rd|th)\b)`,
    "gi",
  ),
];
export function ownChildAges(text: string): number[] {
  const body = text.replace(/[’]/g, "'");
  const spans: Array<{ at: number; span: string }> = [];
  for (const re of OWN_AGE_SHAPES) {
    for (const m of body.matchAll(re)) spans.push({ at: m.index ?? 0, span: m[1] });
  }
  const out: number[] = [];
  for (const { span } of spans.sort((a, b) => a.at - b.at)) {
    for (const age of parseAges(span)) if (age >= 0 && age <= 17) out.push(age);
  }
  return out.slice(0, 8);
}

/** "2 kids", "3 little ones", "2 boys": a number before these is a count. */
const COUNT_NOUNS =
  "kids?|kiddos?|children|child|boys?|girls?|sons?|daughters?|babies|baby|toddlers?|teens?|teenagers?|little ones|ones|grandkids?|grandchildren|grandsons?|granddaughters?|step-?kids?|munchkins?|of them";
const COUNT_ADJECTIVES =
  "little|young|small|wonderful|beautiful|amazing|crazy|wild|grown|older|younger|teenage";

/**
 * How many children one stated age stands for: 2 for "twins" or "both" right
 * before it ("twins, both 2", "twin girls aged 3") or "twins" right after it
 * ("4 year old twins"), 3 for triplets, otherwise 1. Only adjacent words count —
 * "twins and a 5 year old" gives the twins no age, so the 5 stays one child.
 */
function multipleBirth(body: string, start: number, end: number): number {
  const before = body.slice(Math.max(0, start - 40), start);
  const after = body.slice(end, end + 40);
  const named = (w: string) => (w.startsWith("trip") ? 3 : 2);
  const pre =
    /\b(twins|triplets|twin (?:boys|girls|sons|daughters|babies))\b[\s,:;()-]*(?:(?:both|all|are|aged?|who are|just turned|turning)\s+)*$/.exec(
      before,
    );
  if (pre) return named(pre[1]);
  const post = /^[\s-]*(?:old\s+)?(?:(?:identical|fraternal|baby)\s+)?(twins|triplets)\b/.exec(after);
  if (post) return named(post[1]);
  if (/\bboth\s+(?:(?:are|aged?)\s+)?$/.test(before)) return 2;
  return 1;
}

/**
 * A first name out of a reply (21 Oct) — "Anna", "I'm Anna", "sure, it's anna".
 *
 * Narrow like the other readers: one name-shaped word after the usual openers,
 * letters with an inner hyphen or apostrophe, at most 30 characters, and the
 * reply no longer than four words once the opener is gone — anything longer is
 * a sentence, not a name. A refusal ("rather not", "skip") or a bare "sure"
 * comes back null, which stores nothing and is not asked again. So does what is
 * plainly not a name (26 Oct): a place the market knows ("Pasadena"), where they
 * are ("I am in Pasadena"), what they want ("dance"), whose parent they are
 * ("I'm Maya's mom"), a single letter. Lowercase input is capitalised; anything
 * else is kept as typed. Of two words only the first is kept ("Mary Ann" is
 * *Mary*). Never logged (invariant 7).
 */
export function parseFirstName(text: string): string | null {
  let body = text.trim().replace(/[’]/g, "'").replace(/[.!?]+$/, "").trim();
  if (/^(no|nope|nah|pass|skip|rather not|prefer not|why|n\/a|none|stop|later)\b/i.test(body)) {
    return null;
  }
  body = body
    .replace(/^(sure|yes|yeah|yep|ok|okay|of course|no problem)\b[,!.\s-]*/i, "")
    .replace(/^(hi|hey|hello)\b[,!.\s-]*/i, "")
    .replace(/^(i'm|im|i am|it's|its|this is|my name is|my name's|name is|name's|call me)\s+/i, "")
    .trim();
  /* A place is not a name (26 Oct): "Pasadena" was saved as *Pasadena* and
     "South Pasadena" as *South*, then greeted by it. */
  if (isKnownPlace(body)) return null;
  const words = body.split(/\s+/).filter(Boolean);
  /* A first name, or a first and last: two words at most once the opener is
     gone (review, 21 Oct — "ballet for my 5yo" became *Ballet*). */
  if (words.length === 0 || words.length > 2) return null;
  const first = words[0].replace(/[,.;:]+$/, "");
  /* Two letters at least: a lone "y" or "k" is an answer, not a name. */
  if (!/^\p{L}[\p{L}'-]{0,28}\p{L}$/u.test(first)) return null;
  /* "I'm Maya's mom" is the child's name, not theirs. */
  if (/'s$/i.test(first)) return null;
  if (
    words.length === 2 &&
    /^(mom|mum|mommy|mama|dad|daddy|papa|mother|father|parent|grandma|grandpa|granny|nanny|husband|wife)$/i.test(
      words[1].replace(/[,.;:?!]+$/, ""),
    )
  ) {
    return null;
  }
  /* What a question is about is not a name: "dance" became *Dance* (26 Oct).
     "art" is deliberately not here — Art is a first name. */
  if (
    /^(dance|dancing|ballet|hip-hop|swim|swimming|soccer|football|baseball|basketball|softball|volleyball|tennis|golf|hockey|lacrosse|gymnastics|karate|judo|taekwondo|martial|sports?|music|piano|guitar|violin|drums|singing|choir|theater|theatre|drama|chess|coding|robotics|science|math|tutoring|tutors?|reading|camps?|preschools?|daycare|childcare|nanny|nannies|babysitters?|sitters?|playgroups?|playdates?|parks?|playgrounds?|library|museums?|zoo|lessons?|classes|activities|yoga|climbing|skating|surfing|riding|cooking|crafts|painting|pottery|spanish|mandarin|french|doctors?|dentists?|pediatricians?)$/i.test(
      first,
    )
  ) {
    return null;
  }
  /* A follow-up to the answer is not a name (review, 4 Nov): "cheaper ones",
     "first one", "weekend ones", "something cheaper", "older kids", "top 3"
     were saved as *Cheaper*, *First*, *Weekend*, *Something*, *Older*, *Top*. */
  if (
    /^(cheaper|cheapest|older|younger|closer|closest|nearer|bigger|smaller|better|best|first|second|third|last|next|other|another|any|anything|something|more|less|weekend|weekends|weekday|weekdays|morning|mornings|afternoon|evening|top|those|these|that|this|them|one|ones|free|indoor|outdoor|similar)$/i.test(
      first,
    ) ||
    (words.length === 2 && /^(ones?|kids?|options?|times?|days?)$/i.test(words[1].replace(/[,.;:?!]+$/, "")))
  ) {
    return null;
  }
  /* Two words where the second is what a question is about ("swim lessons",
     "camps near") are a question, not a first and last name. */
  if (
    words.length === 2 &&
    /^(lessons?|classes|class|camps?|near|for|in|please|stuff|ideas?|options?|places?|spots?|programs?|activities|tutors?|doctors?|dentists?|sitters?|nannies|daycare|preschools?|schools?)$/i.test(
      words[1].replace(/[,.;:?!]+$/, ""),
    )
  ) {
    return null;
  }
  /* An acknowledgement or a reaction is not a name: "cool" became *Cool*. */
  if (
    /^(cool|awesome|great|nice|good|fine|perfect|sounds|got|lol|haha|hmm|wow|yay|thx|ty|k|kk|alright|right|any|more|other|others|else|also|and|but|so|well|maybe|idk|dunno|nothing|nevermind|nvm|done|deal)$/i.test(
      first,
    )
  ) {
    return null;
  }
  /* Words that open a sentence rather than name a person — "what's this for",
     "why do you ask" — so a reply that is really a question stores nothing. */
  if (
    /^(thanks|thank|sure|yes|yup|yea|ya|ok|okay|hi|hey|hello|there|here|me|my|the|a|an|what|what's|whats|who|who's|why|how|when|where|which|can|could|do|does|is|are|will|would|please|just|not|i|we|our|it|that|this)$/i.test(
      first,
    )
  ) {
    return null;
  }
  /* "I am in Pasadena", "I'm from Altadena", "I'm new here": after the opener
     the next word says where or how they are, never who (26 Oct — *In*). */
  if (
    /^(in|from|at|near|on|by|around|out|over|living|located|based|new|back|busy|ready|curious|interested|confused|lost|sorry|tired|looking|trying|wondering|moving|married|single)$/i.test(
      first,
    )
  ) {
    return null;
  }
  return first === first.toLowerCase() ? first[0].toUpperCase() + first.slice(1) : first;
}

/**
 * The places Pando's market knows by name, folded — `PLACES` in
 * `lib/home-places.ts` and the neighbourhood labels in `lib/market-options.ts`,
 * copied because this module may not import (see the header). `test:onboarding`
 * pins every one of those names to `parseFirstName` returning null, so a place
 * added there and not here fails the suite rather than becoming a parent's name.
 *
 * ⚠ **Vincent is left out on purpose**: it is an unincorporated community of a
 * few hundred homes and a common first name, and a parent named Vincent
 * answering the name question is far likelier than one naming the place.
 * Places an admin promotes at runtime ("Austin, TX") are deliberately not
 * read either, for the same reason at scale — Austin, Madison, Florence and
 * Charlotte are people before they are places.
 */
const KNOWN_PLACE_NAMES = new Set([
  "alhambra", "arcadia", "azusa", "baldwin park", "bradbury", "claremont", "covina", "diamond bar",
  "duarte", "el monte", "glendora", "city of industry", "industry", "irwindale",
  "la canada flintridge", "la canada", "la puente", "la verne", "monrovia", "montebello",
  "monterey park", "pasadena", "pomona", "rosemead", "san dimas", "san gabriel", "san marino",
  "sierra madre", "south el monte", "south pasadena", "south pas", "temple city", "walnut",
  "west covina", "altadena", "avocado heights", "bassett", "charter oak", "citrus",
  "east pasadena", "east san gabriel", "hacienda heights", "mayflower village", "north el monte",
  "rowland heights", "south monrovia island", "south san jose hills", "valinda",
  "west puente valley", "eagle rock", "glendale", "highland park", "la crescenta", "montrose",
  "bungalow heaven", "madison heights", "san rafael", "linda vista", "hastings ranch",
  "playhouse district", "old pasadena", "northwest pasadena", "los angeles", "la", "sgv",
  "san gabriel valley", "socal",
]);

function isKnownPlace(text: string): boolean {
  const folded = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^the /, "")
    .replace(/ (ca|california|area)$/, "");
  return KNOWN_PLACE_NAMES.has(folded);
}

/**
 * Read a neighborhood out of a reply.
 *
 * Matched against the market's own option ids, because that is the only
 * vocabulary the graph can use — the lesson from `area_slug`: comparing against a
 * display name bridges single-word areas and nothing else. The caller supplies
 * the list, so this stays free of a database and of any runtime import.
 *
 * Loose on the input, exact on the output: "we're in south pas" should find
 * `south-pasadena`, and anything it cannot place comes back null rather than
 * being stored as words no taxonomy contains (the 27 Aug rule).
 */
export function parseNeighborhood(
  text: string,
  options: Array<{ id: string; label: string }>,
): string | null {
  const body = text.trim().toLowerCase();
  if (body.length === 0) return null;

  /* Exact label or id first — the common case, and unambiguous. */
  for (const option of options) {
    if (body === option.label.toLowerCase() || body === option.id) return option.id;
  }

  /**
   * Then containment, longest label first.
   *
   * Longest first matters: "Pasadena" is a substring of "South Pasadena", so
   * checking the shorter one first would file every South Pasadena parent in
   * Pasadena — a wrong area that looks entirely reasonable in the data.
   */
  const byLength = [...options].sort((a, b) => b.label.length - a.label.length);
  for (const option of byLength) {
    if (body.includes(option.label.toLowerCase())) return option.id;
  }

  /**
   * Finally the slug's own words, for "south pas" and "la canada".
   *
   * **The first two parts, as three-letter prefixes** — not every part, and not
   * the whole word. Both of the obvious rules were wrong and the tests said so:
   *
   *  - *every* part fails "la canada", because a parent writing that has dropped
   *    "flintridge" and is still unambiguous;
   *  - a *four*-letter prefix fails "south pas", which is how somebody actually
   *    types it.
   *
   * Two parts is enough to stay unambiguous where it matters: "pasadena" alone
   * offers no "sou", so it cannot be swallowed by "south-pasadena" — which is
   * the collision that would otherwise file every South Pasadena parent in the
   * wrong area, invisibly.
   */
  for (const option of byLength) {
    const parts = option.id.split("-");
    if (parts.length < 2) continue;
    const needed = parts.slice(0, 2).map((p) => p.slice(0, 3));
    /* Matched at the start of a *word*, never anywhere inside one, and a
       two-letter part ("la" in la-canada) only as a whole word. `includes`
       made "I can't say, later" a La Cañada Flintridge parent, and a wrong
       area is filed permanently and looks fine afterwards. */
    const words = body
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    const at = (p: string) =>
      words.some((w) => (p.length < 3 ? w === p : w.startsWith(p)));
    if (needed.every(at) || words.some((w) => w.startsWith(needed.join("")))) {
      return option.id;
    }
  }

  return null;
}

/**
 * The template name recorded on the outbound message.
 *
 * This is how Pando remembers what it asked without a second table: the last
 * outbound `clarify_*` template in `message_log` **is** the pending question, and
 * the inbound reply that names it is the answer. One fact, in the place that
 * already records outbound messages.
 */
export function clarifyTemplate(question: ClarifyingQuestion): string {
  return `clarify_${question}`;
}

export function questionFromTemplate(template: string | null): ClarifyingQuestion | null {
  if (template === "clarify_child_age") return "child_age";
  if (template === "clarify_neighborhood") return "neighborhood";
  if (template === "clarify_first_name") return "first_name";
  if (template === "clarify_participation") return "participation";
  return null;
}

/**
 * Ask the age **first**, before an answer that depends on it (18 Nov).
 *
 * Janet, testing live on a call, from a number Pando had no profile for: *"Hi is
 * there a good activity for Jasper today"* — Jasper is 18 months — came back
 * with kids' taekwondo for ages 4 to 11, "otherwise it's totally irrelevant".
 * Pando knew no age and answered anyway; the age question that exists
 * (`CLARIFYING_COPY.child_age`) rides only under an answer with no offer below
 * it, and an answer to a stranger always ends on the Network Ask offer, so it
 * was never asked. The developer chose to ask first ("варіант A"): one more
 * text, then an answer that fits.
 *
 * Only where the age changes the answer: the topics below, or no topic read.
 * Not a doctor, special-needs resources, logistics or settling in, where one
 * list fits every age; not a caregiver (held for a person either way).
 */
export const AGE_FIRST_TOPICS: readonly string[] = ["activities", "camps", "sports", "arts_music", "preschools_schools", "outings"];

export function asksAgeFirst(input: {
  profile: Pick<KnownProfile, "child_birth_years" | "children_declined">;
  /** The age bands the question itself names. */
  bandsInQuestion: number;
  /** The market topic the question reads as, or null. */
  focus: string | null;
}): boolean {
  if (input.profile.child_birth_years.length > 0 || input.profile.children_declined) return false;
  if (input.bandsInQuestion > 0) return false;
  return input.focus === null || AGE_FIRST_TOPICS.includes(input.focus);
}

/**
 * What to ask before answering, if anything (25 Nov) — the client's access
 * model for the pilot: *the profile is created only through text, with no
 * return trip to the site; the first question is free with no profile while
 * Pando gathers context conversationally; the second requires a profile.*
 *
 * - **The first question** is answered, as since 18 Nov: the age is asked
 *   first only where the answer turns on it (`asksAgeFirst`), and the profile
 *   questions ride under the answer.
 * - **From the second**, the profile is asked first: the children's ages (or
 *   "none") unless the question states one, then roughly where they live. One
 *   question per message; the held question is answered once both are known
 *   (the clarifying step), and a question a parent did not answer is not asked
 *   again for a week (the caller's `pendingClarificationAt`), so nobody is ever
 *   held back for long. The first name and the participation level stay
 *   riders: they change no answer.
 */
export function profileFirst(input: {
  profile: Pick<KnownProfile, "child_birth_years" | "children_declined" | "neighborhood" | "pending_place">;
  /** They have asked Pando something before (an `answers` row). */
  askedBefore: boolean;
  bandsInQuestion: number;
  focus: string | null;
  /**
   * The request is for the adult asking (25 Nov, `for_whom`): their children's
   * ages change nothing about it, so they are not asked for it — the area still is.
   */
  forSelf?: boolean;
}): ClarifyingQuestion | null {
  const { profile } = input;
  /* An adult's own request: the area, whatever is known of children — the clarifying step reads a reply while
     its fact is missing (`stillMissing`), not only while it is `nextQuestion`'s. */
  if (input.forSelf) return input.askedBefore && !profile.neighborhood && !profile.pending_place ? "neighborhood" : null;
  if (asksAgeFirst(input)) return "child_age";
  if (!input.askedBefore) return null;
  /* The ages even when the question names an age (the lab walk, 25 Nov): "swim
     for a 5 year old" was answered by asking the area first, and the reply
     "Altadena" was not read as the answer — a clarifying question is open only
     while it is `nextQuestion`, and that is the ages until they are known. An
     age the parent states for their own child is kept before this is asked. */
  if (profile.child_birth_years.length === 0 && !profile.children_declined) return "child_age";
  if (!profile.neighborhood && !profile.pending_place) return "neighborhood";
  return null;
}

/**
 * The question, with the child's name when the message gave one. GSM-7, no dash.
 * Every child at once offers "NONE" (25 Nov), as the ordinary age question has
 * since 3 Nov: a person with no children was asked an age with no way to say so.
 */
export function ageFirstQuestion(name: string | null): string {
  const who = name ? name.charAt(0).toUpperCase() + name.slice(1) : null;
  return who
    ? `Happy to help! How old is ${who}? Then I can pick things that fit.`
    : "Happy to help! How old are your kids? Like 3 and 7, or reply NONE if you don't have kids.";
}

/** The same on an RCS card, whose "No kids" button stands for NONE — or null for a named child, who has no button. */
export function ageFirstCard(name: string | null): string | null {
  return name ? null : "Happy to help! How old are your kids? Like 3 and 7.";
}

/**
 * Who a request is for, asked when nothing says and the profile cannot tell
 * (25 Nov — Janet: ask when it is unclear). The reply is read with the held
 * question as one message, so "for me" or "my son, 8" answers it. GSM-7.
 */
export function forWhomQuestion(): string {
  return "Happy to help! Is this for you or for a child? If it's for a child, how old?";
}

/**
 * Where a request is for, when nothing says (25 Nov — Janet: *"the system
 * should ask relevant clarifying questions regardless of topic ('Where would
 * you like these lessons?')"*). Worded by what was asked; the reply is read
 * with the held question as one message, and a place in it is where to look —
 * never taken for their home (4 Nov). GSM-7, one segment.
 */
export function whereQuestion(asked: string): string {
  const t = asked.toLowerCase();
  if (/\b(lessons?|classes?|class|courses?|coaching|tutoring)\b/.test(t)) return "Happy to help! Where would you like these lessons? A town or neighborhood is enough.";
  if (/\bcamps?\b/.test(t)) return "Happy to help! Where would you like the camp? A town or neighborhood is enough.";
  if (/\b(doctor|dentist|pediatrician|specialist|therapist)s?\b/.test(t)) return "Happy to help! Which area should I look in for one? A town or neighborhood is enough.";
  return "Happy to help! Which area should I look in? A town or neighborhood is enough.";
}

/** Where they live, asked before a second question is answered (25 Nov). GSM-7, one segment. */
export function areaFirstQuestion(): string {
  return "Happy to help! Roughly where do you live? Then I can look for parents and places near you.";
}

/**
 * Where a parent says they live, in passing (25 Nov): "we live in Altadena",
 * "I'm based in South Pasadena", "we just moved to Arcadia" — the place
 * phrase, for `parseNeighborhood` to match against the market's areas. Only a
 * sentence about home: a place a question asks about ("swim lessons in
 * Arcadia") is where they want to go, not where they live (review, 4 Nov).
 */
const HOME_SHAPES: readonly RegExp[] = [
  /\b(?:we|i)(?:'re|'m|\s+are|\s+am)?\s+(?:live|living|based|located)\s+(?:in|near)\s+(?:the\s+)?([a-z][a-z.' -]{1,40})/i,
  /\b(?:we|i)(?:'ve|\s+have)?\s+(?:just\s+|recently\s+)?moved\s+to\s+(?:the\s+)?([a-z][a-z.' -]{1,40})/i,
];
const PHRASE_END = /\s+(?:and|with|any|anything|where|what|so|but|looking|for|area|neighbou?rhood|now|recently|too|also)\b|[,.;:!?]/i;
export function homeAreaPhrase(text: string): string | null {
  const body = text.replace(/[’]/g, "'");
  for (const re of HOME_SHAPES) {
    const m = re.exec(body);
    if (!m) continue;
    const phrase = m[1].split(PHRASE_END)[0]!.trim();
    if (phrase.length >= 3) return phrase;
  }
  return null;
}

/**
 * The held question with the age it was waiting for, as retrieval and the search
 * read an age: "…for Jasper today, for a 1 year old". `parseAges` reads "18
 * months" as 1, "almost 2" as 2.
 */
export function withAgeSaid(question: string, ages: readonly number[]): string {
  if (ages.length === 0) return question;
  /* Under one is a baby, which is how the band reader takes it ("6 months" parses as 0). */
  const each = ages.map((a) => (a <= 0 ? "a baby under 1" : `a ${a} year old`));
  return `${question.trim().replace(/[.?!]+$/, "")}, for ${each.join(" and ")}`;
}
