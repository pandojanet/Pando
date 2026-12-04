/**
 * SMS copy for the A2P 10DLC campaign. **Do not reword.**
 *
 * The client's instruction is explicit: "production must match" the registered
 * samples. A cheerful rewrite here is a compliance problem, not a copy change —
 * so the wording lives in one file, is used verbatim, and gets a version when it
 * ever has to change (a change means re-registering the sample).
 *
 * Carrier console settings that are *not* code, recorded here so they aren't lost:
 *  - **Advanced Opt-Out on** the Pando Messaging Service. Twilio answers all
 *    three keyword groups and Pando answers none of them (24 Sep) — see
 *    `inbound.ts`. The console's reply texts are this file's, verbatim:
 *    Help → `helpSms()`, Opt-in → `optInConfirmationSms()`, Opt-out → the
 *    opt-out message registered with the A2P campaign;
 *  - opt-in keywords: START and UNSTOP only (YES must be removed — a parent
 *    answering "yes" to a Network Ask must never read as a re-subscribe);
 *  - help keywords: HELP and INFO, matching `HELP_KEYWORDS`;
 *  - sends go through the Pando Messaging Service SID, never a bare number.
 */

export const SMS_TEMPLATE_VERSION = "a2p-samples-2026-08" as const;

/**
 * The verification text. The code is the only variable part.
 *
 * ⚠️ **No OTP sample was submitted with the campaign.** "Pando — QC Answers +
 * A2P Prep" (Part 2) lists exactly three samples to register — an answer, a blast
 * request, and a thanks — and this is none of them. It is also the *only* message
 * Phase 1 ever sends, so the first real send would be traffic in a shape the
 * carriers were never shown. Janet needs to add a fourth sample matching this
 * string before the campaign is submitted; the structure here already follows the
 * registered ones ("Pando:" first, STOP and HELP last) so that is a paperwork fix
 * rather than a rewrite.
 */
export function verificationSms(code: string): string {
  return `Pando: Your verification code is ${code}. Welcome to the founding network! Msg & data rates may apply. Reply STOP to opt out, HELP for help.`;
}

/**
 * The OTP numbers, from spec §19 verbatim: "OTPs expire after 5 minutes; max 3
 * attempts then 15-minute lock."
 *
 * They were 10 minutes and 5 attempts with no lock, which was friendlier and
 * weaker: burning the code on the fifth wrong guess still left two more sends, so
 * a six-digit code could be guessed at fifteen times inside one session. The lock
 * is the part that actually closes it, and it is keyed to the *phone*, not to the
 * cookie a client can throw away.
 *
 * None of these numbers appears in the message, so changing them does not touch
 * the registered copy above.
 */
/**
 * M7.8 — the Network Ask itself. **Registered copy.**
 *
 * ⚠️ **Check this against the registered sample before the first live blast.**
 * "Pando — QC Answers + A2P Prep" (Part 2) lists a blast request as one of the
 * three samples submitted with the campaign, and that document is not in the
 * repo. The structure here follows the registered shape — "Pando:" first, the
 * ask, then STOP and HELP — so aligning the wording is a paperwork fix rather
 * than a rewrite, but the string a carrier was shown is the string that must go
 * out. Same treatment as the OTP sample above, and for the same reason.
 *
 * Three things the wording has to carry, and none is decoration:
 *
 *  - **why them**, because strategy §6's whole claim is that being asked should
 *    feel like a compliment — "you specifically, because your kid did this";
 *  - **PASS**, because §6 promises "an effortless exit" and an exit nobody was
 *    told about is not one;
 *  - **the anonymity of the asker**, since a Network Ask never reveals who asked.
 */
export function blastRequestSms(input: {
  /** The question, already trimmed by the caller. */
  question: string;
  /** Why this parent — one short clause from the matcher's reasons. */
  because: string;
}): string {
  return `Pando: a parent nearby asked — "${input.question}" We thought of you (${input.because}). Reply with anything useful, or PASS to skip. Msg & data rates may apply. Reply STOP to opt out, HELP for help.`;
}

