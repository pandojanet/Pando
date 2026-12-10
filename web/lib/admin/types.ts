import type { ProviderCheck } from "@/lib/provider-check";
import type { AdminActionName } from "./action-names";
/**
 * Shapes the admin pages read and write. These are the contract for the two
 * endpoints (`/api/admin/query` and `/api/admin/action`) — one switch on
 * `resource`, one on `action`, rather than a dozen routes.
 *
 * Every field here mirrors a column in `supabase/migrations/0001_schema.sql` or one
 * of the views in `0002_views.sql`, so a page never reshapes data it was given and a
 * workflow never has to invent a name. When the schema changes, this file changes in
 * the same commit.
 */

export type AdminResource =
  | "overview"
  | "proposals"
  | "mcp"
  | "mcp_call"
  | "contributors"
  | "contributor"
  | "contributions"
  | "caregivers"
  | "caregiver_claims"
  | "restricted_note"
  | "duplicates"
  | "options"
  | "flags"
  | "demand"
  | "demand_places"
  | "founding"
  | "invites"
  | "consents"
  | "matching"
  | "blast_responses"
  | "blasts"
  | "blast_pool"
  | "answers"
  | "delivery"
  | "conversations"
  | "conversation"
  | "freshness"
  | "standing"
  | "impact"
  | "deep_dives"
  | "digests"
  | "introductions"
  | "audit";

/**
 * 6.7 — the matching harness.
 *
 * The estimate's reason for it, verbatim: "so matching quality can be validated
 * before any live outreach … the cheap way to de-risk matching early without
 * building a consumer web channel". So the shape is built for *reading a
 * ranking*, not for acting on one — its only writes are the weights and the
 * context step, and there is deliberately no way to send anything from this page.
 */
export interface MatchCandidateRow {
  person_id: string;
  name: string | null;
  neighborhood: string | null;
  phone: string | null;
  score: number;
  affinity: number;
  relevance: number;
  /** Every contribution to the score, so a ranking can be argued with. */
  reasons: Array<{ kind: string; value: string; points: number }>;
  approved_contributions: number;
}

export interface MatchingResult {
  /** Null when the id was not a person, or when there is no database. */
  asker: {
    person_id: string;
    name: string | null;
    neighborhood: string | null;
    child_birth_years: number[];
    edges: number;
    relevance: number;
  } | null;
  /** Who could be asked, best first. */
  ranked: MatchCandidateRow[];
  /** 6.6 — reported rather than left to be inferred from a short list. */
  cold: boolean;
  wanted: number;
  found: number;
  /**
   * The weights the run used, from `affinity_weights` at query time.
   *
   * On screen on purpose, and since 2 Sep **editable there** (see
   * `matching.weight`): the harness exists to answer "did my weight change do
   * anything", which needs the page to say what it scored with *and* to be
   * where the change is made. Returned even with no asker chosen, because the
   * coefficients are configuration rather than a property of one run.
   */
  weights: Array<{ affinity_type: string; weight: number }>;
  /**
   * What one matching life-relevance value is worth — the context step.
   *
   * ⚠ **Editable since 8 Sep, on the client's instruction**, which reverses the
   * 2 Sep decision that it is "set in code" and shown only so the badges add
   * up. That decision's reason was sound, and it is what made this a migration
   * rather than a field: a control must not claim a state nothing maintains, so
   * the number moved into `matching_settings` before the input appeared.
   *
   * Null when the row is missing — a deployment that has not run `0036`. The
   * scorer then uses `RELEVANCE_STEP` and the page says so, rather than showing
   * an editable value nothing reads.
   */
  relevance_step: number | null;
  /** Contributors to choose between, so the page needs no second request. */
  people: Array<{ person_id: string; name: string | null; neighborhood: string | null }>;
}

/**
 * 7.6 — a blast response waiting to be read.
 *
 * The reply, who wrote it, what was asked, and — the part that matters most —
 * **records it might already be about**. 7.9 asks for "likely-duplicate
 * candidates surfaced so it can be merged as a validation instead of creating a
 * second copy of the same place", and a merge that is one click harder than
 * creating is a merge that stops happening.
 */
export interface BlastResponseRow {
  blast_id: string;
  person_id: string;
  /** What the parent asked, so the reply can be judged against it. */
  question: string;
  tier: string;
  category: string | null;
  neighborhood: string | null;
  responder: string | null;
  responder_phone: string | null;
  /** How many approved contributions they already have — a track record. */
  responder_contributions: number;
  response_text: string;
  responded_at: string | null;
  quality: number | null;
  review_status: string;
  /** Existing shares this reply might be about, best guess first. */
  merge_candidates: Array<{
    share_id: string;
    name: string;
    kind: string;
    firsthand_count: number;
  }>;
}

/** 14.2 — one answer waiting for a person. */
export interface AnswerRow {
  id: string;
  question: string;
  answer_text: string;
  /** Why it is in the queue — the specific rule, not "because everything is". */
  hold_reason: string;
  /** The trust labels it carries, so the reviewer checks the claim not the prose. */
  labels: string[];
  public_only: boolean;
  next_step: string;
  status: string;
  asker: string | null;
  asker_phone: string | null;
  /** Null for a cold inbound — 5.9's subject, and they still get an answer. */
  known_person: boolean;
  /**
   * Other answers **still waiting** that were composed for the same number and
   * the same question. Zero on anything already decided.
   *
   * The pipeline composes one answer per inbound message, so one question read
   * twice queues twice — which is not hypothetical: the 4 Sep Slack retry left
   * eight of nine pending answers as two questions queued four times each, and
   * nothing on the card said so. Approving each in turn texts one parent the
   * same message four times.
   */
  duplicates: number;
  /**
   * A Deep Dive report (26 Oct): a `deep_dives` row points at this answer
   * (`deep_dives.answer_id`). Its `labels` are empty by construction, so the
   * card says what it is rather than "Claims: nothing". Optional for the sample.
   */
  deep_dive?: boolean;
  created_at: string;
  sent_at: string | null;
}

/**
 * 12.5 — delivery health.
 *
 * The estimate asks for "a daily delivery-rate check surfacing anything below
 * 95%, and an admin view of delivery health". This is that view's payload:
 * the rate, what is still in flight, and the carrier errors that carry an
 * action rather than a number.
 */
export interface DeliveryHealthRow {
  /** False with no database — the page then says so rather than showing 0%. */
  configured: boolean;
  /**
   * Messages are going to the Slack test channel, not to phones.
   *
   * The single most important thing a page about delivery can say, and it said
   * nothing: with the relay on, a 100% delivery rate means every message
   * reached a Slack channel. It also changes what "quiet hours" means — the
   * window is enforced against phones and not against a channel that wakes
   * nobody — which is why `/admin/blasts` reads the same flag.
   */
  relay: boolean;
  window_days: number;
  /** Null when nothing has settled yet: 0 out of 0 is not a failure. */
  rate: number | null;
  below_floor: boolean;
  /** Of the messages old enough to have reported, the share that did. */
  coverage: number | null;
  /** Too few of them reported for the rate to read as an all-clear. */
  thin_sample: boolean;
  settled: number;
  delivered: number;
  /** Accepted under a day ago and not yet reported on. Neither a success nor a failure. */
  in_flight: number;
  /** A day or more with no final status: the report never came back. */
  unreported: number;
  alerts: Array<{
    code: number;
    count: number;
    severity: "alert" | "warn";
    title: string;
    action: string;
  }>;
}

/** Where a record came from. A parent-trust label is only ever allowed on the first. */
export type Provenance = "parent_submitted" | "admin_entered" | "migrated";

/** `review_status` in the database. "needs_detail" is a kind follow-up, not a reject. */
export type ReviewStatus =
  | "pending_review"
  | "needs_detail"
  | "approved"
  | "rejected";

/**
 * The caregiver visibility ladder (2C). It only ever increases, and only by the
 * caregiver's own action — a parent's nomination reaches `invited` and no further.
 */
export type ConsentStatus =
  | "mentioned"
  | "invited"
  | "consented"
  | "declined"
  | "revoked";

export type FoundingStatus =
  | "none"
  | "pending_founding"
  | "founding"
  | "request_invite";

