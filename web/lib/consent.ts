/**
 * Consent copy, versioned.
 *
 * Every point where Pando takes a phone number or permission to message someone
 * has to store *what the person actually agreed to*: status, source, timestamp
 * and the version of the text they saw (spec v3.2 SMS-compliance layer — consent
 * capture applies to the Seed Tool too, not only Phase 2 signup).
 *
 * Rules encoded here:
 *  - the wording covers future SMS outreach explicitly, because the opt-in is
 *    taken on the web months before the SMS channel goes live (TCPA);
 *  - the three permissions are separate and stay separate — a follow-up about
 *    your own recommendation is not a Blast from a stranger, and neither is
 *    agreeing to be a reference;
 *  - bump CONSENT_TEXT_VERSION whenever a word of it changes, and never edit an
 *    old version in place: stored records must stay resolvable to real text.
 */

export const CONSENT_TEXT_VERSION = "seed-followup-2026-07-31";

/** Shown next to the follow-up toggle on the completion screen. */
export const FOLLOW_UP_CONSENT_TEXT =
  "Yes — Pando may text me at this number about what I shared: to check a recommendation is still current, or to ask a question my experience can answer. At most a few times a month, never a marketing message. Reply STOP to end, HELP for help. Msg & data rates may apply.";

/**
 * The listening-ear opt-in (18 Aug strategy addition). Its own version because
 * its own wording — this is a willingness to be matched to a stranger's hard
 * question, which is a different amount of exposure than agreeing to hear
 * about your own contributions (`follow_up`), and the two must never be able
 * to drift onto the same version string.
 */
export const LISTENING_EAR_CONSENT_TEXT_VERSION = "seed-listening-ear-2026-08-18";

export const LISTENING_EAR_CONSENT_TEXT =
  "Yes — Pando may occasionally match me to another parent's hard question, anonymously on both sides. It spends the same monthly allowance as everything else, and I can say no to any single one.";

/**
 * Per-affiliation sharing — the client's Privacy Guidance §A (24 Aug).
 *
 * This is the wording she supplied, and both halves of it are load-bearing:
 *
 *  - the control says what Pando *may* do and states plainly that the name and
 *    contact details are not shown;
 *  - the line under it admits what the control cannot promise — in a small
 *    community, members may work out who you are. Her own text, and it is the
 *    sentence that makes this consent informed rather than merely obtained.
 *
 * **Its own version string, never shared with another scope.** A parent agreeing
 * that "a parent at your golf club" may be said about them has agreed to one
 * thing; the follow-up consent, the Blast consent and the listening ear are
 * different amounts of exposure and different decisions. Sharing a version would
 * make it impossible to answer "which words did they see" for either.
 *
 * §A's other three rules are enforced in code rather than in this text, and are
 * repeated here because they are what the wording assumes: a new affiliation
 * defaults to `private`; reading the privacy explainer changes nothing; and
 * **"Continue" is not consent** — only the toggle is.
 */
export const AFFILIATION_CONSENT_TEXT_VERSION = "seed-affiliation-2026-08-24";

export const AFFILIATION_CONSENT_TEXT =
  "Pando may tell another parent with this same connection that a parent from the community made a recommendation. Your name and contact information will not be shown.";

/** Shown immediately underneath, in her words. Never as a tooltip. */
export const AFFILIATION_CONSENT_CAVEAT =
  "Members may sometimes be able to guess who you are, particularly in a small community.";

/**
 * SMS consent at the phone field.
 *
 * ⚠️ **This is not word for word the text in the client's documents, and that is
 * a decision (12 Aug), not an oversight.** "Pando — QC Answers + A2P Prep"
 * (Part 2, §3.3) and spec v3.2 §19.1 both quote the shorter *"By providing your
 * number you agree to receive text messages from Pando. Message frequency varies.
 * Msg & data rates may apply. Reply STOP to cancel, HELP for help."* The wording
 * below came from the client's own dictation on the kickoff call and says more —
 * it names the legal entity and the kinds of message, which is what carriers
 * actually want to see.
 *
 * **The string below is the one to register.** §3.7 warns that a mismatch between
 * the registered opt-in flow and the built one is a common cause of campaign
 * suspension, so this exact text — not the documents' shorter one — has to go into
 * the A2P campaign's opt-in description. Replacing it here to "match the spec"
 * would create the mismatch it looks like it is fixing.
 *
 * Two rules that come with it and are not ours to soften:
 *  - its own checkbox, unchecked by default, never bundled with anything else;
 *  - it is what authorises the very first verification text, so no consent means
 *    no code is sent and nothing is submitted.
 *
 * Bump the version if a single word changes, and never edit an old version in
 * place: stored records must stay resolvable to the text that was actually shown.
 */