/*
 * The RCS card versions of the registered texts (29 Oct, lib/sms-rich.ts).
 *
 * The SMS text above stays the registered sample, character for character; it is
 * what a phone without RCS receives. The card drops only the instruction its
 * buttons replace, and keeps STOP and HELP. ⚠ New wording: it goes to the client,
 * and into the RCS sender's registration samples, before it is switched on.
 */

/** The Network Ask request with a Pass button: the answer is still typed. */
export function blastRequestCard(input: { question: string; because: string }): string {
  return `Pando: a parent nearby asked — "${input.question}" We thought of you (${input.because}). Reply with anything useful. Msg & data rates may apply. Reply STOP to opt out, HELP for help.`;
}

/**
 * The one-clause reason, from the matcher's own reasons.
 *
 * Kept short and deliberately vague about *which* parent: the asker is anonymous,
 * so "same school" is sayable and "Sarah's school" is not. It also never names
 * the record itself — telling somebody they were picked because of a specific
 * class would leak what the asker is asking about more precisely than the
 * question already does.
 */
export function askReason(kinds: string[]): string {
  /* No shared connection at all: they were asked because they live near the
     place the question is about (24 Sep, `selectPool({ near })`). "Your
     experience looked relevant" would be a claim nothing supports (25 Sep).
     ⚠ New wording inside a registered sample, on the list for the client. */
  if (kinds.length === 0) return "you live nearby";
  if (kinds.includes("school")) return "you're at the same school";
  if (kinds.includes("activity")) return "your kids do similar activities";
  if (kinds.includes("neighborhood")) return "you're in the same area";
  if (kinds.includes("adjacent_neighborhood")) return "you're just nearby";
  if (kinds.includes("faith_community")) return "you share a community";
  if (kinds.includes("social_group")) return "you're in the same group";
  if (kinds.some((k) => k.startsWith("age_range"))) return "your kids are a similar age";
  return "your experience looked relevant";
}

/**
 * M9.1 — "did it help?", a few days after an answer went out.
 *
 * ⚠️ Same registration caveat as the two above, and this one is **named**: "QC
 * Answers + A2P Prep" (Part 2) lists a thanks among the three samples submitted
 * with the campaign, so the string a carrier was shown is the string that must
 * go out. Check both this and `thanksSms` against it before the first run.
 *
 * **It has to be answerable in one word**, because that is the whole design: a
 * question that needs a sentence gets no reply, and the reply is the only
 * evidence Pando ever gets that a recommendation worked. YES and NO are read by
 * the inbound webhook — and note YES is deliberately *not* an opt-in keyword
 * (see the header), which is exactly why it is safe to ask for here.
 *
 * It also says what happens with the answer. A parent who does not know a "yes"
 * turns into a thank-you for a neighbour has been asked to rate something; one
 * who does has been asked to pass something on.
 */
export function thanksPromptSms(): string {
  return "Pando: a few days ago we sent you a recommendation from a local parent. Did it help? Reply YES or NO — a yes lets us thank whoever shared it. Reply STOP to opt out, HELP for help.";
}

/** "Did it help?" with Yes and No buttons (see `blastRequestCard`). */
export function thanksPromptCard(): string {
  return "Pando: a few days ago we sent you a recommendation from a local parent. Did it help? A yes lets us thank whoever shared it. Reply STOP to opt out, HELP for help.";
}

/**
 * M9.2 — the thank-you itself, batched.
 *
 * ⚠️ Registered copy — see above.
 *
 * **It names what they did.** Strategy 13's impact receipts are the reason: a
 * bare "thanks for contributing" is a form letter, and the thing that makes a
 * contributor answer the next question is knowing that the last one reached
 * somebody. `thanksList` builds the clause; this wraps it.
 *
 * **It asks for nothing.** No question, no link, no "keep it up". A thank-you
 * that carries a request is a request wearing a thank-you, and it would spend a
 * message from an allowance the contributor agreed to for being *asked things*.
 */