export interface Overview {
  contributors: { total: number; completed: number; with_two_plus: number };
  submissions: { activities: number; caregivers: number; places: number; tips: number; doctors: number };
  consent: { follow_up_opt_in: number; reference_willing: number };
  /** The ladder, not a contact funnel — Pando never contacts a nominee. */
  caregivers: {
    mentioned: number;
    invited: number;
    consented: number;
    declined: number;
  };
  quality: {
    low_confidence: number;
    open_flags: number;
    pending_options: number;
    /** Caregiver cards a human has to read before they can be used at all. */
    review_holds: number;
    /**
     * Contributions still waiting on a first decision. Distinct from
     * `low_confidence`, which is about *which* of them to read first — this is the
     * size of the queue, and it is what the sidebar counts.
     */
    pending_contributions: number;
    /**
     * Open flags at `escalation` severity — the subset owed a person today, as
     * opposed to the `note`-severity ones that are simply a reading order.
     *
     * Separate from `open_flags` because the sidebar paints one badge red, and a
     * low-confidence note turning the section red would make red mean "there are
     * flags", which is what the count already says.
     */
    escalations: number;
    /** 2C — caregivers who registered themselves and are waiting to be matched. */
    pending_claims: number;
    /**
     * 14.9 — records a contributor withdrew, awaiting a retire-or-keep call.
     *
     * A **subset of `open_flags`**, so the two sidebar badges overlap on
     * purpose — exactly as the flags row and the escalation row already do. What
     * would have been wrong is leaving these countable only in the flags total,
     * where "resolve" means "I have read this" and leaves the record answering.
     */
    withdrawn_records: number;
  };
  founding: { pending: number; approved: number };
  /**
   * The client's reward gate, which is deliberately *not* the Founding one. On the
   * kickoff call: "I'm only going to pay them if they give me seed information…
   * the minimum should be one activity or one caregiver." Founding needs two
   * approved contributions; this needs one. `none` is the number that call asked
   * for by name — parents who arrived and left nothing.
   */
  /**
   * The three readings of the Founding decision (16 Sep).
   *
   * ⚠ Renamed from `eligible`/`started`/`none`, because the meaning moved:
   * those described a rule the app computed, these describe where somebody
   * is relative to a decision a person takes in the Founding queue.
   */
  reward: { approved: number; in_review: number; not_met: number };
  /** Open D1 questions, split by what Pando said back. */
  demand: {
    ordinary: number;
    peer_support: number;
    high_stakes: number;
    /** Claims about a named person. Human review only, never circulated. */
    named_allegation: number;
  };
  /**
   * 14.3 — the number the nav needs about Network Asks: `open`, the Asks a
   * parent is still waiting on, which is what makes the blast manager a queue
   * rather than a ledger.
   */
  blasts: { open: number };
  /**
   * 14.2 / 14.8 — what is waiting in the two answer queues.
   *
   * `waiting` counts approved-but-unsent alongside unread, because both are a
   * parent who has not heard back; the answers page already splits them on
   * screen. Added 7 Sep: the nav had carried comments claiming both of these
   * counts for a fortnight and the payload had never contained either.
   */
  answers: { waiting: number; replies: number };
  /** Introduction requests a person still has to move (21 Oct). */
  introductions: { open: number };
  /** Pando MCP proposals waiting for an admin's yes (20 Nov). */
  proposals?: { open: number };
  /** §17.1 — records an admin has marked good enough to answer with. */
  answer_ready: number;
  drop_off: Array<{ step: string; reached: number }>;
  /** PostHog dashboard to embed or link. Funnels are configured there, not here. */
  posthog_url: string | null;
}

export interface ContributorRow {
  id: string;
  name: string | null;
  phone: string | null;
  neighborhood: string | null;
  /** Birth years now — ages go stale, years don't. */
  child_birth_years: number[];
  submissions: number;
  /** Approved contributions that meet every Founding criterion. */
  qualifying_approved: number;
  /** Approved caregiver nominations that are not on hold. */
  caregiver_approved: number;
  /**
   * Whether this parent has earned the launch reward — **four conditions since
   * 10 Sep**, computed by `lib/rewards.ts` and never here: phone verified, both
   * required questions answered, one recommendation saved, and a reason in it.
   * Kept as its own field so raising one threshold can never silently raise
   * Founding's, which is still two approved contributions.
   *
   * `none` is the case the client asked to be able to see: arrived, left
   * nothing. (`missed_deadline` went with the deadline, 3 Nov.)
   */
  reward_status: "not_met" | "in_review" | "approved";
  /**
   * When an admin recorded the reward as **paid** (30 Sep). `reward_status` says
   * whether it is owed; this says whether it has been settled, which the status
   * never could — `approved` read the same the day somebody earned it and the day
   * it reached them. Null = not paid. Only an `approved` row can carry a value.
   */
  reward_paid_at: string | null;
  founding_status: FoundingStatus;
  follow_up_opt_in: boolean | null;
  /** False = the anonymous path: contributions welcome, no founding status. */
  wants_founding: boolean;
  /**
   * P14 — how many requests they agreed to (21 Oct: on the list, the client
   * wants the 5-versus-10 split visible). Null with mode `as_relevant` is the
   * weekly level; null with `fixed` is "never chosen". See `allowanceLabel`.
   */
  monthly_contact_allowance: number | null;
  allowance_mode: "fixed" | "as_relevant";
  /**
   * A caregiver who signed herself up (2C, a `caregiver_claims` row) — a
   * people row like a parent's, labelled as what she is and kept out of the
   * referral picker (27 Oct).
   */
  is_caregiver: boolean;
  is_test: boolean;
  created_at: string;
}

export interface ContributorDetail extends ContributorRow {
  invite_code: string | null;
  source: string | null;
  profile_completeness: number;
  /**
   * ⚠⚠ **Not the line above, and the two must never be shown unlabelled
   * side by side.** `profile_completeness` counts the screens this parent
   * could *see*, so a Continue-at-the-fork profile reports a high number on
   * two answers; `profile_depth` counts the whole questionnaire and is what
   * the Founding requirements are measured against. A parent can read 82%
   * on one and 79% on the other, which is exactly the pair that made this
   * page unable to explain its own reward badge before 16 Sep.
   */
  profile_depth: number;
  /** Contributions an admin approved — shares and nominations alike. */
  approved_contributions: number;
  time_in_area: string | null;
  moved_from: string | null;
  /** P13. How this parent may be named in an answer — the only control over it. */
  attribution: "anonymous_verified" | "first_name_safe" | null;
  /** Anonymous group mentions. Disclosed rather than asked, so it starts true. */
  aggregate_display: boolean;
  /* P14's allowance is on `ContributorRow` since 21 Oct. */
  /** P12, both clusters. The lived-experience half is the sensitive one. */
  topic_preferences: string[];
  topics_lived_experience: string[];
  /** P5 — option value → current | former | not_yet | homeschool. */
  school_status: Record<string, string>;
  affinities: Array<{
    affinity_type: string;
    affinity_value: string;
    weight: number | null;
  }>;
  relevance: Array<{ dimension: string; value: string }>;
  /**
   * Privacy Guidance §A — which of their connections may be mentioned, one
   * decision each.
   *
   * Revoked rows are included on purpose. The question this record answers is
   * "what was allowed, and when", and a permission that has been withdrawn is
   * part of that answer — §G asks for the effective time of the change rather
   * than for the row to disappear.
   */
  affiliation_visibility: Array<{
    affiliation_type: string;
    affiliation_value: string;
    visibility: string;
    consent_text_version: string | null;
    consented_at: string | null;
    revoked_at: string | null;
  }>;
  cards: Array<{
    id: string;
    kind: "activity" | "caregiver" | "place" | "tip" | "doctor";
    title: string;
    status: ReviewStatus;
    /** Secondhand cards are welcome and labelled, but never qualifying. */
    firsthand: boolean;
    created_at: string;
  }>;
  /** Every consent this person gave, newest first, with the wording version. */
  consents: Array<{
    scope: string;
    status: string;
    text_version: string;
    captured_at: string;
  }>;
  /** seed_conversations.messages — empty until sending transcripts is a decision. */
  transcript: Array<{ role: "pando" | "parent"; text: string; at: string | null }>;
  notes: Array<{ id: string; author: string; body: string; at: string }>;
  /**
   * D2 — who brought this parent in, and who they brought.
   *
   * Recorded by an admin, not derived: with **one shared invite link** (31 Jul)
   * there is no code in the URL to attribute, and `invited_via_group` names a
   * group rather than a person. So the link is a human judgement — the same one
   * the founding queue already asks for — and this is where it is written down.
   * If the client ever flips to unique links, this becomes automatic and the
   * shape does not change.
   */
  /**
   * Parent ↔ parent connections (22 Oct): every edge this parent is on, either
   * way round — the invite answer ("how do you know Jenny?") and the ones an
   * admin recorded. Admin-only; nothing else reads them.
   */
  connections: PersonConnection[];
  referral: {
    referred_by: { id: string; name: string | null } | null;
    referred: Array<{
      referral_id: string;
      id: string;
      name: string | null;
      status: "pending" | "profile_complete" | "credited" | "void";
    }>;
  };
}

/** One edge of the parents' graph, seen from the parent whose page it is. */
export interface PersonConnection {
  id: string;
  /** The other parent. */
  person_id: string;
  name: string | null;
  neighborhood: string | null;
  /** `connected` for an admin's link; the invite answer's id otherwise. */
  relationship: string;
  note: string | null;
  /** `invite` — the parent's own answer, read-only; `admin` — removable. */
  source: "invite" | "admin";
  /** For an invite edge: true when this parent answered about the other. */
  outgoing: boolean;
  created_at: string;
}

/**
 * One parent's experience of one place (R1–R11) — the row an admin actually reviews.
 * Replaces the old `ActivityRow`: activities, places and tips differ by `kind`, not
 * by shape, so they share one queue.
 */
