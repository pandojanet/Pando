/**
 * Plain English for everything the admin displays that is stored as an id.
 *
 * The rule this file exists to enforce: **an admin never reads a database
 * value.** `possible_named_person`, `share_contribution`, `pending_review` and
 * `stale_at_capture` are all correct names for what they are and all wrong on a
 * screen — Janet is not reading a schema, she is deciding what to do about a
 * parent's recommendation.
 *
 * Keep the wording here rather than inline in a page, for the same reason
 * `lib/consent.ts` holds consent copy: the same value shows up on more than one
 * surface, and two surfaces calling one thing by two names is worse than either
 * name on its own.
 */

/** What a flag is, said as a person would say it. */
const FLAG_REASONS: Record<string, { title: string }> = {
  possible_named_person: {
    title: "Someone is named",
  },
  named_allegation: {
    title: "A claim about someone",
  },
  high_stakes_demand: {
    title: "Health, legal or safety question",
  },
  low_confidence: {
    title: "Not much to go on",
  },
  stale_at_capture: {
    title: "Already out of date",
  },
  named_person_record: {
    title: "This record is a person",
  },
  unreadable_question: {
    title: "A question Pando could not read",
  },
  recommendation_withdrawn: {
    title: "A parent took it back",
  },
  possible_duplicate_share: {
    title: "Might be a duplicate",
  },
};

export function flagTitle(reason: string): string {
  return FLAG_REASONS[reason]?.title ?? sentence(reason);
}

/** How urgent, in words rather than a severity enum. */
export const SEVERITY_LABEL: Record<string, string> = {
  escalation: "Needs a person today",
  review: "Worth a read",
  note: "Just so you know",
};

/** What a flag or a record is *about*. */
export const SUBJECT_LABEL: Record<string, string> = {
  share_contribution: "a recommendation",
  place_contribution: "a recommendation",
  share: "a place or class",
  place: "a place or class",
  demand_signal: "a question a parent asked",
  caregiver_nomination: "a caregiver someone put forward",
  caregiver: "a caregiver",
  answer: "a question texted to Pando",
};

/**
 * Which field was involved. Only the ones that ever reach a screen — anything
 * else falls back to a readable version of the column name rather than nothing,
 * because "we can't name it" is worse than an imperfect name.
 */
export const FIELD_LABEL: Record<string, string> = {
  last_there: "when they last went",
  what_makes_it_great: "what they liked",
  caveat: "what to know first",
  who_for: "who it suits",
  who_not_for: "who it would not suit",
  tip_text: "their tip",
  price_band: "what they paid",
};

/** The review state of a recommendation, as a person would describe it. */
export const REVIEW_STATUS: Record<
  string,
  { label: string; tone: "green" | "gold" | "red" | "neutral"; meaning: string }
> = {
  pending_review: {
    label: "Waiting for you",
    tone: "gold",
    meaning: "Nobody has looked at this yet.",
  },
  needs_detail: {
    label: "Held for a detail",
    tone: "gold",
    meaning:
      "You asked for something extra. It stays in your queue — there is no way to text the parent yet, so this is a note to yourself.",
  },
  approved: {
    label: "Added to Pando",
    tone: "green",
    meaning: "This can be used in an answer to a parent.",
  },
  rejected: {
    label: "Not used",
    tone: "neutral",
    meaning: "Set aside. Nothing was sent to the parent.",
  },
};

/**
 * The tap-list categories. `baby_activities` is the one that really needs this —
 * it holds classes for every age despite the name, so slugging it produced "Baby
 * Activities" next to a robotics club for a fourteen-year-old.
 */
export const CATEGORY_LABEL: Record<string, string> = {
  neighborhoods: "Neighborhoods",
  schools: "Schools & preschools",
  worship: "Faith communities",
  clubs: "Clubs & leagues",
  parent_groups: "Parent groups",
  baby_activities: "Classes & activities",
  camps: "Camps",
  focus: "Topics",
};

/**
 * Why a caregiver nomination is being held. These are the stored reasons, and
 * each one is a sentence rather than a label because an admin about to release a
 * hold is deciding whether that reason still stands.
 */
export const HOLD_REASON: Record<string, string> = {
  hire_again_hesitant: "the family hesitated about using her again",
  hire_again_no: "the family would not use her again",
  private_note: "the family left a private note",
  under_18: "she may be under 18",
  duplicate_candidate: "she may already be here under another name",
};

/** Where a caregiver is on the consent ladder. */
/**
 * What kind of thing a contributed card is about — the `share_kind` enum.
 *
 * Four members and camp is deliberately not among them: a camp is a first-class
 * *taxonomy* category (§8.4/§15.3) and has never been a share kind. `lib/capture.ts`
 * already paid for that confusion once.
 */
export const CARD_KIND: Record<string, string> = {
  activity: "Activity or class",
  caregiver: "Caregiver",
  place: "Place",
  tip: "Tip",
  /* 9 Oct: the button became Services (doctors, specialists, party vendors),
     12 Oct renamed Specialists & Doctors; the sub-category says which (`SUBCATEGORY_LABEL`). */
  doctor: "Specialists & Doctors",
};