/* ⚠ Bumped on 10 Sep, when the two SMS consents became one — see the text
   below — and again on 2 Nov, when "a weekly digest and reminders I request"
   was added to the kinds of message it names (the carrier reviewers compare the
   box with the registered campaign) — and once more the same day ("…reminders
   you request"), because the first version said "I request" where the
   campaign's wording, which has to match verbatim, says "you request". And on
   24 Nov, replaced whole by the client's text for the Twilio form ("These both
   need to match what Twilio form says. Twilio will test it"). Never edit a
   version in place: a stored row must keep resolving to the words that were
   actually on screen. And on 17 Dec, after the carriers' review: the box is optional, the verification
   code is sent without it, and the weekly guide is no longer in it (What's On is its own opt-in, DIGEST by
   text) — so the text names only what the box covers. */
export const SMS_CONSENT_TEXT_VERSION = "seed-sms-2026-12-17";

/**
 * 5.9 — consent given by texting first, where no wording was shown at all.
 *
 * A cold inbound parent never saw `SMS_CONSENT_TEXT`: they were forwarded an
 * answer and texted the number. 5.9 says "their first text counts as their opt-in
 * and is recorded as such", and **as such** is the operative phrase — recording
 * it under the seed wording's version would claim they read a paragraph they were
 * never shown, on the one record a TCPA complaint actually tests.
 *
 * So it has its own version, which says what happened rather than which text was
 * displayed. The defence for this consent is the inbound message itself, and the
 * `message_log` row that carries it.
 */
export const INBOUND_CONSENT_VERSION = "inbound-text-2026-08";

/**
 * ## One checkbox, covering verification and recurring messages — the client, 10 Sep
 *
 * *"Two SMS consent requests look contradictory. Use one counsel-approved
 * checkbox on Join covering verification and recurring Pando messages. On the
 * participation screen, show frequency only. Do not show a second checkbox."*
 *
 * ⚠⚠ **This is registered A2P copy and changing it is a compliance event, not
 * a copy edit.** The campaign's opt-in description has to carry this wording
 * verbatim (§3.7: what is registered and what is shown must match), so **the
 * new text must be re-registered and signed off by counsel before the first
 * real contributor**. It is on the switch-off list with the `pando` starter
 * password and `SEED_VERIFY_DEV_CODES`.
 *
 * ⚠ **Nothing here is newly authored.** Every clause is lifted from one of the
 * two paragraphs she had already approved — the registered `sms` text and the
 * 2 Sep recurring text — because "counsel-approved" is precisely the property
 * an invented sentence would not have. What the merge adds is three words of
 * hers from the second paragraph ("recurring automated", "SMS and RCS") and
 * one clause naming the thing she asked it to cover ("a verification code").
 *
 * ## Why merging was the only way to honour it
 *
 * The two consents were not duplicates: `sms` authorised texting the number at
 * all and is what sends the code, and `sms_recurring` (2 Sep) named recurring
 * automated messaging and RCS, which the carriers want named. A parent met them
 * eighteen screens apart and read them as the product asking twice for the same
 * thing — which is what she reported. Dropping the second one and leaving the
 * first would have quietly stopped naming RCS; dropping the first is not
 * possible. So one text says both, once, where the number is given.
 *
 * ⚠ **`sms_recurring` is no longer written**, and the scope stays in the CHECK
 * for the rows that already carry it — a stored consent has to keep resolving
 * to the words that were on screen when it was given, which is the whole reason
 * versions are never edited in place.
 */
export const SMS_CONSENT_TEXT =
  "I agree to receive recurring automated SMS/RCS messages from Pando Systems, Inc.: answers to my questions, local recommendations, follow-up questions, requests to share my experiences, and reminders I request. Message frequency varies. Message & data rates may apply. Reply HELP for help or STOP to cancel.";

/**
 * The same registered wording, split for display only — and **derived** from it, so
 * the two halves cannot drift from the text that was registered with the carriers.
 *
 * `SMS_CONSENT_AGREEMENT` is what the `<label>` covers: the sentence the parent is
 * agreeing to. `SMS_CONSENT_TERMS` is the carrier disclosure that follows, shown
 * immediately beside the checkbox and tied to it with `aria-describedby`.
 *
 * Why split at all: a tap anywhere inside a label toggles its checkbox, so a label
 * holding the whole paragraph turned ~230px of legal copy into an opt-in control. An
 * accidental opt-in is the worst failure this control has.
 *
 * ⚠ Since 24 Nov `/join` does not use the split: the developer asked for the
 * whole text as one paragraph inside the label, accepting that risk. Only the
 * caregiver flow still shows it split.
 */