export interface ContributionRow {
  id: string;
  kind: "activity" | "place" | "tip" | "doctor";
  /** The subject. Five parents recommending one class is five rows, one place. */
  share: {
    id: string;
    name: string;
    venue: string | null;
    neighborhoods: string[];
    age_bands: string[];
    freshness_state: "fresh" | "ageing" | "stale";
    last_confirmed_at: string | null;
    validated_count: number;
    /**
     * §17.1 — marked by an admin as complete enough to answer a real question with
     * no Blast behind it. Only ever true on an approved place (DB CHECK).
     */
    answer_ready: boolean;
    /**
     * Doctor records only (8 Oct): could the provider be found — DCA licence,
     * the open web, or neither. Null = not checked yet. Informs; gates nothing.
     */
    provider_check: ProviderCheck | null;
    provider_checked_at: string | null;
    /** The page the check matched on. */
    provider_check_url: string | null;
    /** The client sub-category the chat classified it into (9 Oct); null = general. */
    subcategory: string | null;
  };
  /** R2 — decides the label, and whether this can ever count toward Founding. */
  firsthand: boolean;
  child_age_at_time: number[];
  last_there: string | null;
  how_much: string | null;
  recommendation: string | null;
  what_makes_it_great: string | null;
  caveat: string | null;
  /** True when the caveat step was answered — "nothing comes to mind" counts. */
  caveat_answered: boolean;
  who_for: string | null;
  who_not_for: string | null;
  price_band: string | null;
  price_unit: string | null;
  worth_it: string | null;
  /** Per-recommendation permission (R11), and it costs one monthly question. */
  follow_up_ok: boolean;
  tip_text: string | null;
  /**
   * The card's last question (17 Sep, `drizzle/0046`) — anything else, in
   * their own words.
   *
   * ⚠ It reaches this queue and stops here: nothing composes it into an
   * answer, so a reviewer is the only reader. That is deliberate and is the
   * decision to revisit rather than a gap — see CLAUDE.md.
   */
  extra_note: string | null;
  /** Doctor cards (8 Oct): what the family saw them for, and how easy appointments are. */
  visit_reason: string | null;
  appointment_ease: string | null;
  /**
   * What this card was asked as — its own capture's sub-category (9 Oct). The
   * record's (`share.subcategory`) is what search files it under; the two can
   * differ when two parents' cards land on one record.
   */
  subcategory: string | null;
  /** The sub-categories’ unified columns (9 Oct, `drizzle/0056`). */
  used_for: string | null;
  timing_note: string | null;
  detail_note: string | null;
  amenities: string[];
  status: ReviewStatus;
  /** 0–1, from the review pass. Null until it has run, and after an edit. */
  confidence: number | null;
  /**
   * Why the score is what it is, in the reviewer's words rather than the
   * parent's — written by the same pass, cleared with the score.
   */
  confidence_note: string | null;
  /**
   * What an admin asked for via `contribution.needs_detail` — only meaningful
   * when `status === "needs_detail"`. There is no channel to send it yet; this
   * is what keeps the question in front of whoever reopens the queue instead of
   * only inside the audit log.
   */
  needs_detail_note: string | null;
  /**
   * The Network Ask this card came from (`drizzle/0022`), null for a Seed Tool
   * or SMS capture card (26 Oct). Optional so the sample cohort needs no change.
   */
  source_blast_id?: string | null;
  /**
   * The most serious open flag on this card or on its record (26 Oct) — the
   * reason and severity only; the words stay on `/admin/flags`.
   */
  open_flag?: { reason: string; severity: string } | null;
  provenance: Provenance;
  contributor: { id: string; name: string | null } | null;
  is_test: boolean;
  created_at: string;
}

/**
 * A caregiver and their newest nomination. No contact details exist anywhere in this
 * shape, deliberately: Pando never contacts a nominated caregiver (invariant 13).
 */
export interface CaregiverRow {
  id: string;
  first_name: string;
  last_initial: string | null;
  /** C2 — the kind of care, not a job title. */
  type: string | null;
  /** The ages they actually cared for. Evidence, not an opinion. */
  good_with_bands: string[];
  strengths: string[];
  good_fit_for: string[];
  consent_status: ConsentStatus;
  active: boolean;
  discoverable: boolean;
  introducible: boolean;
  /** What we recorded as proof, and how. Required to reach "consented". */
  consent_evidence: { method: string; note: string | null; at: string } | null;
  /** C11 — the parent sent the invite themselves. The only path in. */
  invite_sent_by_parent: boolean;
  /**
   * Whether a parent's card carries an invite link for her (a token, 23 Sep).
   * Pando cannot see the parent send it — only whether there is one to send.
   */
  has_invite_link: boolean;
  /** Her own sign-up, if she made one: `pending` · `linked` · `declined`. */
  claim_status: "pending" | "linked" | "declined" | null;
  /** C7 — yes | hesitant | no. Anything but yes holds the card. */
  hire_again: string | null;
  /** Held for a human. Derived from the answers, and never cleared by a re-save. */
  review_hold: boolean;
  hold_reasons: string[];
  /**
   * Whether C6b / the hesitant "why" exist — never their text. Bodies come from the
   * `restricted_note` resource, so a list view cannot leak them (invariant 12).
   */
  has_restricted_notes: boolean;
  caveat: string | null;
  nomination_status: ReviewStatus;
  contributor_reference_opt_in: string | null;
  /** C10 — when their childcare needs change, and whether we may check back. */
  needs_horizon: string | null;
  needs_change_type: string | null;
  recontact_ok: boolean;
  pay_band: string | null;
  pay_benchmark_consent: boolean;
  /**
   * Stage 1 employment context. Shown next to the band because that is the only way
   * a band means anything — 22–26/hr for a guaranteed 40 hours with paid holidays
   * and 22–26/hr for occasional date nights are not the same market rate.
   */
  schedule_pattern: string[];
  hours_per_week: string | null;
  benefits: string[];
  nominations: number;
  provenance: Provenance;
  is_test: boolean;
  created_at: string;
}

/**
 * 2C — a caregiver's own self-registration, waiting to be matched to a nomination.
 *
 * Carries nothing a parent said about them, and nothing that could identify which
 * family put them forward: this row is only what the caregiver claimed about
 * themselves. The admin's job is to decide *which* nomination it belongs to. A
 * sign-up that followed a token link names it already (`via`); one that did not
 * is a judgement about identity from the shortlist, since no contact detail is
 * held for a nominee to match on.
 */
export interface CaregiverClaimRow {
  id: string;
  first_name: string;
  last_initial: string | null;
  phone: string | null;
  roles_wanted: string[];
  age_experience: string[];
  strengths: string[];
  areas_served: string[];
  drives: boolean | null;
  days_available: string[];
  available_from: string | null;
  hours_note: string | null;
  rate_band: string | null;
  /** G8–G10, as the three separate answers they were asked as. */
  appear_in_answers: boolean;
  open_to_introductions: boolean;
  open_to_reference_intros: boolean;
  consent_text_version: string;
  status: "pending" | "linked" | "declined";
  linked_caregiver: { id: string; first_name: string; last_initial: string | null } | null;
  /**
   * Nominations that look like they could be this person — same first name and
   * initial in the same market, whose invite a parent has actually sent. A
   * shortlist to choose from, never a match: two people called Maria G. are two
   * people, and folding them together would blend their reviews and their consent.
   */
  candidates: Array<{
    id: string;
    first_name: string;
    last_initial: string | null;
    nominations: number;
    consent_status: string;
    invite_sent_by_parent: boolean;
  }>;
  /**
   * The recommendation she arrived through, when she followed a token link
   * (`drizzle/0049`) — resolved server-side, so this is a fact rather than a
   * guess, and the page offers to confirm it instead of a shortlist.
   *
   * Carries who recommended her , the kind of care and when, and
   * **nothing** from `restricted_notes`: the private note and the reason behind
   * a hesitant hire-again stay behind their own audited read on the caregivers
   * page (invariant 12). `review_hold` is here so the admin sees the card is
   * held before confirming, not what it says.
   */
  via: {
    nomination_id: string;
    caregiver_id: string;
    caregiver_first_name: string;
    caregiver_last_initial: string | null;
    consent_status: string;
    recommender: { id: string; name: string | null; phone: string | null } | null;
    care_type: string | null;
    review_hold: boolean;
    recommended_at: string;
  } | null;
  created_at: string;
}

/** Fetched one at a time, on purpose, and every fetch lands in the audit log. */
export interface RestrictedNote {
  id: string;
  nomination_id: string;
  kind: "private_note" | "hesitation_reason";
  body: string;
  created_at: string;
}

export interface DuplicateCandidate {
  key: string;
  score: number;
  reason: string[];
  members: Array<{
    id: string;
    first_name: string;
    last_initial: string | null;
    /** The newest nomination's kind of care. */
    type: string | null;
    /** The newest nominating family's neighborhood. */
    neighborhood: string | null;
    /** Where she says she works, from her own profile (2C). Empty when none. */
    areas: string[];
    /**
     * What a merge decision rests on (27 Oct): `caregiver.merge` deletes every
     * record but the one kept, and refuses to delete one carrying her own
     * decision — a consent state other than mentioned/invited, or a sign-up
     * of her own linked to it (`merge_protected`).
     */
    consent_status: ConsentStatus;
    active: boolean;
    discoverable: boolean;
    introducible: boolean;
    nominations: number;
    claim_linked: boolean;
    self_profile: boolean;
  }>;
}

export interface PendingOptionRow {
  id: string;
  market_id: string;
  category: string;
  submitted_value: string;
  submitted_by: { id: string; name: string | null } | null;
  occurrences: number;
  status: "pending" | "approved" | "rejected";
  created_at: string;
  /**
   * The parents whose saved profile holds this value, counted from the profiles
   * themselves (5 Oct). `occurrences` is bumped on every save that carries the
   * value, so a parent who edits their profile twice counts twice there; this is
   * who actually typed it.
   */
  parent_count: number;
  /** The newest few, so the number can be opened and read. */
  parents: Array<{
    id: string;
    name: string | null;
    neighborhood: string | null;
    at: string | null;
  }>;
  /**
   * Recommendations already filed under this name — what parents said about it,
   * as opposed to the fact that they mentioned it. A name with none is a
   * mention, not a contribution.
   */
  recommendations: Array<{
    id: string;
    name: string;
    kind: string;
    status: string;
    contributions: number;
    approved: number;
  }>;
}