/**
 * Could a doctor a parent named be found (8 Oct) — `shares.provider_check`.
 *
 * **Three statuses, the client's own (21 Oct):** *Verified* — found in a
 * registry; *Found* — no registry record, but the open web names them (her
 * "B-tier"); *Not found* — neither. Both registry outcomes read Verified: the
 * NPPES NPI Registry, which is the live first step since 9 Oct, and the DCA
 * licence page that older records still carry. Several NPPES records naming the
 * doctor count as Verified too — the developer's call, kept on 21 Oct.
 *
 * Found is neutral, a fact rather than a verdict. Not found is gold — pending a
 * person's look — and never red: the client's own reason for sending every
 * doctor to the admin is that the check can miss. Admin-only: no parent reads
 * these.
 */
export const PROVIDER_CHECK: Record<
  string,
  { label: string; tone: "green" | "gold" | "neutral" }
> = {
  license: { label: "Verified", tone: "green" },
  npi: { label: "Verified", tone: "green" },
  web: { label: "Found", tone: "neutral" },
  not_found: { label: "Not found", tone: "gold" },
};

/**
 * How many requests a parent agreed to receive (P14, or SETTINGS / the SMS
 * question) — `people.monthly_contact_allowance` + `allowance_mode`.
 *
 * What they *chose*, not what the send layer currently applies: the governor
 * (8.4) can lower it, and that lowered number is on the "What they have earned"
 * tab. Null with `fixed` is the column default — a parent who has never been
 * asked, which is not the same as five and must not read as it.
 *
 * "3 a week" is `OPEN_WEEKLY_LIMIT`, written out because this file has no
 * runtime imports (test suites load it under plain Node); `test:onboarding`
 * pins the two together.
 */
export function allowanceLabel(a: {
  monthly_contact_allowance: number | null;
  allowance_mode: "fixed" | "as_relevant";
}): string {
  if (a.allowance_mode === "as_relevant") return "Up to 3 a week";
  if (a.monthly_contact_allowance === null) return "Not chosen";
  return `Up to ${a.monthly_contact_allowance} a month`;
}

/**
 * Where somebody stands on Founding, in the words the contributors list and
 * profile both use (27 Oct). They said **"Waiting on you"** / **"Founding
 * pending"** for every undecided row — almost the whole directory — when the
 * Founding queue lists only those who meet every requirement
 * (`meetsFoundingRequirements`, mirrored by `rewardStatus`: requirements met
 * and not yet decided reads `in_review`).
 *
 *  - `founding` → confirmed · `request_invite` → an admin said no;
 *  - undecided **and** meeting the requirements → `queued` (it is on the queue);
 *  - `pending_founding` otherwise → `asked`: they finished the flow and asked,
 *    and are not ready yet;
 *  - `none` otherwise → `none`: not in the Founding flow at all.
 */
export function foundingStanding(a: {
  founding_status: string;
  reward_status: string;
}): "confirmed" | "declined" | "queued" | "asked" | "none" {
  if (a.founding_status === "founding") return "confirmed";
  if (a.founding_status === "request_invite") return "declined";
  if (a.reward_status === "in_review") return "queued";
  return a.founding_status === "pending_founding" ? "asked" : "none";
}

/**
 * Where a caregiver's **self-registration** has got to — `caregiver_claims.status`.
 *
 * Deliberately not `CONSENT_STATE`, which is the caregiver *ladder* (mentioned →
 * invited → consented → …). That is a different vocabulary about a different
 * thing: the ladder says how visible somebody is, this says whether an admin has
 * matched their sign-up to a nomination yet. Reusing one for the other would put
 * "She said yes" on a claim nobody has looked at.
 */
export const CLAIM_STATUS: Record<string, string> = {
  pending: "Waiting to be matched",
  linked: "Matched to a nomination",
  declined: "Not matched",
};

export const CONSENT_STATE: Record<string, { label: string; meaning: string }> = {
  mentioned: {
    label: "Put forward by a family",
    meaning: "She does not know she is here. Nothing is visible to anyone.",
  },
  /**
   * ⚠ Not "Family sent the invite" (4 Oct): Pando cannot see a parent send
   * anything, so the old label claimed a fact nobody records, beside an Invite
   * line reading "not sent yet". Nor "signed up through her link": an admin
   * could set this by hand until 4 Oct, and a declined sign-up leaves it here,
   * and the audit log reads old rows through this label. What actually
   * happened with her link is the card's Invite line (`inviteState`).
   */
  invited: {
    label: "Invited",
    meaning: "Past being mentioned, not yet her own confirmed yes. Still invisible.",
  },
  consented: {
    label: "She said yes",
    meaning: "She agreed to be here. Whether families can see her is separate.",
  },
  declined: { label: "She said no", meaning: "She will never appear anywhere." },
  revoked: {
    label: "She changed her mind",
    meaning: "She withdrew. Everything about her is hidden again.",
  },
};

/**
 * Would you recommend it (R10). Stored as `yes` / `yes_with_caveats` /
 * `probably_not` / `no` — four words that mean four different amounts of
 * enthusiasm and read as almost the same thing when title-cased.
 */
export const RECOMMENDATION: Record<
  string,
  { label: string; tone: "green" | "gold" | "red" | "neutral" }
> = {
  yes: { label: "Would recommend", tone: "green" },
  yes_with_caveats: { label: "Yes, with a caveat", tone: "gold" },
  probably_not: { label: "Probably not", tone: "neutral" },
  no: { label: "Would not recommend", tone: "red" },
};

/**
 * How old the information is. The stored words are about the *record*; an admin
 * is asking "can I still put this in front of a parent", so the labels answer
 * that instead.
 */
export const FRESHNESS: Record<
  string,
  { label: string; tone: "green" | "gold" | "red" | "neutral"; meaning: string }