export function thanksSms(what: string): string {
  return `Pando: a parent nearby used your recommendation — ${what}. Thank you. Msg & data rates may apply. Reply STOP to opt out, HELP for help.`;
}

/**
 * M11.3 — the receipt for anybody who texted DELETE (widened 14 Sep).
 *
 * ⚠️ **Not among the registered A2P samples**, like the OTP text. It is a
 * transactional reply to a message the person just sent, which is the least
 * carrier-sensitive shape there is, but the campaign should carry a sample
 * matching it before the first live one goes out.
 *
 * **It confirms rather than asks.** The 2C flow promises the profile goes
 * "without asking why", so this says what happened and stops — no exit survey,
 * no "was it something we did", and no offer to come back. A parent who has just
 * removed themselves is the last person to sell to.
 *
 * It does say the door is open, in one clause, because that is a fact they would
 * otherwise have to ask about: signing up again is the same two minutes it was
 * the first time.
 *
 * ## Composed rather than three strings, because the sender decides which
 *
 * ⚠⚠ **The clause that must never be missing is what *stayed*.** The web
 * control states it in a panel before the tap — *"What you recommended stays,
 * with nothing linking it to you"* — and over SMS there is no panel, so the
 * receipt is the only place a parent learns that a class they recommended is
 * still being recommended. Composing it means the sentence appears exactly
 * when it is true, rather than a caregiver who recommended nothing being told
 * about recommendations, or a contributor never being told at all.
 *
 * ⚠ It is **GSM-7 by construction**, which the version it replaces was not:
 * one em dash put a 192-character receipt into UCS-2 and cost a **third
 * segment** on every deletion. Measured, not assumed; `test:caregiver` pins
 * the encoding so a house-voice dash cannot quietly put it back.
 */
/**
 * 10.3 — "is this still worth recommending?"
 *
 * Extracted here on 3 Sep because it was composed inline in `repo/jobs.ts`,
 * which made it the only outbound message in the app with no single definition.
 * The retry sweep (13.4) needs to rebuild *the same* message rather than a
 * paraphrase of it, and two call sites composing one text is how the second one
 * drifts.
 *
 * PASS is in the copy for the reason strategy §6 gives: "an effortless exit —
 * reply PASS and the question moves to someone else immediately, with no
 * follow-up, no penalty, and nothing recorded against you." An exit nobody was
 * told about is not one.
 */
export function freshnessPingSms(input: { name: string }): string {
  /* No em dash (25 Sep): the dash put every ping in UCS-2. This is not one of
     the three registered samples, so a change is copy for the client to
     confirm rather than a re-registration.
     ⚠ "Pando:" first and STOP/HELP last (22 Oct): it is proactive outreach,
     sent unprompted by `freshness_ping`, and it was the only proactive send
     without either — a stranger-looking text with no way out written on it.
     YES and NO are what `readPingReply` (lib/vouch.ts) reads, PASS is
     `keywordOf`'s. One GSM-7 segment whatever the name: see `pingSubject`. */
  return pingBody(pingSubject(input.name));
}

/** The ping with Yes, No and Pass buttons (see `blastRequestCard`). Same name rule. */
export function freshnessPingCard(input: { name: string }): string {
  return `Pando: quick one - is ${pingSubject(input.name)} still worth recommending to other parents? Reply STOP to opt out, HELP for help.`;
}

const pingBody = (subject: string) =>
  `Pando: quick one - is ${subject} still worth recommending to other parents? Reply YES, NO, or PASS to skip. Reply STOP to opt out, HELP for help.`;

/** What the ping calls the record when its name cannot ride in one GSM-7 segment. */
const PING_NO_NAME = "the one you shared";