const CONSENT_SPLIT_AT = "Message frequency varies";
const CONSENT_SPLIT_INDEX = SMS_CONSENT_TEXT.indexOf(CONSENT_SPLIT_AT);

export const SMS_CONSENT_AGREEMENT = SMS_CONSENT_TEXT.slice(
  0,
  CONSENT_SPLIT_INDEX,
).trim();

export const SMS_CONSENT_TERMS = SMS_CONSENT_TEXT.slice(CONSENT_SPLIT_INDEX);

/** Reassurance above the checkbox — not a substitute for it. */
export const SMS_CONSENT_REASSURANCE =
  "We won't text you anything you didn't ask for.";

/**
 * The recurring-messaging opt-in on the participation screen (2 Sep, client).
 *
 * ## Why a second SMS-shaped consent exists
 *
 * `SMS_CONSENT_TEXT` is taken at the phone field and authorises Pando to text
 * the number at all — it is what sends the verification code. This one is taken
 * at the moment the parent *chooses how often they may be asked*, and that is
 * what it covers: it names **recurring automated messages**, says **SMS and
 * RCS** explicitly, and ties the volume to the level just picked ("up to the
 * number of relevant community questions you select"). RCS is the reason it was
 * asked for — it is a different channel from SMS, and the carriers want it
 * named.
 *
 * Its own version string, never shared with `sms`: the two are different
 * permissions taken at different moments, and a stored record has to resolve to
 * the words that were actually on screen.
 *
 * **The client's wording, verbatim.** The trailing "Terms · Privacy" of her copy
 * is deliberately *not* in this string — those are links, not language, so they
 * are rendered beside it and can never end up inside a stored consent text.
 *
 * ⚠️ Her sentence says "tapping **Continue**", and on that screen the dock
 * button reads **Review**, because it is the last question before the review
 * step. The text is registered copy and the button is a flow control, so
 * neither was changed unilaterally — put it to her.
 */
export const RECURRING_MESSAGES_CONSENT_TEXT_VERSION = "seed-recurring-2026-09-02";

export const RECURRING_MESSAGES_CONSENT_TEXT =
  "By selecting a participation level and tapping Continue, you agree to receive recurring automated text messages (SMS and RCS) from Pando. These include answers you request and up to the number of relevant community questions you select. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help.";

/**
 * Split for display only, and **derived** from the string above so the halves
 * cannot drift from the text that gets registered — the same rule, and the same
 * reason, as `SMS_CONSENT_AGREEMENT`: a `<label>` wrapping the whole paragraph
 * turns a screenful of legal copy into an opt-in control, and an accidental
 * opt-in is the worst failure a consent checkbox can have.
 */
const RECURRING_SPLIT_AT = "Message frequency varies.";
const RECURRING_SPLIT_INDEX =
  RECURRING_MESSAGES_CONSENT_TEXT.indexOf(RECURRING_SPLIT_AT);

export const RECURRING_MESSAGES_CONSENT_AGREEMENT =
  RECURRING_MESSAGES_CONSENT_TEXT.slice(0, RECURRING_SPLIT_INDEX).trim();

export const RECURRING_MESSAGES_CONSENT_TERMS =
  RECURRING_MESSAGES_CONSENT_TEXT.slice(RECURRING_SPLIT_INDEX);

/**
 * "Text me when the pilot opens" — the optional second tick on /join
 * (14 Oct, the client's join mockup, verbatim).
 *
 * ⚠ **Optional, and that is the whole of its design.** Joining never depends on
 * it: the registered `sms` consent above it is what authorises the code and the
 * flow's messages, and this one asks for something else — one message when the
 * pilot opens. So it is stored **only when ticked** (`opted_in`); an unticked
 * box is no record, never a "declined" one, because nothing was asked of a
 * parent who simply left an optional box alone.
 *
 * Captured on the device with the rest of /join and written with the profile,
 * after the code (invariant 11). Nothing reads it yet: the pilot launch message
 * is Phase 2, and it goes through `lib/server/sms.ts` like every other send.
 */
/* ⚠ Bumped on 24 Nov: the developer dropped "Also" and "(optional)" once it
   became the only optional tick. Never edit a version in place. */
export const PILOT_LAUNCH_CONSENT_TEXT_VERSION = "seed-pilot-launch-2026-11-24";

export const PILOT_LAUNCH_CONSENT_TEXT = "Text me when the pilot opens";