> = {
  fresh: {
    label: "Recent",
    tone: "green",
    meaning: "Somebody was there recently enough to be worth repeating.",
  },
  ageing: {
    label: "Getting old",
    tone: "gold",
    meaning: "Still usable, but worth a fresh voice on it before long.",
  },
  stale: {
    label: "Out of date",
    tone: "neutral",
    meaning: "Old enough that prices and staff have probably changed. Label it as old if it is used at all.",
  },
};

/**
 * D1 routing — what kind of question a parent asked, and therefore what Pando
 * already said back to them. The stored ids are the most jargon-heavy thing in
 * the admin, and this is the one column where the *consequence* matters more
 * than the name, so each carries what happened and what may happen next.
 */
export const DEMAND_SENSITIVITY: Record<
  string,
  {
    label: string;
    tone: "green" | "gold" | "red" | "neutral";
    /** What the parent saw. */
    said: string;
    /** What you may do with it. */
    allowed: string;
  }
> = {
  ordinary: {
    label: "An ordinary question",
    tone: "neutral",
    said: "Nothing special — it is a normal local question.",
    allowed: "Use it freely.",
  },
  peer_support: {
    label: "Wanted to feel less alone",
    tone: "gold",
    said: "Pando answered warmly, in the flow, straight away.",
    allowed: "Only stored because this parent said it was alright to keep.",
  },
  /**
   * Not "Health, legal or safety" — that is the name of the *category* a parent
   * taps, and the two columns sit side by side, so the same words in both said
   * nothing about what makes this row different. This label answers the
   * question the column is for: what did Pando do about it.
   */
  high_stakes: {
    label: "Needs a professional",
    tone: "red",
    said: "Professional resources were shown immediately — Pando does not answer these itself.",
    allowed: "Read it, and follow up properly if it needs it.",
  },
  named_allegation: {
    label: "A claim about someone",
    tone: "red",
    said: "Nothing. No resources, no reassurance — any reply reads as agreement before a person has looked.",
    allowed: "Read it and nothing else. Never quoted, never circulated, never part of what Pando knows.",
  },
};

/** Where a question has got to. Yours to track — nothing is sent to the parent. */
export const DEMAND_STATUS: Record<
  string,
  { label: string; tone: "green" | "gold" | "neutral" }
> = {
  open: { label: "Not looked at", tone: "gold" },
  matched: { label: "Found someone who could answer", tone: "neutral" },
  answered: { label: "Answered", tone: "green" },
  closed: { label: "Closed", tone: "neutral" },
};

/** The D1 categories a parent taps. Stored ids; these are the words they read. */
export const DEMAND_CATEGORY: Record<string, string> = {
  activities: "Classes & activities",
  camps: "Camps",
  preschools_schools: "Schools & preschools",
  nannies: "Nannies",
  babysitters: "Babysitters",
  childcare: "Childcare",
  working_parent_logistics: "Juggling work and childcare",
  returning_to_work: "Going back to work",
  the_emotional_side: "The emotional side",
  pediatric_health: "Children's health",
  health_legal_safety: "Health, legal or safety",
};

/** Would the *parent* act as a reference (R/C: the parent's own willingness). */
export const REFERENCE_WILLING: Record<string, string> = {
  yes: "Happy to be a reference",
  maybe: "Asks to be checked with first",
  no: "Would rather not",
};

/** What an audit row is about. The table names, said as things. */
export const AUDIT_RESOURCE: Record<string, string> = {
  person: "a contributor",
  share: "a place or class",
  place: "a place or class",
  share_contribution: "a recommendation",
  place_contribution: "a recommendation",
  caregiver: "a caregiver",
  answer: "a question texted to Pando",
  caregiver_nomination: "a caregiver someone put forward",
  caregiver_claim: "a caregiver's own sign-up",
  restricted_note: "a private note",
  demand_signal: "a question a parent asked",
  flag: "a flag",
  invite: "an invite link",
  market_option: "a tap-list option",
  consents: "the consent file",
  admin_user: "who can sign in",
  referral: "a referral",
  /* Every resource admin-write records (22 Oct audit); `test:wiring` pins the set. */
  blast: "a Network Ask",
  blast_response: "a reply to a Network Ask",
  pending_option: "a parent's own answer",
  affinity_weight: "a matching weight",
  matching_setting: "a matching setting",
  contributor_note: "a note on a contributor",
  person_relationship: "a connection between two parents",
  introduction: "an introduction",
  digest_edition: "a group's weekly digest",
  digest_item: "an item in a weekly digest",
  mcp_proposal: "a Pando MCP proposal",
  app_setting: "a setting",
  mcp_connection: "a Pando MCP connection",
  plugin_skill: "a skill in the Pando plugin",
  /* `plugin.commit` (lib/server/mcp/plugin-repo.ts) names the plugin, whatever the change was: a skill, an agent or a connector. */
  plugin: "the Pando plugin",
  digest_candidate: "a digest candidate",
  /* `profile.delete` (repo/parent-delete.ts) names the table, not the row. */
  people: "a parent's profile",
};

/**
 * What an admin actually did, for the audit log.
 *
 * Every one of these is an action name from `admin-write.ts`, and on that page
 * they were printed verbatim — `nomination.release_hold` in a badge. The audit
 * log is the one surface whose entire job is to be readable months later by
 * somebody reconstructing a decision, so it is the worst place for a dotted
 * identifier. Past tense throughout: this is a record of what happened, not a
 * button.
 */