/**
 * The record's name as the ping can carry it (26 Oct).
 *
 * The body is 135 characters before the name, so a name over 25 characters
 * made every ping two segments, and one character outside GSM-7 (a curly
 * apostrophe, an o-acute, an emoji) put the whole ping in UCS-2 — 70
 * characters a segment, three of them. So: typographic quotes and dashes made
 * plain, accents and emoji dropped (an e-acute is GSM-7 and an o-acute is not,
 * and a plain letter is always safe); then cut at a word with "..." while a word
 * survives; otherwise no name. Kept to **printable ASCII minus GSM-7's escaped
 * `^{}\[~]|` and the backtick**, every character of which is one GSM-7 slot —
 * this module may not import `sms-segments.ts`, so `test:capture` checks the
 * result with `planSegments` instead.
 */
function pingSubject(raw: string): string {
  const room = 160 - pingBody("").length;
  const name = raw
    .replace(/[‘’‛`]/g, "'")
    .replace(/[“”‟]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/…/g, "...")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    /* A decorative emoji goes; the words around it are the name. */
    .replace(/[\p{Extended_Pictographic}‍️]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (name === "" || !/^[\x20-\x7e]+$/.test(name) || /[\^{}\\[\]~|`]/.test(name)) return PING_NO_NAME;
  if (name.length <= room) return name;
  const words = name.split(" ");
  while (words.length > 1) {
    words.pop();
    const cut = `${words.join(" ").replace(/[\s,.;:&-]+$/, "")}...`;
    if (cut.length <= room && cut.length > 3) return cut;
  }
  return PING_NO_NAME;
}

export function profileDeletedSms(input: {
  /** They had signed themselves up at `/caregiver`. */
  caregiver: boolean;
  /** They had finished the questionnaire, as against a bare inbound row. */
  profile: boolean;
  /** Recommendations left behind, pointing at nobody. */
  contributions: number;
}): string {
  /* Somebody who only ever signed up to be found is told about the listing and
     sent back to the flow they came from — /join would be the wrong door. */
  const caregiverOnly = input.caregiver && !input.profile && input.contributions === 0;

  const parts = [
    caregiverOnly
      ? "Pando: done. Your caregiver profile and everything in it is deleted, and families can no longer see you."
      : "Pando: done. Your profile and your settings are deleted, and Pando stops texting you.",
  ];
  if (input.caregiver && !caregiverOnly) {
    parts.push("Families can no longer see your caregiver profile.");
  }
  if (input.contributions > 0) {
    parts.push("What you recommended stays, with nothing linking it to you.");
  }
  parts.push(
    caregiverOnly
      ? /* 23 Sep: the bare /caregiver address is closed — a caregiver profile
           now starts only from a family's invite link, so pointing her there
           would send her to a page that turns her away. */
        "To come back, ask the family who recommended you to send the invite again."
      : "You can start again any time at pando.is.",
  );
  parts.push("Reply STOP to opt out, HELP for help.");
  return parts.join(" ");
}

/**
 * The third outcome, and the only one that reports a failure.
 *
 * A literal in the inbound handler until 14 Sep, which made it the one outbound
 * message in the delete path with no definition beside its two siblings — the
 * drift shape `freshnessPingSms` was extracted for. It says **nothing was
 * changed**, because after a destructive request that is the fact the sender
 * needs, and it asks them to try rather than pointing at a person: the database
 * being unreachable for a moment is not something a person can help with.
 */
export function deleteFailedSms(): string {
  return "Pando: something went wrong on our side and nothing was changed. Please try again in a few minutes. Reply STOP to opt out, HELP for help.";
}