export interface MarketOptionRow {
  id: string;
  category: string;
  option_value: string;
  active: boolean;
}

export interface FlagRow {
  id: string;
  severity: "escalation" | "review" | "note";
  reason: string;
  /**
   * **Why it was raised** — the review pass's own sentence, never the parent's.
   * The two are kept apart deliberately (invariant 8); see `subject.text` for
   * what the parent actually wrote.
   */
  excerpt: string;
  field: string | null;
  subject: {
    kind: string;
    id: string;
    /** The class or place this is about. Empty for a question, which is its own text. */
    title: string;
    /**
     * What the parent wrote, **field by field** — shown to the person doing the
     * review and nowhere else. Separate entries rather than one string because
     * two different answers run together read as one sentence, and the admin
     * then cannot tell which of them named somebody. Empty when the flag came
     * from taps alone.
     */
    wrote: Array<{ field: string; body: string }>;
    /**
     * The page where the subject is decided (26 Oct): `/admin/answers` for a
     * flag on an SMS answer, the contributions page for a record or a card.
     * Never carries a phone. Optional so the sample cohort needs no change.
     */
    href?: string | null;
  } | null;
  contributor: { id: string; name: string | null } | null;
  status: "open" | "resolved" | "escalated";
  confidence: number | null;
  created_at: string;
}

/**
 * D1. What a parent asked for at the end. `sensitivity` decides what Pando said back;
 * anything not ordinary waits for a person before it can be used.
 */
/**
 * Where the people are — the client's own expansion question.
 *
 * *"Track how many people signed up (or tried to) from which ZIP codes/cities,
 * to see where demand for geographic expansion is strongest."*
 *
 * ⚠⚠ **Rolled up to the city, and that is the whole reason this is a server
 * query rather than four lines in a `useMemo`.** `market_options.neighborhoods`
 * holds the seventeen towns **plus** fourteen Pasadena districts, so a raw
 * `group by neighborhood` splits one city across Bungalow Heaven, San Rafael,
 * East Pasadena and Old Pasadena — and measured on the live cohort that put
 * **Altadena top with 6 while Pasadena's own six were scattered under four
 * names and read as ones and twos.** An expansion decision taken off that list
 * is taken off a ranking that is wrong at the top. `area_slug` has carried the
 * roll-up since the taxonomy was imported; this is its fourth reader.
 *
 * ⚠ **Sign-ups and questions are both here on purpose.** They are two different
 * populations — who lives there, and who asked from there — and the client's
 * sentence is about the two together. Two cards side by side, one grouped by
 * city and one by the raw stored value, is the *"some hide and some don't"*
 * inconsistency this admin has already been reported for once.
 *
 * ⚠⚠ **What it deliberately cannot answer is "or tried to".** Nothing about a
 * named parent is stored before their phone is verified (invariant 11), and the
 * neighborhood is the first screen while the code is the last — so a parent who
 * names their town and leaves is in `localStorage` on their own phone and in no
 * row here. Counting those needs a non-personal counter and a decision about
 * what Pando records before consent, which is the client's to take rather than
 * ours to assume. Every number below is therefore **people who finished**.
 */
export interface PlaceDemandRow {
  /**
   * The city everything under it rolled up to, or the stored value itself when
   * the taxonomy knows no city for it — never dropped, because a value with no
   * roll-up is a retired option somebody is still stored under, and silently
   * losing them is what makes a demand number untrustworthy.
   */
  city: string;
  /** Finished profiles stored in this city. */
  signups: number;
  /**
   * Sign-ups here with no ZIP on record.
   *
   * ⚠ Sent rather than derived on the client, so the ZIP list and the number
   * describing it come from one expression (2 Sep). It is large today and that
   * is history rather than a fault: the ZIP question only exists since
   * `drizzle/0039` on 14 Sep, so every profile before it has none.
   */
  signups_no_zip: number;
  /** Sign-ups by the ZIP they chose, commonest first. */
  zips: { zip: string; signups: number }[];
  /** D1 questions asked from this city. */
  questions: number;
  /**
   * What those questions were about, commonest first and **with counts**.
   *
   * ⚠ It was a bare `string[]` until 21 Sep, which is what made this card read
   * as a wall: five topic names in one weight say nothing about which of them
   * is the reason to open a town next, and that is the only question this
   * table exists to answer.
   */
  categories: { category: string; questions: number }[];
  /**
   * The stored values that rolled up into this city, commonest first.
   *
   * The card says a Pasadena district counts towards Pasadena; this is what
   * lets it say **which**, and it is the level the developer asked to be able
   * to look at (*"переглянути її для кожного району, міста"*). A city with no
   * districts under it returns one entry — itself — and the panel says nothing
   * rather than repeating the row above it.
   */
  areas: { area: string; signups: number; questions: number }[];
}

export interface PlaceDemand {
  rows: PlaceDemandRow[];
  /**
   * Questions from a session with no neighborhood to read.
   *
   * Counted apart rather than folded into a city, which would quietly
   * over-report whichever one it was folded into.
   */
  questions_no_place: number;
}

export interface DemandRow {
  id: string;
  question_text: string;
  category: string | null;
  /**
   * The asker's own neighborhood, from their profile. Category × neighborhood is
   * the market-expansion signal (spec §9, QC Answers Q7); null on the anonymous
   * path, which has no profile to read it from.
   */
  neighborhood: string | null;
  /**
   * The city that neighborhood rolls up to — `pasadena` for a question asked
   * from Bungalow Heaven, and the stored value itself where the taxonomy knows
   * no city for it.
   *
   * ⚠ Resolved on the server by the same lateral `demandPlaces` uses, because
   * the roll-up needs `market_options` and the browser has no access to it.
   * Without it the two panels of this page cannot be joined: the place table
   * counts a city, the rows are stored under districts.
   */
  city: string | null;
  sensitivity: "ordinary" | "peer_support" | "high_stakes" | "named_allegation";
  requires_human_review: boolean;
  status: "open" | "matched" | "answered" | "closed";
  contributor: { id: string; name: string | null } | null;
  is_test: boolean;
  created_at: string;
}

/**
 * The founding queue reads the checklist rather than a submission count, so the admin
 * sees *why* somebody is or is not eligible.
 */
export interface FoundingRow {
  id: string;
  name: string | null;
  phone: string | null;
  neighborhood: string | null;
  child_birth_years: number[];
  school: string | null;
  /**
   * **Which group, not which person.** Read from `people.invited_via_group`,
   * which the server sets from the invite code it validated — so it names a
   * parent group ("mops"), never an individual.
   *
   * The name is a leftover from the profile question "who invited you?", which
   * was removed on 12 Aug when one invite per group started carrying the
   * attribution instead. Nothing asks for a person's name any more, so a screen
   * labelling this "Invited by" is claiming a fact that is no longer collected.
   */
  invited_by: string | null;
  /** The invite code they arrived on, or the bare `source` when there was none. */
  arrived_via: string | null;
  submissions: { activities: number; caregivers: number; places: number; tips: number; doctors: number };
  /** The client's rule, as facts rather than a verdict. */
  checklist: {
    verified: boolean;
    has_neighborhood: boolean;
    has_children: boolean;
    allowance_ok: boolean;
    qualifying_approved: number;
    caregiver_approved: number;
    /**
     * The two the queue is filtered on since 16 Sep — `profileDepth` as a
     * percentage, and everything an admin has approved.
     *
     * ⚠ Every row here already satisfies both, because the queue will not
     * return one that does not. They are carried so the card can show *what*
     * it is about to pay for rather than only that it qualified.
     */
    profile_depth: number;
    approved_contributions: number;
  };
  status: FoundingStatus;
  created_at: string;
}