export const AUDIT_ACTION: Record<string, string> = {
  "contribution.approve": "Added a recommendation to Pando",
  "contribution.reject": "Set a recommendation aside",
  "contribution.needs_detail": "Asked the parent for one more detail",
  "contribution.edit": "Corrected a field on a recommendation",
  "share.answer_ready": "Marked a record good enough to answer with",
  "share.rename": "Renamed a record",
  "caregiver.consent": "Recorded a caregiver's answer about being listed",
  "caregiver.visibility": "Changed who can see a caregiver",
  "caregiver.merge": "Merged two records for the same caregiver",
  "nomination.approve": "Accepted a caregiver a family put forward",
  "nomination.reject": "Declined a caregiver a family put forward",
  "nomination.hold": "Held a caregiver for review",
  "nomination.release_hold": "Released a caregiver from hold",
  "claim.link": "Matched a caregiver's own sign-up to a family's nomination",
  "claim.decline": "Declined a caregiver's own sign-up",
  "claim.delete": "Deleted a caregiver's profile at their request",
  "founding.approve": "Confirmed a founding parent",
  /* The stored action keeps its name (an enum with a CHECK behind it); what
     an admin reads is what the decision now means. */
  "founding.request_invite": "Decided a parent is not Founding",
  "founding.reopen": "Put a parent back in the Founding queue",
  "contributor.note": "Left a note on a contributor",
  "referral.link": "Credited a referral",
  "referral.void": "Removed a referral",
  "demand.status": "Moved a parent's question along",
  "demand.mark_reviewed": "Marked a parent's question as read",
  "flag.resolve": "Read a flag and cleared it",
  "flag.escalate": "Raised a flag as needing attention today",
  "invite.create": "Made an invite link",
  "invite.retire": "Stopped sharing an invite link",
  "invite.restore": "Started sharing an invite link again",
  "option.promote": "Added a parent's own answer to the tap lists",
  "option.reject": "Declined a parent's own answer",
  "option.retire": "Retired a tap-list option",
  /* Every allowlisted action has its sentence (22 Oct audit: these 29 read as
     raw ids); `test:wiring` pins that the set stays complete. */
  "share.retire": "Took a record out of answers",
  "share.keep": "Kept a record in answers",
  "answer.approve": "Approved an answer to send",
  "answer.send": "Sent an answer",
  "answer.reject": "Decided not to send an answer",
  "answer.edit": "Edited an answer before it went",
  "blast.create": "Recorded a Network Ask",
  "blast.send": "Sent a Network Ask to parents",
  "blast.deliver": "Texted the approved replies to the parent who asked",
  "blast.release": "Released a Network Ask a person had to check",
  "blast.fulfil": "Marked a Network Ask answered",
  "blast_response.rate": "Rated a reply to a Network Ask",
  "blast_response.approve": "Approved a reply to a Network Ask",
  "blast_response.reject": "Set aside a reply to a Network Ask",
  "matching.weight": "Changed a matching weight",
  "matching.relevance_step": "Changed how much context counts in matching",
  "contributor.reward_paid": "Recorded a thank-you as paid",
  "person.link": "Connected two parents",
  "person.unlink": "Removed a connection between two parents",
  "person.reset": "Reset a profile: erased the person and everything they shared",
  "intro.approve": "Approved an introduction",
  "intro.reject": "Did not take an introduction forward",
  "intro.contacted": "Contacted a parent about an introduction",
  "intro.connected": "Recorded an introduction as connected",
  "intro.declined": "Recorded that the other parent said no",
  "digest.approve": "Approved a group's weekly digest",
  "digest.unapprove": "Took back the approval of a group's weekly digest",
  "digest_item.remove": "Took an item out of a weekly digest",
  "digest_item.restore": "Put an item back into a weekly digest",
  "proposal.approve": "Applied a Pando MCP proposal",
  "proposal.reject": "Rejected a Pando MCP proposal",
  "mcp.switch": "Switched Pando MCP on or off",
  "mcp.revoke": "Ended a Pando MCP connection",
  "digest_candidate.remove": "Took an event out of the weekly digest's candidates",
  "budget.set": "Set the monthly SMS and AI budgets",
  /* Written by lib/server/mcp/plugin-repo.ts, not admin-write: skill.save until 23 Nov, then plugin.commit. */
  "skill.save": "Saved a skill into the Pando plugin",
  "plugin.commit": "Committed a change to the Pando plugin",
  "digest.prepare_for": "Prepared a weekly digest for one number (test)",
  "digest.send_to": "Sent a weekly digest to one number (test)",
  /* Written outside admin-write (26 Oct): repo/admin-users.ts and
     repo/parent-delete.ts. The second's actor is 'parent' — the parent did it. */
  "admin.password": "Changed their own admin password",
  "profile.delete": "Deleted their profile",
  /**
   * Not a write. `/api/admin/query` logs this for the two reads that are events
   * in themselves: opening a restricted note, and exporting the consent file.
   *
   * It must stay generic. Labelling it "Downloaded the consent file" was wrong
   * on sight the first time the log was read for real — the same action, on a
   * private note, then claimed a consent export had happened. **What** was read
   * is the next column's job; this one only says that it was.
   */
  read: "Opened and read it",
};

/**
 * The `before`/`after` keys in an audit row, where they are worth naming. Most
 * fall through to `sentence()`, which turns `review_status` into "Review status"
 * and is good enough; these are the ones where it isn't.
 */