/**
 * The answer when DELETE arrives from a number Pando holds nothing for.
 *
 * ⚠ **Rewritten on 14 Sep, and the old wording is why.** It read *"there's no
 * caregiver profile on this number to delete"* and pointed at a mailto,
 * because at the time that sentence was true and there was no self-serve
 * parent delete to offer. There is one now, so the same words would be
 * actively misleading: a parent who *does* have a profile would read "no
 * caregiver profile" and conclude the message had not been understood, when in
 * fact their profile had just been deleted by the branch above this one.
 *
 * **It still does not guess what they meant.** Reaching this line means the
 * number resolves to nobody at all — a wrong number, a phone that changed
 * hands, or somebody who has already done this. So it says what Pando could
 * not find and leaves a person reachable for the case where that is wrong,
 * rather than offering a second thing to try.
 */
export function nothingToDeleteSms(): string {
  /* 161 characters until 22 Oct, one over a single segment; the same meaning
     in fewer words. Not a registered sample (see `profileDeletedSms`). */
  return "Pando: there is nothing on this number to delete. If that seems wrong, email hello@pando.is and someone will check. Reply STOP to opt out, HELP for help.";
}

export const VERIFICATION_CODE_LENGTH = 6;
/** Minutes a code stays valid. */
export const VERIFICATION_TTL_MINUTES = 5;
/** Sends per phone per window, the first one included. */
export const VERIFICATION_MAX_SENDS = 3;
/** Wrong guesses before the code is burned and the number is locked. */
export const VERIFICATION_MAX_ATTEMPTS = 3;
/** How long a number is locked out after that. */
export const VERIFICATION_LOCK_MINUTES = 15;

/**
 * How long a *confirmed* number stays confirmed.
 *
 * Not an OTP number and not in §19: the code expires in five minutes, but the
 * session it opens has to outlive the whole Seed Tool visit. Since 12 Aug the code
 * is asked for at the start, so this window has to cover a parent who verifies,
 * fills fifteen screens, shares four cards and gets interrupted by a toddler —
 * where an hour was plenty when the code was the last thing they did.
 *
 * ⚠⚠ **Ninety days, not twelve hours** (23 Sep). The developer: *"цей механізм
 * має працювати лише під час створення або логіну"* — a code when the profile is
 * made and when somebody signs in, and never again because they came back to
 * change an answer. Twelve hours was chosen **because the store was in memory**
 * and did not survive a deploy, so a longer promise could not be kept; since
 * `drizzle/0048` the verification is a row and survives every deploy, which is
 * the reason gone. What twelve hours produced instead was a parent verified
 * several times over, asked again the next morning, with their cards held on the
 * phone in the meantime — the report this answers.
 *
 * ⚠⚠ **Seven days since 24 Nov** (the developer: *"тримаємо сесію тиждень, 90 днів
 * то занадто"*). Ninety days meant whoever held a browser could act as that parent
 * for three months — and, worse, the screens trusted the phone's copy without ever
 * asking whether this window was still open (a client "deleted" her profile and
 * walked back in through storage). The code is still asked only when the profile
 * is made and on signing in (23 Sep stands); what changed is that signing in is now
 * asked for on entry, by `lib/account-sync.ts`, once a week at most. Running past it
 * is still not a data loss — the phone's copy is kept until the code comes back, and
 * then the database's copy replaces it. `INVITE_COOKIE_MAX_AGE` stays at ninety days:
 * it marks a front-door arrival, not a signed-in number.
 */
export const VERIFICATION_SESSION_HOURS = 24 * 7;

/**
 * 12.3 — the keywords, and the precedence they carry.
 *
 * The Messaging Service handles these at the carrier level, and Pando mirrors
 * them so an opted-out person can be excluded **at the query level** rather than
 * discovered at send time. Both halves are wanted: the carrier list is what a
 * regulator reads, ours is what stops a pool being built from people who left.
 *
 * The lists are the CTIA standard set. Two rules about them:
 *
 *  - **YES is not an opt-in.** It is on the carrier default list and was removed
 *    deliberately (see the header): a parent answering "yes" to a Network Ask
 *    must never read as a re-subscribe. START and UNSTOP only.
 *  - **Matching is exact, on the whole message.** "STOP" opts out; "stop by the
 *    park at 3" does not, and neither does "I'll stop asking". A substring test
 *    here would silence people who never asked to be silenced, which is a worse
 *    failure than missing a keyword — the carrier layer catches a real STOP
 *    anyway.
 */