/**
 * The weekly digest's own yes (3 Nov, `lib/digest.ts`). The /join consent
 * already *names* a weekly digest — that is the carrier's permission — and the
 * developer's decision is that nobody gets one without saying yes to it as
 * well: the word DIGEST over SMS, and DIGEST OFF records the undo. /join's
 * optional tick for it was removed on 24 Nov.
 */
export const DIGEST_CONSENT_TEXT_VERSION = "digest-2026-11-03";

/**
 * Opting in by text (2 Nov). The RCS application describes a text opt-in as well
 * as the web form. Since 24 Nov it is not on `/join` but in the home page FAQ,
 * "How do I join Pando?", in the client's words: "Text <number> and follow the
 * prompts."
 *
 * ⚠ **It names no keyword.** Any text to the number is an opt-in: an inbound
 * message from an unknown number creates the person with a consent record
 * (`INBOUND_CONSENT_VERSION`, 5.9). Her text named JOIN; the developer removed
 * it (24 Nov), because the code has no such keyword.
 *
 * The number is E.164 and shown through `formatPhone`. It is the number the
 * campaign sends from; it is a constant rather than an env var because it is
 * public copy on a page the carriers review, and it must read the same in every
 * build.
 */
export const PANDO_TEXT_NUMBER = "+16267263424";

/**
 * The text opt-in's own disclosure — the client's text in the FAQ answer, 24 Nov,
 * with "JOIN" left out ("Msg" included: it is not the web consent's wording and does not have
 * to be). Her "[Terms] · [Privacy]" are links, not language, so they are rendered
 * beside it — the `RECURRING_MESSAGES_CONSENT_TEXT` rule. Not a stored consent: the
 * defence for a text opt-in is the inbound message.
 */
export const TEXT_OPT_IN_DISCLOSURE =
  "By texting Pando at (626) 726-3424, you agree to receive recurring automated SMS/RCS messages from Pando Systems, Inc.: answers to your questions, local recommendations, follow-up questions and requests to share your experiences. Message frequency varies. Msg & data rates may apply. Reply HELP for help or STOP to cancel.";

/**
 * 2C — the caregiver's own permissions (G2, G8–G10).
 *
 * Four decisions, asked and stored separately, because they are four different
 * amounts of exposure and none of them implies the next: existing at all, being
 * named in an answer, being introduced to a family, and being willing to have a
 * former family vouch for you. A single "make me visible" switch would collapse
 * them, and the ladder in `caregivers` only means something if each rung was
 * agreed to on its own.
 *
 * Same rule as above: bump the version, never edit the text.
 */
export const CAREGIVER_CONSENT_TEXT_VERSION = "caregiver-2026-09-30";

/**
 * The wording a caregiver's stored consent may still carry (`caregiver-2026-08-10`),
 * kept because **a stored consent has to resolve to the text that was on screen**
 * — never edit a version in place. 30 Sep replaced three of the four sentences
 * with the client's own ("Caregiver questions"); rows written before then were
 * agreed to under these.
 */
export const CAREGIVER_CONSENT_TEXT_2026_08_10 = {
  profile:
    "Yes — Pando may keep this profile. It stays private until I say otherwise, and I can delete it at any time by texting DELETE.",
  listing:
    "Families near me may see my first name, what I'm good with, my areas and my rate range when they ask Pando about care. Never my number.",
  introduction:
    "If a family wants to reach me, Pando may pass on my contact details — but only after asking me first, every time.",
  reference:
    "A family I've worked for may be asked to be a reference for me. Pando asks them, not me, and they can always say no.",
} as const;

export const CAREGIVER_CONSENT_TEXT = {
  /** G2 — the price of entry, and it buys nothing visible on its own. */
  profile: "Create your private Pando profile",
  /**
   * G9 — being named in an answer to a parent who asked. 30 Sep: it now names
   * **availability** and the care she provides, and says her details are shared
   * only if she approves a specific introduction. ⚠ Availability is therefore
   * something she agreed to have shown; `care-answer.ts` still does not print it.
   */
  listing:
    "Families may see my first name and last initial, the care I provide, my experience, service areas, availability and rate range. My contact details will not be shown and will only be shared if I approve a specific introduction.",
  /** G10 — a family being put in touch. Strictly more than being named. */
  introduction:
    "Pando will ask you each time. Your contact details will only be shared after you approve that specific introduction.",
  /** G8 — a former family speaking for you. Their consent is separate and theirs. */
  reference:
    "A family I've worked for may be asked to be a reference for me. Pando asks them, not me, and they can always say no.",
} as const;