export const AUDIT_FIELD: Record<string, string> = {
  option_value: "Stored as",
  consent_status: "Consent",
  review_status: "Review",
  founding: "Founding",
  answer_ready: "Good enough to answer with",
  needs_detail_note: "Question asked",
  requires_human_review: "Needs a person",
  weak_starter_password: "Starter password still in place",
  /* Matching writes (26 Oct). `value` is only ever the context step's number. */
  affinity_type: "Kind of connection",
  value: "Context step",
};

/**
 * What kind of connection an affiliation is, for the per-affiliation privacy
 * card. The stored words are the graph's (`social_group`, `faith_community`);
 * these are what a parent would call them.
 */
export const AFFILIATION_KIND: Record<string, string> = {
  school: "school or preschool",
  activity: "class, activity or camp",
  social_group: "club or group",
  faith_community: "faith community",
  neighborhood: "neighborhood",
  age_range: "children of a similar age",
};

/**
 * A readable fallback for an id nothing above names.
 *
 * Deliberately not `slugLabel`, which title-cases every word and produces
 * "Possible Named Person" — a phrase no person would say out loud. One capital,
 * spaces for underscores.
 */
export function sentence(value: string): string {
  const words = value.replace(/[-_]/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Why one contributor came out where they did (6.7).
 *
 * The scorer's `reasons` carry stored ids — `social_group`,
 * `adjacent_neighborhood`, `age_range_near`, `relevance:tenure` — and the
 * harness exists to be *argued with*, which nobody can do against a column of
 * slugs. Same rule as everything else here: the words live in one file, and no
 * page writes its own.
 *
 * `age_range_near` is its own entry rather than a variant of `age_range`,
 * because "nearly the same stage" is the thing a reader most needs to see
 * distinguished — it is worth half, and a shared label would hide that.
 */
const MATCH_REASON: Record<string, string> = {
  school: "Same school",
  activity: "Same class or activity",
  faith_community: "Same faith community",
  neighborhood: "Same area",
  adjacent_neighborhood: "Next-door area",
  social_group: "Same club or group",
  age_range: "Children the same stage",
  age_range_near: "Children a stage apart",
};

const RELEVANCE_DIMENSION: Record<string, string> = {
  budget: "Similar spending posture",
  logistics: "Similar practical constraints",
  family_setup: "Similar family setup",
  childcare: "Similar childcare setup",
  tenure: "Here about as long",
  trust_circle: "Wants the same kind of match",
};

/** One reason from a match score → the sentence an admin reads. */
export function matchReason(kind: string): string {
  if (kind.startsWith("relevance:")) {
    const dimension = kind.slice("relevance:".length);
    return RELEVANCE_DIMENSION[dimension] ?? sentence(dimension);
  }
  return MATCH_REASON[kind] ?? sentence(kind);
}

/**
 * The kinds of match whose *value* is the interesting fact.
 *
 * "Same school" is a category; "Chandler School" is the thing a reader can
 * agree or disagree with — and 6.7 exists to be argued with. Age bands and
 * relevance dimensions are deliberately absent: their labels already say
 * everything the value would ("Children the same stage" and `grade+tween`
 * carry the same information, one of them readably).
 */
const NAMED_MATCH_KINDS = new Set([
  "school",
  "activity",
  "faith_community",
  "social_group",
  "neighborhood",
  "adjacent_neighborhood",
]);

/**
 * *Which* school, class, club or area a match was on — or null when naming it
 * would add nothing.
 *
 * Title-cased rather than run through `sentence`, because these are proper
 * nouns: "Chandler School", not "Chandler school".
 */
export function matchReasonValue(kind: string, value: string): string | null {
  if (!NAMED_MATCH_KINDS.has(kind)) return null;
  const words = value.replace(/[-_]/g, " ").trim();
  if (words === "") return null;
  return words.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * A consent scope → what the person actually agreed to.
 *
 * `/admin/consents` is the A2P §3.3 defence file, and it had been printing these
 * through `slugLabel`, which title-cases the stored id: "Sms", "Follow up",
 * "Caregiver introduction" — and, once the recurring opt-in landed, **"Sms
 * recurring"**, which is the jargon-with-capitals failure this file exists to
 * end. A file that answers a TCPA complaint has to say which permission a row
 * is, in words, and the two SMS-shaped scopes are the pair most worth telling
 * apart: one authorises texting the number at all, the other the recurring
 * SMS/RCS volume the parent chose.
 */
const CONSENT_SCOPE: Record<string, string> = {
  sms: "Texting this number (taken at the phone field)",
  sms_recurring: "Recurring SMS & RCS (taken with the participation level)",
  follow_up: "Follow-ups about what they shared",
  blast: "Questions from other parents",
  listening_ear: "Answering a stranger's hard question",
  pilot_launch: "A text when the pilot opens (taken at /join)",
  digest: "The weekly digest (taken at /join, or DIGEST by text)",
  reference: "Being a reference for a caregiver",
  caregiver_profile: "Caregiver: Pando may keep my profile",
  caregiver_listing: "Caregiver: may appear in an answer",
  caregiver_introduction: "Caregiver: may be introduced to a family",
  caregiver_reference: "Caregiver: a former family may vouch for me",
};

export function consentScopeLabel(scope: string): string {
  return CONSENT_SCOPE[scope] ?? sentence(scope);
}

/** An `affinity_weights` row → what that weight is for. */
export function affinityLabel(type: string): string {
  return MATCH_REASON[type] ?? sentence(type);
}

/**
 * 5.8 — why an answer is waiting.
 *
 * The distinction the reviewer needs is between "held because everything is" and
 * "held because of what is in it", so the words carry it: the blanket pilot rule
 * reads as a routine, the specific ones read as a reason.
 */
const ANSWER_HOLD_REASON: Record<string, string> = {
  pilot_review_all: "Routine — every answer is read",
  not_held: "Sent without review — nothing needed a person",
  sensitive: "Health, legal or safety",
  caregiver: "Mentions a caregiver",
  public_only: "No parent behind it",
  low_evidence: "Thin — one record or none",
  generator_asked: "Pando asked for a person",
};

export function holdReasonLabel(reason: string): string {
  return ANSWER_HOLD_REASON[reason] ?? sentence(reason);
}

/**
 * 14.3 — the kind of Network Ask, as an admin reads it. One kind since 21 Oct,
 * stored as `targeted`; the three older ids only describe old rows. The words
 * are here rather than imported because this module is importable from
 * anywhere; `npm run test:blast` asserts the current one matches
 * `TIERS[GENERAL_TIER].label`.
 */
export const BLAST_TIER: Record<string, string> = {
  /* One kind (22 Oct). The stored id is still "targeted" — lib/blast-tiers.ts. */
  targeted: "Network Ask",
  /* Old rows only. */
  passive: "Network Ask",
  board: "Network Ask",
  last_minute: "Network Ask",
};

/**
 * How two parents are connected (`person_relationships.relationship`). The
 * invite answer's words (`lib/inviter-relationship.ts`), and `connected` —
 * the one general kind an admin records (22 Oct).
 */
export const RELATIONSHIP: Record<string, string> = {
  connected: "Connected",
  family: "Family",
  close_friend: "Close friend",
  friend: "Friend",
  neighbor: "Neighbor",
  colleague: "Colleague",
  parent_group: "Parent group",
  school_parent: "Kids at the same school or daycare",
  other: "Something else",
};

/**
 * Deep dives and introductions, as an admin reads them (22 Oct): the words and
 * the badge tone in one place, as every other stored id on this surface.
 */
/** A digest edition, one group's search for one Saturday (12 Nov, `/admin/digests`). */
export const DIGEST_EDITION_STATUS: Record<string, { label: string; tone: "green" | "gold" | "neutral" | "muted" | "red" }> = {
  ready: { label: "Found", tone: "green" },
  empty: { label: "Nothing found", tone: "muted" },
  failed: { label: "Search failed", tone: "red" },
};

/** What a digest item is, as the agent filed it. */
export const DIGEST_ITEM_KIND: Record<string, string> = {
  event: "Event",
  camp: "Camp",
  class: "Class",
  opportunity: "Opportunity",
};

export const DEEP_DIVE_STATUS: Record<string, { label: string; tone: "green" | "gold" | "neutral" | "muted" }> = {
  offered: { label: "Offered", tone: "neutral" },
  awaiting_topic: { label: "Asked what about", tone: "gold" },
  generating: { label: "Being built", tone: "gold" },
  sent: { label: "Sent", tone: "green" },
  failed: { label: "Not built", tone: "muted" },
  unsupported: { label: "Not covered", tone: "muted" },
};

/** The words are `lib/introductions.ts` INTRO_STATUS_LABEL's; `test:intro` pins that they match. */
export const INTRO_STATUS: Record<string, { label: string; tone: "green" | "gold" | "neutral" | "muted" }> = {
  offered: { label: "Offered, no reply", tone: "muted" },
  requested: { label: "Asked for an introduction", tone: "gold" },
  approved: { label: "Approved: contact a parent", tone: "gold" },
  contacted: { label: "Waiting on the other parent", tone: "neutral" },
  connected: { label: "Connected", tone: "green" },
  declined: { label: "The other parent said no", tone: "muted" },
  rejected: { label: "Not taken forward", tone: "muted" },
};

/** When a parent last went — R6's answer, as a short clause beside their name. */
export const LAST_THERE: Record<string, string> = {
  current: "goes there now",
  recent: "went recently",
  over_year: "over a year ago",
  unsure: "not sure when",
};

/** The state of the question. */
export const BLAST_STATUS: Record<
  string,
  { label: string; tone: "green" | "gold" | "red" | "neutral" | "muted" }
> = {
  draft: { label: "Not sent yet", tone: "neutral" },
  pending_review: { label: "Waiting for you to read it", tone: "gold" },
  active: { label: "Out with parents", tone: "green" },
  fulfilled: { label: "Answered", tone: "green" },
  expired: { label: "Window closed", tone: "red" },
  /* Old rows only. */
  refunded: { label: "Answered", tone: "muted" },
  cancelled: { label: "Cancelled", tone: "muted" },
};

/**
 * Why a contributor was not asked, from `selectPool`'s own reasons.
 *
 * Every one of these is the system working rather than a fault, which is why
 * they read as facts about the contributor's agreement rather than as errors.
 */
export const POOL_HELD_REASON: Record<string, string> = {
  monthly_cap: "Already at their monthly limit",
  weekly_cap: "Already at their weekly limit",
  too_soon: "Asked in the last 48 hours",
  ping_this_month: "Already had a freshness ping this month",
  ping_same_day_as_blast: "Already asked something today",
  opted_out: "Asked Pando to stop texting",
  /* selectPool's own word (repo/blast.ts) for a match its eligibility read
     dropped: texted STOP, a test profile, or a removed number (27 Oct). */
  opted_out_or_test: "Texted STOP, or a test profile",
  no_phone: "No number on record",
  counters_unavailable: "Their limits could not be read — refused rather than guessed",
  unknown_person: "No profile to check limits against",
};

export function poolHeldReason(reason: string): string {
  return POOL_HELD_REASON[reason] ?? sentence(reason);
}

/**
 * What a message was, from `message_log.template` (25 Sep).
 *
 * `/admin/conversations` printed these through `slugLabel`, so an admin read
 * "Capture Named Person Redirect" and "Thanks Prompt" — the stored id with
 * capitals, which is the 19 Aug fault this file exists to end. Said as what
 * happened rather than as what the code calls it. An id missing here falls
 * back to a readable sentence rather than to nothing.
 */
export const MESSAGE_LABEL: Record<string, string> = {
  // Inbound — what the parent's text was read as.
  help: "Texted HELP",
  opt_out: "Texted STOP",
  opt_in: "Texted START",
  pass: "Passed on an Ask",
  delete: "Texted DELETE",
  // Answers.
  answer: "Answer, sent by an admin",
  answer_sent: "Answer, sent automatically",
  answer_queued: "Told an answer is on its way",
  answer_high_stakes: "Pointed to professional help",
  answer_allegation: "Told a person will read it",
  blast_answers: "Answers from other parents",
  /* 27 Oct — every template the send paths use has words (test:admin-wiring). */
  answer_deep_offer: "Answer, with a deep-dive offer",
  answer_intro_offer: "Answer, with an introduction offer",
  /* 11 Dec — the conversational agent (behind app_settings.pando_agent). */
  agent_reply: "Answer from the agent",
  agent_reply_ask_offer: "Answer from the agent, offering to ask parents",
  opener: "Answered a hello",
  who_reply: "Said who Pando is",
  deep_dive_nothing: "Said what DEEP is",
  // Onboarding and conversation.
  clarify_child_age: "Asked the child's age",
  clarify_neighborhood: "Asked where they live",
  clarify_first_name: "Asked their first name",
  clarify_participation: "Asked how often they may be asked",
  clarification_saved: "Thanked for an answer",
  weekly_digest: "Sent the weekly digest",
  weekly_digest_ask: "Asked which digest items they'd like a reminder for",
  digest_pick_set: "Set or took off reminders for the digest items they picked",
  digest_details: "Sent the details of a digest item they picked, with the reminder Yes / No",
  digest_reminder_no: "Said no to a digest item's reminder",
  ask_for_whom: "Asked whether a request is for them or for a child",
  ask_where: "Asked where a request is for",
  digest_pick_range: "Told them which numbers the digest had",
  digest_pick_off: "Told them their digest is off, so no reminder",
  digest_reminder_set: "Answered their reminder yes or no",
  digest_reminder: "Reminded them of a picked event, on the day",
  digest_feedback_ask: "Asked how a picked event was",
  digest_feedback_thanks: "Thanked them for their feedback on an event",
  digest_on: "Turned the weekly digest on",
  digest_off: "Turned the weekly digest off",
  voice_confirm: "Read back a voice note",
  voice_unreadable: "Could not hear a voice note",
  voice_rejected: "Voice note heard wrong: asked to type",
  image_confirm: "Read back a picture",
  image_unreadable: "Could not read a picture",
  image_rejected: "Picture read wrong: asked to type",
  file_confirm: "Read back a file",
  file_unreadable: "Could not read a file",
  file_rejected: "File read wrong: asked to type",
  ask_detail: "Asked what they meant",
  unclear_handover: "Handed to a person",
  small_talk: "Said what Pando is for",
  welcome: "Welcome text after opting in",
  thanks_reply: "Said you're welcome",
  share_invite: "Sent the link to share",
  settings_menu: "Sent the settings menu",
  settings_confirmed: "Confirmed a settings change",
  // Network Asks.
  blast_request: "Asked to help another parent",
  blast_reply_saved: "Thanked for an Ask reply",
  blast_reply_declined: "Thanked for saying they could not help with an Ask",
  ask_started: "Told the network is being asked",
  ask_not_started: "Told the network could not be asked",
  // Deep dives.
  deep_dive_started: "Deep dive: started",
  deep_dive_topic: "Deep dive: asked what to look into",
  deep_dive_busy: "Deep dive: one is already being built",
  deep_dive_in_flight: "Deep dive: already under way",
  deep_dive_cancelled: "Deep dive: cancelled",
  deep_dive_unsupported: "Deep dive: not for this subject",
  deep_dive_report: "Deep dive report",
  deep_dive_failed: "Deep dive: could not be finished",
  // Introductions.
  intro_requested: "Told their introduction request was taken",
  intro_already: "Told the introduction is already asked for",
  intro_nothing: "Told there is nobody to introduce yet",
  // Freshness and thanks.
  freshness_ping: "Asked if a record still holds",
  freshness_reply_saved: "Thanked for a freshness reply",
  ping_not_sure: "Thanked for a freshness reply it could not judge",
  thanks_prompt: "Asked if an answer helped",
  helped_reply_saved: "Thanked for saying if it helped",
  thanks: "Thanked for a recommendation",
  // Adding a recommendation by text.
  capture_name: "Adding by text: asked the name",
  capture_kind: "Adding by text: asked the kind",
  capture_firsthand: "Adding by text: asked if firsthand",
  capture_recommend: "Adding by text: asked if they'd recommend",
  capture_detail: "Adding by text: asked for a note",
  capture_saved: "Adding by text: saved",
  capture_cancelled: "Adding by text: stopped",
  capture_caregiver_redirect: "Sent to the web form for a caregiver",
  capture_named_person_redirect: "Sent to the web form for a person",
  // Caregivers.
  caregiver_invite: "Caregiver invite",
  caregiver_delete_none: "Nothing to delete",
  verification: "Verification code",
  // Deleting a profile by text.
  profile_deleted: "Profile deleted",
  profile_delete_none: "Nothing to delete",
  profile_delete_failed: "Deleting the profile failed",
};

export function messageLabel(
  template: string | null,
  category?: string | null,
  direction?: "in" | "out",
): string {
  if (template) return MESSAGE_LABEL[template] ?? sentence(template);
  /* An ordinary inbound text has no template, only the category it was filed
     under for the governor — which read "They wrote · Outreach" (27 Oct). */
  if (direction === "in") return "A text";
  return category ? sentence(category) : "Message";
}

/* ── A caregiver's three states (4 Oct) ─────────────────────────────────────── */

/**
 * The client: *"Separate these into three explicit states — nomination, invite,
 * caregiver consent."* One status had been carrying all three, so a card could
 * read "Family sent the invite" beside "Invite: not sent yet". Each of these
 * reads one fact and nothing else.
 */
type StateLabel = { label: string; tone: "green" | "gold" | "red" | "neutral" };

/** What Pando decided about the parent's recommendation. */
export function nominationState(status: string, held: boolean): StateLabel {
  /* A decision outranks the hold: `hold_when_hesitant` keeps a hesitant or
     "no" nomination held for ever, including after an admin rejects it. */
  if (status === "rejected") return { label: "Not used", tone: "neutral" };
  if (status === "approved") return { label: "Approved", tone: "green" };
  if (held) return { label: "Held", tone: "gold" };
  if (status === "needs_detail") return { label: "Held for a detail", tone: "gold" };
  return { label: "Received", tone: "gold" };
}

/**
 * Where the invite has got to.
 *
 * ⚠ There is no "sent on [date]" and there cannot be: the parent sends the
 * message themselves and Pando never sees it (invariant 13). What is knowable is
 * whether there is a link to send and whether she used it.
 */
export function inviteState(row: {
  has_invite_link: boolean;
  claim_status: "pending" | "linked" | "declined" | null;
  consent_status: string;
}): StateLabel {
  if (row.consent_status === "declined") return { label: "Declined", tone: "red" };
  if (row.claim_status === "linked") return { label: "Accepted — she signed up", tone: "green" };
  if (row.claim_status === "pending")
    return { label: "She signed up — confirm it is her", tone: "gold" };
  if (row.claim_status === "declined") return { label: "Sign-up was not her", tone: "neutral" };
  /* Her yes reached Pando another way (recorded by an admin), or she deleted
     her sign-up: "not used yet" beside "Obtained" or "Withdrawn" would argue
     with the consent line. */
  if (row.consent_status === "consented" || row.consent_status === "revoked")
    return { label: "No sign-up through her link", tone: "neutral" };
  if (row.has_invite_link) return { label: "With the parent — not used yet", tone: "neutral" };
  return { label: "No invite link", tone: "neutral" };
}

/** Whether she herself agreed. Only her own yes moves this. */
export const CAREGIVER_CONSENT: Record<string, StateLabel> = {
  mentioned: { label: "Not yet", tone: "neutral" },
  invited: { label: "Not yet", tone: "gold" },
  consented: { label: "Obtained", tone: "green" },
  declined: { label: "Declined", tone: "red" },
  revoked: { label: "Withdrawn", tone: "red" },
};

/* ── A contribution's one status (5 Oct) ────────────────────────────────────── */

/**
 * The client: *"Qualifies · Needs follow-up · Too thin / unusable."* The rule is
 * `lib/contribution-quality.ts`; these are only its words. "Too thin" is neutral
 * rather than red: `alert` means owed a person today, and a name with nothing
 * behind it is not that.
 */
export const QUALITY_STATUS: Record<
  "qualifies" | "needs_follow_up" | "too_thin",
  { label: string; tone: "green" | "gold" | "neutral" }
> = {
  qualifies: { label: "Qualifies", tone: "green" },
  needs_follow_up: { label: "Needs follow-up", tone: "gold" },
  too_thin: { label: "Too thin / unusable", tone: "neutral" },
};

/* ── Why a Pando MCP call did not answer (24 Nov, drizzle/0080) ─────────────── */

/** The admin's words for `mcp_calls.reason` (lib/mcp/call-reasons.ts); null is a call logged before 0080. */
export const MCP_CALL_REASON: Record<import("@/lib/mcp/call-reasons").McpCallReason, string> = {
  deadline: "Took over 30 seconds",
  database_unreachable: "Database didn't answer",
  query_timeout: "Query ran out of time",
  database_error: "Database error",
  outside_service: "Outside service didn't answer",
  unexpected: "Unexpected error",
  read_only: "Read-only connection",
  rule: "Refused by Pando's rules",
  switched_off: "Switched off in the admin",
  off_on_server: "Off on the server",
};
export const mcpCallReasonLabel = (reason: string | null): string =>
  reason === null ? "Reason not kept" : (MCP_CALL_REASON as Record<string, string>)[reason] ?? reason;