export const OPT_OUT_KEYWORDS = [
  "STOP",
  "STOPALL",
  "UNSUBSCRIBE",
  "CANCEL",
  "END",
  "QUIT",
  /* The FCC's 2024 revocation order (in force April 2025) names these two as
     well, and asks that consent be revocable "by any reasonable means" — so a
     parent who texts REVOKE or "opt out" is out (28 Oct, architecture review
     §4.11). Twilio's Advanced Opt-Out lists them too. */
  "REVOKE",
  "OPTOUT",
  "OPT OUT",
] as const;

/**
 * Whole messages that plainly mean the same thing (28 Oct).
 *
 * Still exact, on the whole message, for the reason above: "stop by the park"
 * must not silence anyone. These are the ways a parent says it that are not a
 * single word; a sentence that merely contains one is left to the classifier.
 */
export const OPT_OUT_PHRASES = [
  "STOP TEXTING",
  "STOP TEXTING ME",
  "STOP MESSAGING ME",
  "STOP SENDING ME TEXTS",
  "PLEASE STOP",
  "STOP PLEASE",
  "UNSUBSCRIBE ME",
  "TAKE ME OFF YOUR LIST",
  "REMOVE ME FROM YOUR LIST",
] as const;

export const OPT_IN_KEYWORDS = ["START", "UNSTOP"] as const;

export const HELP_KEYWORDS = ["HELP", "INFO"] as const;

/**
 * The effortless exit, strategy §6.
 *
 * "Every request carries an effortless exit — reply PASS and the question moves
 * to someone else immediately, with no follow-up, no penalty, and **nothing
 * recorded against you**."
 *
 * That last clause is the one with teeth, and it is why PASS is handled
 * differently from every other keyword here: a PASS **counts as a response**
 * for the response-rate governor. Treating it as silence would let a parent who
 * politely declines three questions have their monthly allowance lowered for
 * being helpful about it — the exact opposite of what the sentence promises.
 *
 * §6 also says a parent who passes often "is telling us our matching is wrong,
 * not that she's unhelpful", which is the same idea from the other side.
 */
export const PASS_KEYWORDS = ["PASS", "SKIP"] as const;

/**
 * What one inbound message is, before anything else looks at it.
 *
 * Returns `null` for ordinary text, which is what then reaches intent
 * classification (5.3). The estimate is explicit that "opt-out keywords are
 * handled before this step and never reach the AI", so this function is what
 * makes that true — and it is deliberately dumb: uppercase, trim, exact match.
 */
export function keywordOf(
  body: string,
): "opt_out" | "opt_in" | "help" | "pass" | null {
  /* Spaces and hyphens fold to one space, so "Opt-out" and "opt  out" are
     "OPT OUT". */
  const word = body.trim().toUpperCase().replace(/[.!]+$/, "").replace(/[\s-]+/g, " ");
  if ((OPT_OUT_KEYWORDS as readonly string[]).includes(word)) return "opt_out";
  if ((OPT_OUT_PHRASES as readonly string[]).includes(word)) return "opt_out";
  if ((OPT_IN_KEYWORDS as readonly string[]).includes(word)) return "opt_in";
  if ((HELP_KEYWORDS as readonly string[]).includes(word)) return "help";
  if ((PASS_KEYWORDS as readonly string[]).includes(word)) return "pass";
  return null;
}