/**
 * 11.3 — the word that honours the sentence above, and it is **everybody's**
 * word now (14 Sep).
 *
 * `CAREGIVER_CONSENT_TEXT.profile` promises "I can delete it at any time by
 * texting DELETE", and the 2C flow's last screen says "Text DELETE and the whole
 * profile goes, without asking why". The keyword lives here beside one of them
 * so the two cannot drift — the same argument that keeps `isSettingsCommand` in
 * `outreach-policy.ts` next to the numbers it quotes.
 *
 * ⚠⚠ **But those were never the only two places the promise is made, and that
 * is why this widened.** `/privacy` has told **every** parent, since the page
 * was ported from the client's own HTML, that *"You can request deletion of
 * your data at any time by texting DELETE to Pando"* — while the handler
 * resolved the number against `caregiver_claims` and answered anybody else
 * *"there's no caregiver profile on this number"*. So a parent doing exactly
 * what the privacy policy told them to do was turned away by the product that
 * told them, and the nearest thing to a receipt was a mailto. The word is
 * unchanged and the parser is unchanged; what changed is who it works for.
 *
 * **Exact on the whole message**, the rule every parser in this app follows
 * (`keywordOf`, `yesOrNo`, `readPingReply`) and here for the sharpest version of
 * the reason: this one is *irreversible*. "delete my saturday slot" must not
 * remove somebody's profile, and a substring test would.
 *
 * **And it acts immediately, with no "are you sure?".** That is what the copy
 * promises — "at any time by texting DELETE" describes one message, not two —
 * and a confirmation step would make the sentence false on the one screen where
 * a caregiver is deciding whether to trust Pando at all. The exact-match rule is
 * what makes immediacy safe: DELETE is not a word anybody texts by accident.
 *
 * ⚠ **The web control takes the opposite call, and the two are consistent
 * rather than in conflict.** There the panel *is* the confirmation, because a
 * button on a screen is easy to hit by mistake and nothing had promised one
 * tap. Here a second round trip would need an **open state on the number** —
 * the mechanism that spent 14 Sep claiming messages it had no right to — for a
 * word nobody types by accident.
 */
const DELETE_KEYWORDS = ["DELETE", "REMOVE ME", "DELETE MY PROFILE"];

export function isDeleteRequest(body: string): boolean {
  const word = body.trim().toUpperCase().replace(/[.!]+$/, "");
  return DELETE_KEYWORDS.includes(word);
}

/** The permissions, kept distinct on purpose. */
export type ConsentScope =
  /** The registered SMS consent taken at the phone field. */
  | "sms"
  /** Recurring automated SMS **and RCS**, agreed with the participation level. */
  | "sms_recurring"
  /** Pando may message me about my own contributions and occasional questions. */
  | "follow_up"
  /** Pando may include me in paid Blasts from other parents (Phase 2). */
  | "blast"
  /** Willing to be matched to a stranger's sensitive question, anonymously. */
  | "listening_ear"
  /** One text when the pilot opens — the optional second tick on /join (14 Oct). */
  | "pilot_launch"
  /** The weekly digest, its own yes (3 Nov) — /join's optional tick or DIGEST over SMS. */
  | "digest"
  /** Pando may introduce me to a parent asking about someone I nominated. */
  | "reference"
  /** 2C · G2 — the caregiver agrees Pando may hold their profile at all. */
  | "caregiver_profile"
  /** 2C · G9 — the caregiver may be named in an answer. */
  | "caregiver_listing"
  /** 2C · G10 — the caregiver may be introduced to a family. */
  | "caregiver_introduction"
  /** 2C · G8 — the caregiver is open to a former family being a reference. */
  | "caregiver_reference";

export interface ConsentRecord {
  scope: ConsentScope;
  status: "opted_in" | "declined";
  /** Where it was taken, for the audit trail. */
  source: string;
  text_version: string;
  captured_at: string;
}

export function buildConsentRecord(
  scope: ConsentScope,
  optedIn: boolean,
  source: string,
): ConsentRecord {
  return {
    scope,
    status: optedIn ? "opted_in" : "declined",
    source,
    text_version:
      scope === "sms"
        ? SMS_CONSENT_TEXT_VERSION
        : scope === "sms_recurring"
          ? RECURRING_MESSAGES_CONSENT_TEXT_VERSION
        : scope === "listening_ear"
          ? LISTENING_EAR_CONSENT_TEXT_VERSION
        : scope === "pilot_launch"
          ? PILOT_LAUNCH_CONSENT_TEXT_VERSION
        : scope === "digest"
          ? DIGEST_CONSENT_TEXT_VERSION
          : scope.startsWith("caregiver_")
            ? CAREGIVER_CONSENT_TEXT_VERSION
            : CONSENT_TEXT_VERSION,
    captured_at: new Date().toISOString(),
  };
}