export interface AuditRow {
  id: string;
  at: string;
  user: string;
  action: string;
  resource: string;
  resource_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

/** Every write goes through one endpoint so nothing can skip the audit log. */
export type AdminAction =
  /* Contributions — 2.4 */
  | { action: "contribution.approve"; id: string }
  | { action: "contribution.needs_detail"; id: string; question: string }
  | { action: "contribution.reject"; id: string; reason: string }
  | { action: "contribution.edit"; id: string; patch: Partial<ContributionRow> }
  /**
   * §17.1 golden answers. Keyed by *place* id, not contribution id: the flag says
   * "this record could answer a question", and the record is the place.
   */
  | { action: "share.answer_ready"; id: string; to: boolean }
  /**
   * 14.9 — the two ways out of the freshness queue.
   *
   * `share.retire` sets the record to `rejected`, which takes it out of
   * `shares_answerable` and so out of every answer. No new column and no
   * migration: "not answerable" already had a name.
   *
   * `share.keep` clears the withdrawal flag and **leaves the record stale**.
   * That is the honest middle: one parent withdrawing is evidence, others may
   * still stand behind it, and the spec's answer to old knowledge is to *mark*
   * it — so the record keeps answering while wearing its stale label rather
   * than being quietly restored to fresh, which would assert the opposite of
   * what the contributor said.
   *
   * Both carry the flag id as well as the record: clearing the queue and
   * clearing the flag are one act, or the Flags page keeps insisting on
   * something this page has dealt with.
   */
  /* 4 Oct — renames the record for everyone who shared it. */
  | { action: "share.rename"; id: string; name: string; reason: string }
  | { action: "share.retire"; id: string; reason: string }
  | { action: "share.keep"; id: string; reason: string }
  /**
   * 7.6 — the admin rates a blast response, 1–5.
   *
   * Separate from approving it, because they are different judgements: a reply
   * can be genuinely useful and still be about something Pando already knows, and
   * a rating that only ever accompanied an approval could never say so. The
   * rating is what feeds credits and tiers (M9).
   */
  | { action: "blast_response.rate"; blast_id: string; person_id: string; quality: number }
  /**
   * 7.9 — approve a blast response, and let it into the graph.
   *
   * "Every paid question permanently enriches the free answer base." Approving
   * creates a **pending** share pre-filled from the reply, carrying who said it,
   * when, and which blast — or, when `merge_into` names an existing record, adds
   * this parent's experience to that one instead of making a second copy.
   */
  | {
      action: "blast_response.approve";
      blast_id: string;
      person_id: string;
      /** What the reply recommends, as the admin read it. */
      share_name?: string;
      share_kind?: string;
      /** Merge rather than create: this reply is about a record Pando already has. */
      merge_into?: string;
    }
  | { action: "blast_response.reject"; blast_id: string; person_id: string; reason: string }
  /**
   * 14.2 — the answer queue.
   *
   * **Approving and sending are two actions on purpose.** They are different
   * events: the first is a judgement, durable and audited; the second is a
   * delivery attempt that can fail transiently and be retried. Folding them
   * together would mean a carrier hiccup either lost the approval or wrote a
   * second one, and would hold the audit transaction open across an HTTP call.
   */
  /**
   * 7.8 — send a blast to its matched pool.
   *
   * An admin action rather than an automatic step, because the pilot reads
   * everything (19) and because this is the one path that reaches five
   * strangers' phones unprompted. It refuses a blast still marked for review.
   */
  /**
   * 6.7 — one matching weight, changed from the harness.
   *
   * The page still cannot send anything, and that separation is the point: this
   * writes configuration, never an outreach. Weights are read from
   * `affinity_weights` on every scoring run (§18.1 over §8.1), so a change lands
   * on the next question with no deploy and no backfill — which also means it
   * changes who gets asked for real, hence an audited action rather than a knob.
   *
   * `affinity_type` names an existing row: the update is conditional and creates
   * nothing, so a weight for a kind of connection the scorer does not read
   * cannot be invented from a screen.
   */
  | { action: "matching.weight"; affinity_type: string; weight: number }
  /** The context step (8 Sep). A fraction, so it is `matching_settings`. */
  | { action: "matching.relevance_step"; value: number }
  /**
   * 7.1's entry, added 7 Sep — `createBlast` had been written since 27 Aug with
   * no caller at all, so a Network Ask could be managed and never begun.
   *
   * The manual path on purpose, like everything else in the pilot. It records
   * the question; it does not send
   * (`blast.send`) and does not choose the
   * pool (7.3, previewed by `blast_pool`).
   */
  | {
      action: "blast.create";
      asker_id: string;
      question_text: string;
      tier: string;
      category?: string | null;
    }
  | { action: "blast.send"; id: string }
  /**
   * M7's exit — text the approved replies to the parent who asked (8 Sep).
   *
   * Its own verb rather than a side effect of `blast.fulfil`, on 14.2's split:
   * fulfilling is a judgement with a note, delivering is a send that can fail
   * on a carrier and be retried without anybody re-judging anything.
   */
  | { action: "blast.deliver"; id: string }
  /**
   * 14.3 — mark an Ask fulfilled, which is a judgement rather than a count.
   *
   * 7.7's guarantee turns on whether an answer was *useful*, and no query can
   * decide that: three replies that all say "no idea, sorry" leave the guarantee
   * owed. So the fulfillment flag the estimate asks for is a person's decision,
   * and it carries a note for the same reason every other decision here does.
   */
  | { action: "blast.release"; id: string; note: string }
  | { action: "blast.fulfil"; id: string; note: string }
  | { action: "answer.approve"; id: string }
  | { action: "answer.send"; id: string }
  | { action: "answer.reject"; id: string; reason: string }
  /** The labels are never editable — see `repo/answers.ts`. Only the prose. */
  | { action: "answer.edit"; id: string; text: string }
  /* Caregivers — 2.5 */
  | { action: "nomination.approve"; id: string }
  | { action: "nomination.reject"; id: string; reason: string }
  /** Releasing a hold is a decision, so it needs a name and a note attached. */
  | { action: "nomination.release_hold"; id: string; note: string }
  | {
      action: "caregiver.consent";
      id: string;
      to: ConsentStatus;
      method: string;
      note: string | null;
    }
  | {
      action: "caregiver.visibility";
      id: string;
      /**
       * The consent state the page was showing. Sent so the endpoint can refuse a
       * raise it shouldn't allow — a check that cannot fail is not a check.
       */
      consent_status: ConsentStatus;
      active?: boolean;
      discoverable?: boolean;
      introducible?: boolean;
    }
  | { action: "caregiver.merge"; keep: string; merge: string[] }
  /* Invites — one per group, never per parent */
  | {
      action: "invite.create";
      code: string;
      label: string;
      market_id: string;
      /** Defaults to `group` for a caller that predates drizzle/0034. */
      kind?: InviteKind;
      group_option_value?: string | null;
      school_option_value?: string | null;
      note?: string | null;
    }
  /** Stops it being offered. Never deletes: people already point at it, and a
      parent who got the link last week must still be able to walk in. */
  | { action: "invite.retire"; id: string }
  | { action: "invite.restore"; id: string }
  /* Tap lists — 2.6 */
  | { action: "option.promote"; id: string; option_value: string; label: string }
  | { action: "option.reject"; id: string }
  | { action: "option.retire"; id: string }
  /* Flags + demand — 2.7 */
  | { action: "flag.resolve"; id: string; note: string | null }
  | { action: "flag.escalate"; id: string; note: string | null }
  | { action: "demand.status"; id: string; to: DemandRow["status"]; note: string | null }
  /* Founding — 2.2 */
  | { action: "founding.approve"; ids: string[]; override_reason?: string }
  | { action: "founding.request_invite"; ids: string[] }
  /** Undoes "Not Founding": the parent is decided again in the queue. */
  | { action: "founding.reopen"; id: string }
  /* Contributors — 2.3 */
  | { action: "contributor.note"; id: string; body: string }
  /** Ticks or unticks "reward paid". Only a Founding-approved person can be ticked. */
  | { action: "contributor.reward_paid"; id: string; paid: boolean }
  /* 2C caregiver claims */
  /** Says this claim is that nominated caregiver. Moves the ladder to consented. */
  | { action: "claim.link"; id: string; caregiver_id: string }
  /** Not who they say they are, or not one of ours. Kept, marked, not deleted. */
  | { action: "claim.decline"; id: string; reason: string }
  /**
   * The caregiver asked to be removed. This one really does delete — the flow
   * promises "text DELETE and everything goes", and a soft-delete would make that
   * sentence false. What survives is the audit row saying it happened.
   */
  | { action: "claim.delete"; id: string; requested_via: string }
  /* Referrals — D2 */
  /** Records that `referrer` brought `referred` in. Admin judgement, not a URL. */
  | { action: "referral.link"; referrer: string; referred: string }
  /** Withdraws a link that turned out to be wrong. The row stays, marked void. */
  | { action: "referral.void"; id: string }
  /** 22 Oct: a connection between two parents, recorded by an admin. */
  | { action: "person.link"; id: string; other_id: string; note?: string }
  | { action: "person.unlink"; id: string }
  /** 3 Nov: erase a person and everything they shared, so the flow can be walked again. `confirm` must be "RESET". */
  | { action: "person.reset"; id: string; confirm: string }
  /* Introductions — parent to parent (21 Oct) */
  | { action: "intro.approve"; id: string }
  | { action: "intro.reject"; id: string; reason: string }
  | { action: "intro.contacted"; id: string; parent_id: string; note?: string }
  | { action: "intro.connected"; id: string; note?: string }
  | { action: "intro.declined"; id: string; note?: string }
  /* Weekly digests (19 Nov): a group's edition approved before it is sent; an item taken out first. */
  | { action: "digest.approve"; id: string }
  | { action: "digest.unapprove"; id: string }
  | { action: "digest_item.remove"; id: string }
  | { action: "digest_item.restore"; id: string }
  /* Pando MCP (20 Nov): an agent's proposal decided; the one switch; a connection ended. */
  | { action: "proposal.approve"; id: string; via?: "admin" | "chat" }
  | { action: "proposal.reject"; id: string; via?: "admin" | "chat"; reason?: string }
  | { action: "mcp.switch"; on: boolean }
  /* 26 Nov: the monthly budgets, US dollars; null clears one. */
  | { action: "budget.set"; sms_usd: number | null; ai_usd: number | null }
  | { action: "mcp.revoke"; client_ids: string[]; admin_user: string }
  /* 20 Nov: an approved event taken out of the weekly digest's candidates. */
  | { action: "digest_candidate.remove"; id: string };

/* AdminAction names exactly lib/admin/action-names.ts — a name in one and not the other fails here. */
type SameNames<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const actionNamesMatch: SameNames<AdminAction["action"], AdminActionName> = true;
void actionNamesMatch;

/**
 * What each resource answers, in one place (27 Oct).
 *
 * The server's readers are held to it (`READERS` in admin-read.ts), the
 * route's empty and sample answers are held to it, and a page gets its rows'
 * type from it instead of choosing one. The compiler then catches a field a
 * page reads that the reader never supplies, and a computed value of the wrong
 * type. A column passed through `col()` is taken as declared: its type is the
 * SQL's word, checked by nobody — the same as before this map.
 */
export interface AdminResourceRows {
  overview: Overview | null;
  contributors: ContributorRow[];
  contributor: ContributorDetail | null;
  contributions: ContributionRow[];
  caregivers: CaregiverRow[];
  caregiver_claims: CaregiverClaimRow[];
  restricted_note: RestrictedNote[] | null;
  duplicates: DuplicateCandidate[];
  options: PendingOptionRow[];
  flags: FlagRow[];
  demand: DemandRow[];
  demand_places: PlaceDemand;
  founding: FoundingRow[];
  invites: InviteRow[];
  consents: ConsentRow[];
  matching: MatchingResult;
  blast_responses: BlastResponseRow[];
  blasts: BlastRow[];
  /* Null when the id names no Ask. */
  blast_pool: BlastPoolResult | null;
  answers: AnswerRow[];
  delivery: DeliveryHealthRow;
  conversations: ConversationsResult;
  conversation: ConversationDetail | null;
  freshness: FreshnessOutcomeRow[];
  standing: StandingRow[];
  impact: ImpactResult;
  deep_dives: DeepDivesResult;
  digests: DigestsResult;
  introductions: IntroductionsResult;
  audit: AuditRow[];
  proposals: ProposalsResult;
  mcp: McpAdminResult;
  /* Null when the id names no call. */
  mcp_call: McpCallDetail | null;
}

/** Pando MCP proposals (20 Nov): what an agent proposed, waiting for an admin or decided. */
export interface ProposalRowAdmin {
  id: string;
  created_at: string;
  proposed_by: string;
  kind: "record_edit" | "new_record" | "fact_check" | "event" | "source" | "plugin";
  record: { id: string; name: string; kind: string } | null;
  change: Record<string, unknown>;
  source_url: string | null;
  status: string;
  decided_by: string | null;
  decided_via: string | null;
  decided_at: string | null;
  /** The record's facts when it was proposed (0075), and now — what "was → becomes" and "changed since" read. */
  before: RecordFactsAdmin | null;
  current: RecordFactsAdmin | null;
  /** The record changed between the proposal and now (a field the proposal saw is different). */
  changed_since: boolean;
  /** An admin's reason for a rejection (0075). */
  decision_note: string | null;
}
export interface RecordFactsAdmin {
  name: string | null;
  venue: string | null;
  areas: string[];
  age_bands: string[];
  subcategory: string | null;
  status: string | null;
  answer_ready: boolean;
  freshness: string | null;
}
/** An event approved for the weekly digest, still ahead (20 Nov, 0073). */
export interface DigestCandidateAdmin {
  id: string;
  kind: string;
  title: string;
  when_text: string;
  place: string | null;
  ages: string | null;
  /** 2 Dec (0081): every price as its page states it, or null when it states none. */
  price: string | null;
  popular: boolean;
  popular_why: string | null;
  about: string | null;
  url: string;
  added_by: string;
  created_at: string;
}
export interface ProposalsResult {
  configured: boolean;
  rows: ProposalRowAdmin[];
  /** With `status: "candidates"`: the digest's approved events still ahead; `rows` is then empty. */
  candidates?: DigestCandidateAdmin[];
  /** For the tabs: proposals waiting, and digest events ahead. */
  counts?: { waiting: number; candidates: number };
}

/** Pando MCP's switch, the live connections and today's calls (20 Nov). */
export type McpPeriod = 1 | 7 | 30;
/** How a set of Pando MCP calls ended (`mcp_calls.outcome`). */
export interface McpCallCounts {
  calls: number;
  ok: number;
  refused: number;
  off: number;
  error: number;
}

export interface McpAdminResult {
  configured: boolean;
  enabled: boolean;
  /** The server's emergency override `PANDO_MCP=off` is set: the switch cannot turn it on. */
  env_off: boolean;
  switched_by: string | null;
  switched_at: string | null;
  /**
   * One row per admin and app (review of 20 Nov, after GitHub's and Google's connected-apps pages): a
   * client registers anew each time Claude reconnects, so the same app is many client ids — grouped,
   * counted as sessions, revoked together.
   */
  connections: Array<{
    admin_user: string;
    /** "Claude" (claude.ai, Desktop, Cowork) or "Claude Code" (a loopback callback), from where its codes go. */
    app: string;
    client_name: string | null;
    client_ids: string[];
    sessions: number;
    since: string;
    last_used_at: string | null;
  }>;
  /** The period the figures below cover, in days (1, 7 or 30), ending now. */
  period_days: McpPeriod;
  /** The period's calls, and the same length before it for comparison. Times in ms; null with no calls. */
  totals: McpCallCounts & { p50_ms: number | null; p95_ms: number | null; people: number; prev_calls: number; prev_error: number };
  /** Per tool over the period, most called first. */
  tools: Array<McpCallCounts & { tool: string; p50_ms: number | null; p95_ms: number | null; avg_rows: number | null; last_at: string }>;
  /** One bucket per hour (a day) or per day (7 or 30), on the market's clock, oldest first, empty ones kept. */
  timeline: Array<McpCallCounts & { at: string }>;
  /** Per admin over the period, most calls first. */
  people: Array<McpCallCounts & { admin_user: string; tools: number; top_tool: string | null; last_at: string }>;
  /** Whether the log keeps why a call did not answer (`mcp_calls.reason`, drizzle/0080). */
  keeps_reason: boolean;
  /** The period's calls that did not answer, by outcome and reason (a code; null before 0080), most first. */
  reasons: Array<{ outcome: string; reason: string | null; calls: number; last_at: string }>;
  /** The period's slowest calls, slowest first. */
  slowest: Array<{ at: string; admin_user: string; tool: string; outcome: string; reason: string | null; ms: number }>;
  /** The last 100 calls, newest first: who, which tool, how it ended and why, how long. What was asked and answered is `mcp_call`, one at a time. */
  recent: Array<{ id: number; at: string; admin_user: string; tool: string; outcome: string; reason: string | null; ms: number; rows: number | null }>;
  /** The switch's last flips, newest first. */
  history: Array<{ at: string; by: string; on: boolean }>;
}

/** One Pando MCP call's arguments and the text sent back, verbatim (0083, 10 Dec); both null for a call logged before. */
export interface McpCallDetail {
  args: Record<string, unknown> | null;
  answer: string | null;
}

/* Every resource has a row type, and every row type a resource. */
const resourceRowsMatch: SameNames<AdminResource, keyof AdminResourceRows> = true;
void resourceRowsMatch;

/**
 * One invite — a **group**, never a person (see `lib/server/invite.ts`).
 *
 * The counts are the reason the table exists: "which group was sent a link" was
 * always knowable, "which group actually delivered contributors" never was.
 */
/**
 * What a link points at (`drizzle/0034`).
 *
 *  - `group`    — a `market_options.parent_groups` value, the original kind.
 *  - `school`   — a `market_options.schools` value.
 *  - `personal` — one person's own link: an admin's, or a parent's referral link.
 *
 * All three are **attribution only**. A link forwarded out of a group or a
 * school is evidence somebody shared it, never that whoever opened it belongs
 * there, so none of them writes an affinity edge (12 and 14 Aug).
 */
export type InviteKind = "group" | "school" | "personal";

export interface InviteRow {
  id: string;
  code: string;
  label: string;
  market_id: string;
  kind: InviteKind;
  /** The `parent_groups` option this maps to, when the admin linked one. */
  group_option_value: string | null;
  /** The `market_options.schools` option, for a school link. */
  school_option_value: string | null;
  /**
   * Whose link it is, when it is somebody's own.
   *
   * A **parent's** referral link carries their name here; an **admin's**
   * individual link carries none, because the admin who created it is already in
   * `created_by` and inventing a `people` row for an operator to satisfy a
   * foreign key is what invariant 10 forbids.
   */
  referrer_name: string | null;
  active: boolean;
  note: string | null;
  /** Everyone who arrived on this code. */
  /**
   * How many times the link was opened — estimate 2.2's per-link funnel needs a
   * denominator, or "four contributors" cannot be read as good or bad.
   *
   * Not a headcount: it counts server renders of the join page, so it includes
   * bots, link previews and a parent reopening the link. De-duplicating would
   * need an identifier before consent, and nothing about a person may be stored
   * before their number is verified (invariant 11). The inflation is roughly
   * uniform across channels, which is what makes comparing them usable.
   */
  opens: number;
  contributors: number;
  /** Of those, how many gave at least one approved contribution. */
  delivered: number;
  created_at: string;
  created_by: string | null;
}

/**
 * One consent decision, for the export A2P §3.3 requires: "consent records must be
 * exportable — if there's ever a TCPA complaint, this table is the defense."
 *
 * The phone is unmasked here, and that is the point: a defence file that cannot
 * say *which number* agreed proves nothing. It is the one admin read whose whole
 * purpose is to leave the building, so it carries no free text of any kind —
 * identity, scope, decision, wording version, timestamp, nothing else.
 */
export interface ConsentRow {
  id: string;
  person_id: string | null;
  name: string | null;
  phone: string | null;
  scope: string;
  status: "opted_in" | "declined" | "revoked";
  source: string;
  text_version: string;
  captured_at: string;
  /** From `sms_opt_outs` — a later STOP overrides an earlier yes. */
  opted_out_at: string | null;
  /**
   * From `sms_opt_outs.opted_in_at` — a START after the STOP (12.3). `setOptOut`
   * keeps `opted_out_at` on START, so without this the file showed every number
   * that ever texted STOP as still opted out (27 Oct).
   */
  opted_in_at: string | null;
  /** The STOP is current: no START, or a START older than it. */
  opted_out: boolean;
  /** Labelled rather than filtered: a complaint is about a number, not a flag. */
  is_test: boolean;
}

export interface AdminQueryResult<T> {
  /** False when DATABASE_URL isn't set — pages say so instead of faking rows. */
  configured: boolean;
  rows: T;
  total?: number;
}

/**
 * 14.1 — one parent's message history.
 *
 * ## What this page can and cannot show, and why that is not a gap
 *
 * The estimate says *"all conversations, inbound and outbound"*, which reads as
 * a transcript. **`message_log` stores no message body**, on purpose: its
 * columns are direction, category, template, the provider's id, the delivery
 * status and the time. So this shows the *shape* of a conversation — who, when,
 * which way, what kind of message, and whether it arrived — and never the text.
 *
 * That is invariant 7 holding at the schema level rather than at a log line, and
 * storing bodies to fill this page would be a privacy decision dressed as a
 * feature. The page says so out loud rather than looking broken.
 *
 * It is still the answer to the questions an admin actually has: did Pando text
 * her, did it arrive, did she reply, and how often has she been asked lately —
 * which is the same arithmetic the response-rate governor acts on.
 */
export interface ConversationRow {
  person_id: string;
  name: string | null;
  phone: string | null;
  /** Newest activity in either direction — what the list is ordered by. */
  last_at: string;
  /** Which way the newest message went, so a list of waiting replies reads. */
  last_direction: "in" | "out";
  last_template: string | null;
  sent: number;
  received: number;
  /** Proactive messages in the last 30 days — the window the governor uses. */
  outreach_30: number;
  /** Replies that named an outbound message, over the same window. */
  answered_30: number;
  /** Anything the carrier reported as failed. Zero is the ordinary case. */
  failed: number;
  is_test: boolean;
}

export interface ConversationsResult {
  rows: ConversationRow[];
  /** Messages with no person attached — a cold inbound, or a deleted profile. */
  unattributed: number;
}

/** One message in the history. No body, per the note above. */
export interface ConversationMessage {
  id: string;
  direction: "in" | "out";
  category: string;
  template: string | null;
  sent_at: string;
  /** 12.5's delivery status, for an outbound one. */
  status: string | null;
  error_code: number | null;
  /** True when this inbound message answered an outbound one (8.4's signal). */
  answered_something: boolean;
}

export interface ConversationDetail {
  person_id: string;
  name: string | null;
  phone: string | null;
  /** Their own agreement, so the history can be read against what they allowed. */
  monthly_contact_allowance: number | null;
  allowance_mode: "fixed" | "as_relevant";
  /**
   * What the send layer applies (`effectiveAllowance`, 27 Oct): the monthly
   * number, or null for "up to 3 a week". Differs from what they chose when the
   * response-rate governor has lowered it (`allowance_lowered`) or when they
   * never chose (an SMS-only parent is treated as 5).
   */
  effective_allowance: number | null;
  allowance_lowered: boolean;
  opted_out: boolean;
  messages: ConversationMessage[];
}

/**
 * 14.9 — a record a contributor said is no longer worth recommending.
 *
 * 10.2 has been raising `recommendation_withdrawn` since 1 Sep and marking the
 * record stale, deliberately **without** rejecting it: one parent's changed mind
 * is evidence, and three others may still stand behind it. That left a decision
 * nobody had a screen for, which is this row's whole subject — the estimate's
 * words are "for retire-or-re-blast decisions".
 */
export interface FreshnessOutcomeRow {
  share_id: string;
  name: string;
  kind: string;
  neighborhoods: string[];
  /** Who said no, and when they were asked. */
  said_no_by: string | null;
  said_no_at: string | null;
  /** How many parents still stand behind it — the reason this is a decision. */
  firsthand_count: number;
  /** Whether any of them would still recommend it (`yes` / `yes_with_caveats`). */
  recommending_count: number;
  last_confirmed_at: string | null;
  freshness_state: string;
  status: string;
  is_test: boolean;
}

/**
 * 14.4 — a contributor's standing: counters, response rate, tier and limits.
 *
 * The four things the row names, and each comes from somewhere different: the
 * counters from `impact_events` (9.3), the response rate from `message_log`
 * (8.4), the tier from `tierFor` over those events (9.4), and the limits from
 * what the parent themselves agreed to (P14). Until this existed `standingsFor`
 * had **no consumer at all** — the ladder was computed and shown nowhere.
 */
export interface StandingRow {
  person_id: string;
  name: string | null;
  phone: string | null;
  /** `member` … `founding`. Computed every read, never stored — see `tiers.ts`. */
  tier: string;
  /** The next rung, for the admin only. Null at the top, or when founding. */
  next_tier: string | null;
  /** Lifetime quality responses. Admin-side; never shown to a contributor. */
  equivalents: number;
  contributions_approved: number;
  asks_answered: number;
  freshness_confirmed: number;
  /** Times a recommendation of theirs reached a parent. Worth 0 toward a tier. */
  answers_used: number;
  /** 8.4's window: proactive messages in 30 days, and how many they answered. */
  asked_30: number;
  answered_30: number;
  /** Null until there are enough requests to mean anything (`RESPONSE_MIN_SAMPLE`). */
  response_rate: number | null;
  monthly_contact_allowance: number | null;
  allowance_mode: "fixed" | "as_relevant";
  /** True when the governor actually lowers what they are asked — never for
   *  somebody already at the floor of five, where there is nothing to take. */
  governed: boolean;
  /** What the send layer applies this month: the stated limit, or one tier
   *  down when governed. Null means no fixed ceiling. */
  effective_allowance: number | null;
  /** A current STOP (no START after it): the send layer asks them nothing. */
  opted_out: boolean;
  /** A caregiver's own sign-up (2C), not a parent — labelled as such (27 Oct). */
  is_caregiver: boolean;
  is_test: boolean;
}

/**
 * 14.6 — one thank-you loop, end to end.
 *
 * 9.1 asks the parent who received an answer whether it helped; 9.2 thanks the
 * contributors whose recommendation it was. This is the pair as one row, because
 * reading them apart is what makes the loop impossible to audit: a "yes" with no
 * thank-you sent is the interesting case, and it is invisible from either half.
 */
export interface ImpactEventRow {
  answer_id: string;
  question: string;
  asker: string | null;
  sent_at: string | null;
  /** When 9.1's prompt went out. Null means it has not been asked yet. */
  helped_asked_at: string | null;
  /** Null is **not** no — it is a parent who did not reply. */
  helped: boolean | null;
  /** The records the answer was composed from, and who is behind them. */
  records: Array<{ share_id: string; name: string }>;
  /** Contributors owed or paid a thank-you for this answer. */
  contributors: Array<{
    person_id: string;
    name: string | null;
    /** When they were last thanked at all — 9.2's week is measured from this. */
    last_thanked_at: string | null;
  }>;
  is_test: boolean;
}

/** A parent who has been there and could be asked (approved, firsthand). */
export interface IntroCandidate {
  person_id: string;
  name: string | null;
  phone: string | null;
  /** Texted STOP: contact them another way, or not at all. */
  opted_out: boolean;
  /** current | recent | over_year | unsure — when they were last there. */
  last_there: string | null;
}

/** One introduction request (21 Oct), and everything the admin needs to move it. */
export interface IntroductionRow {
  id: string;
  status: "offered" | "requested" | "approved" | "contacted" | "connected" | "declined" | "rejected";
  trigger: "proactive" | "explicit";
  requester: { id: string; name: string | null; phone: string | null; neighborhood: string | null };
  record: { id: string | null; name: string | null };
  /** The question the answer that led here was about. */
  question: string | null;
  other_parent: { id: string; name: string | null; phone: string | null } | null;
  candidates: IntroCandidate[];
  note: string | null;
  created_at: string;
  requested_at: string | null;
  decided_at: string | null;
  decided_by: string | null;
  contacted_at: string | null;
  closed_at: string | null;
  is_test: boolean;
}

export interface IntroductionsResult {
  /** False until `drizzle/0059` is applied. */
  configured: boolean;
  rows: IntroductionRow[];
}

/** One deep dive (21 Oct): an offer, a request, a report. */
export interface DeepDiveRow {
  id: string;
  question: string | null;
  asker: string | null;
  trigger: "proactive" | "explicit";
  status: "offered" | "awaiting_topic" | "generating" | "sent" | "failed" | "unsupported";
  created_at: string;
  accepted_at: string | null;
  sent_at: string | null;
  parts: number | null;
  drafted: boolean | null;
  reasons_kept: number | null;
  parent_options: number | null;
  public_options: number | null;
  offer_version: string | null;
  is_test: boolean;
}

/**
 * The client's measure: how many parents say yes to a deep dive. Offers lapse
 * by age, so "no reply" is an offer older than its window that nobody took.
 */
/**
 * The weekly digest, for the admin (12 Nov): every Saturday's editions — one per
 * group of alike families — what each found, what each family was sent, and
 * what they did with it (picks, reminders, "how was it?").
 *
 * The text a family was sent is **rebuilt** from the items stored for that send
 * (`digest_sends.item_ids`, in their numbers' order) by the same `composeDigest`
 * that sent it: message bodies are not stored (invariant 7). Families with the
 * same items got the same text, so the texts come grouped as variants.
 */
export interface DigestsResult {
  /** False until `drizzle/0064` (the digest tables) is applied. */
  configured: boolean;
  /** False until `drizzle/0067` (what each family was sent, and their picks): variants and picks are then unknown. */
  picks_configured: boolean;
  /** In full: the latest Saturdays (`DIGEST_WEEKS`), and a week asked for by date (`params.week`) however old. */
  weeks: DigestWeek[];
  /** Every Saturday there is a digest for, in a line each — what the calendar marks and the picker lists. */
  index: DigestWeekIndex[];
}

export interface DigestWeekIndex {
  edition_date: string;
  is_test: boolean;
  groups: number;
  /** Families sent a digest with at least one item. */
  families: number;
  /** Groups whose search failed. */
  failed: number;
  /** Groups with something found that wait for an admin's approval (19 Nov). */
  awaiting: number;
}

export interface DigestWeek {
  /** The Saturday, YYYY-MM-DD. */
  edition_date: string;
  is_test: boolean;
  groups: DigestGroup[];
}

export interface DigestGroup {
  id: string;
  /** "baby · Highland Park", "Everyone in the market"; null for the single edition before groups (4 Nov). */
  label: string | null;
  /** The market-wide group: families too few or too unlike anyone for a group of their own. */
  general: boolean;
  status: "ready" | "empty" | "failed";
  /**
   * 19 Nov: prepared on Friday, sent on Saturday only once approved. `not_required`
   * is an edition from before approval existed (drizzle/0069).
   */
  approval: "not_required" | "awaiting" | "approved";
  approved_at: string | null;
  approved_by: string | null;
  /** Agent searches this Saturday for this group (at most three). */
  attempts: number;
  created_at: string;
  /** When its first digest went out (null: none went). */
  sent_at: string | null;
  items: DigestItemRow[];
  /** Families sent a digest from this edition (with at least one item). */
  families_sent: number;
  /** Families of this group nothing suited (claimed, never texted). */
  families_nothing: number;
  variants: DigestVariant[];
}

export interface DigestItemRow {
  id: string;
  /** Its place in the edition as the agent returned it, from 1. */
  position: number;
  kind: "event" | "camp" | "class" | "opportunity";
  title: string;
  when_text: string;
  place: string | null;
  age_min: number | null;
  age_max: number | null;
  summary: string;
  url: string;
  /** Taken out by an admin before approval: kept on the record, never sent (19 Nov). */
  removed: boolean;
  /** An event an admin approved from the plugin's Researcher (20 Nov, `digest_candidates`), not the digest agent's find. */
  from_candidate?: boolean;
  /** The details a pick opens (25 Nov, drizzle/0081): price, what the place is, popular and why. Absent before it. */
  price?: string | null;
  about?: string | null;
  popular?: boolean;
  popular_why?: string | null;
  /** Families whose digest carried it (this group's and other groups' families). */
  sent_to: number;
  /** Of those, this group's own families — the rest got it for a child another group's search was for. */
  sent_here: number;
  /** Reminders set and still on. */
  reminders: number;
  /** Reminders taken off again. */
  taken_off: number;
  /** Reminders that went out. */
  reminded: number;
  loved: number;
  ok: number;
  didnt_go: number;
}

export interface DigestVariant {
  /** The items in their numbers' order. */
  item_ids: string[];
  /**
   * The same items, with where each came from: `from_group` is the label of
   * another group whose search found it (a family's other child — `poolForFamily`),
   * null for this group's own.
   */
  items: Array<{ id: string; title: string; from_group: string | null }>;
  families: number;
  /** Who got it, in sending order — for a link to each parent's page. */
  people: Array<{ id: string; name: string | null }>;
  /** The list — the first message, plain text so its links open (19 Nov), rebuilt. */
  text: string;
  /** The second message on RCS: the `digest_pick` card's text above its buttons. */
  card: string;
  /** The second message on a phone without RCS. */
  ask_sms: string;
  first_sent_at: string;
}

export interface DeepDivesResult {
  /** False until `drizzle/0058` is applied. */
  configured: boolean;
  rows: DeepDiveRow[];
}

export interface ImpactResult {
  rows: ImpactEventRow[];
  /** Counts for the filter tabs, computed once in SQL rather than per render. */
  totals: {
    answered_yes: number;
    answered_no: number;
    /** Asked and still silent. A silence is never recorded as a no (9.1). */
    awaiting: number;
    /** Sent, in window, and never asked — the thing worth noticing. */
    unasked: number;
  };
}

/**
 * 14.3 — one Network Ask, as the blast manager needs to see it.
 *
 * The estimate's row is the fullest in M14: "preview the selected recipient
 * pool, read the responses, rate their quality, pick the best, and manage
 * fulfillment and refund flags." Three of those already had a home — the
 * responses, their ratings and the promotion decision are `/admin/responses`
 * (7.6/7.9, and 14.8 under its own number). What had **no** home was the blast
 * itself: there was no list of them, no way to see the pool before it was sent,
 * and no way to say "this one was fulfilled" or "this one owes a refund".
 *
 * So this row is the blast, its money, its pool and its replies in one shape,
 * and the page is where the three verbs that were missing live.
 */
export interface BlastRow {
  id: string;
  question_text: string;
  category: string | null;
  neighborhood: string | null;
  /** The stored kind (`targeted`). */
  tier: string;
  /** The state of the question. */
  status: string;
  /** Set at creation for Last-Minute Care, and by `needsHumanReview`. */
  human_review: boolean;
  pool_target: number;
  expires_at: string | null;
  fulfilled_at: string | null;
  /**
   * When the approved replies were texted to the asker. Null means they were
   * not — which is a parent still waiting, not a finished Ask, and is why this
   * is separate from `fulfilled_at` (see `blast.deliver`).
   */
  answers_sent_at: string | null;
  created_at: string;
  asker: { id: string; name: string | null; phone: string | null } | null;
  /** How many were asked, how many answered, and how many answers were kept. */
  recipients: number;
  responded: number;
  passed: number;
  approved_responses: number;
  is_test: boolean;
}

/**
 * 14.3's pool preview — who Pando *would* ask, before anybody is asked.
 *
 * The same shape the 6.7 harness shows, and for the same reason: a pool that
 * cannot be argued with is a pool nobody checks. It is read through
 * `selectPool`, so what is previewed is what would actually be contacted —
 * matcher first, then the opt-out list, then the M8 protection rules per person.
 *
 * **Previewing sends nothing**, which is why it is a read resource rather than
 * an action: the estimate asks to "preview the selected recipient pool", and a
 * preview with a side effect is not one.
 */
export interface BlastPoolResult {
  blast_id: string;
  wanted: number;
  /** Everyone who would be contacted, best match first. */
  chosen: Array<{
    person_id: string;
    name: string | null;
    phone: string | null;
    score: number;
    reasons: Array<{ kind: string; value: string; points: number }>;
  }>;
  /**
   * Ranked but not asked, with the rule that stopped each one. Called `held` to
   * match `PoolResult` rather than renamed to something friendlier: two names
   * for one list is how a page and the pool it previews start disagreeing.
   *
   * A row here is the system working — a contributor inside their 48-hour gap,
   * or over their monthly allowance — which is why the page says so in words.
   */
  held: Array<{ person_id: string; name: string | null; phone: string | null; score: number; reason: string }>;
  /** 6.6 — fewer than the tier promised. */
  cold: boolean;
  /** Set when the pool is short or the requirements are stacked (7.3). */
  human_review: { required: boolean; reason: string | null };
  /**
   * Who **was** asked, once the Ask has gone out (26 Oct) — read from
   * `blast_recipients`, and `null` before it is sent. Re-running `selectPool`
   * on a sent Ask showed "0 of 5 wanted" and the five it asked as "Asked in the
   * last 48 hours": the preview counting its own send against itself. When
   * this is set, `chosen` and `held` are empty and the page shows this list.
   */
  asked: Array<{
    person_id: string;
    name: string | null;
    phone: string | null;
    score: number | null;
    sent_at: string | null;
    /** replied · passed · waiting (sent, nothing back yet) · not_sent */
    state: "replied" | "passed" | "waiting" | "not_sent";
    /** The reply's review, when there is one: pending_review · approved · rejected. */
    review_status: string;
  }> | null;
}

/**
 * How many audit entries a read returns.
 *
 * Shared because it was two numbers that disagreed: the page sent
 * `{ limit: 200 }` and `auditRows` is a hard `limit 500` that never read the
 * param — so the number on the client was fiction, and the reader was never told
 * the list ends at all. That is the dead-payload fault CLAUDE.md already records
 * costing us once (estimate 2.2).
 *
 * A client page cannot import from `lib/server/*`, so the constant lives here,
 * where both sides already import their types from.
 */
export const AUDIT_PAGE_SIZE = 500;

/**
 * The shortest new password `/api/admin/password` accepts, and the number
 * `/admin/account` states. Here for the same reason as `AUDIT_PAGE_SIZE`: the
 * page carried its own copy, and when a copy-stripping pass dropped the
 * interpolation the hint read "At least  characters." (26 Oct).
 */
export const ADMIN_PASSWORD_MIN_LENGTH = 12;