/**
 * The keyword as **Twilio** read it, when the message came through Twilio (4 Dec).
 *
 * Error 21610 ("Attempt to send to unsubscribed recipient") on 3 Dec: Pando and Twilio each decided on
 * their own whether a text was STOP or START, by different rules, and disagreed — Pando answered a number
 * Twilio had blocked. With Advanced Opt-Out, Twilio says what it did in the webhook's `OptOutType`
 * (`STOP`, `START`, `HELP`), and the block list is Twilio's, so its reading wins:
 *
 *  - `STOP` → opted out here too, whatever the words (Pando's own list may not hold them);
 *  - `START` → opted back in;
 *  - `HELP` → help;
 *  - nothing → Pando's own reading, **except a return**: through Twilio, Twilio said nothing, so it did not
 *    lift the block, and Pando must not either ("Start!" was a return to Pando and not to Twilio). Pando's
 *    extra opt-out phrases still count — erring towards silence is safe, towards sending is not.
 *
 * Off Twilio (the Slack relay, the lab) there is no `OptOutType`, and Pando's reading stands whole.
 */
export function keywordThroughTwilio(
  body: string,
  twilio: { optOutType?: string | null; viaTwilio: boolean },
): "opt_out" | "opt_in" | "help" | "pass" | null {
  const told = (twilio.optOutType ?? "").trim().toUpperCase();
  if (told === "STOP") return "opt_out";
  if (told === "START") return "opt_in";
  if (told === "HELP") return "help";
  const own = keywordOf(body);
  if (own === "opt_in" && twilio.viaTwilio) return null;
  return own;
}

/**
 * 12.4 — the HELP reply. **Registered copy: verbatim, like everything else here.**
 *
 * ⚠ Sent by **Twilio** (Advanced Opt-Out's Help reply, pasted from here), not by
 * Pando — the app sends it only on the Slack relay, which stands in for Twilio.
 *
 * The estimate asks for "the service name, contact email, and how to opt out",
 * which is also the CTIA requirement. It is one segment on purpose — a HELP reply
 * that runs to two messages reads as a company that cannot answer a simple
 * question about itself.
 */
export function helpSms(): string {
  /* The client's words (Slack, 2 Dec), verbatim. One GSM-7 segment. */
  return "Pando: Need help? Contact hello@pando.is or visit pando.is. Message frequency varies. Msg & data rates may apply. Reply STOP to unsubscribe.";
}

/**
 * The welcome — the same text for every way in (the client, Slack, 2 Dec: *"Can we make any opt in
 * method message the same … so text and web"*): a number that texts Pando for the first time, a parent
 * who joins on the web with the SMS box ticked (`lib/server/welcome.ts`, once per person), and START
 * (`optInConfirmationSms`, Twilio's Opt-in reply).
 *
 * Her words, with one change she should know about: her "You’ll" has a curly apostrophe, which puts
 * the whole message in UCS-2 — five segments instead of three. The straight one is used here and is
 * what the Twilio form must say too (registered and sent must match, A2P §3.7). GSM-7, three segments.
 */
export function welcomeSms(): string {
  return (
    /* 17 Dec, the carriers' review: What's On is its own opt-in (DIGEST), so the welcome offers it instead of
       promising it. Straight apostrophes: one curly one makes the whole text UCS-2. */
    "Welcome to Pando! Ask about local classes, camps, childcare, schools and services, and we'll reply with what local parents recommend. Want What's On, our weekly guide to family events? Text DIGEST.\n" +
    "Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to cancel.\n" +
    "Contact: hello@pando.is."
  );
}

/**
 * The confirmation after START.
 *
 * ⚠ Sent by **Twilio** (Advanced Opt-Out's Opt-in reply, pasted from here), not
 * by Pando — the app sends it only on the Slack relay, as with `helpSms`.
 *
 * Sent because a person who re-subscribes and hears nothing cannot tell whether
 * it worked. Carriers send their own confirmation for STOP, so there is
 * deliberately no opt-out reply here: two goodbyes to somebody who asked for
 * silence is exactly the wrong instinct.
 */
export function optInConfirmationSms(): string {
  /* Since 2 Dec the welcome itself: START is a way in, and the client asked every way in to say the same. */
  return welcomeSms();
}
