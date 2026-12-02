import { relationshipNote, storedRelationship } from "@/lib/inviter-relationship";
import { randomUUID } from "node:crypto";
import { NextResponse, after } from "next/server";
import {
  cleanAffiliationRef,
  cleanAges,
  cleanE164,
  cleanId,
  cleanName,
  cleanOptionValue,
} from "@/lib/sanitize";
import { toE164 } from "@/lib/phone";
import { submitGate } from "@/lib/server/gate";
import { withDb } from "@/lib/server/db";
import { writeProfile } from "@/lib/server/repo/profile";
import { inviterIdFor, validateInviteCode } from "@/lib/server/invite";
import { invalidateInvites } from "@/lib/server/invite-cache";
import {
  LISTENING_EAR_CONSENT_TEXT_VERSION,
  PILOT_LAUNCH_CONSENT_TEXT_VERSION,
  RECURRING_MESSAGES_CONSENT_TEXT_VERSION,
  SMS_CONSENT_TEXT_VERSION,
} from "@/lib/consent";
import {
  deriveAffinities,
  deriveLifeRelevance,
  childrenFromAges,
  derivePendingOptions,
} from "@/lib/derive";
import { EMPTY_ANSWERS, profileDepth } from "@/lib/questions";
import type { ProfileAnswers, ProfilePayload, QuestionId } from "@/lib/types";
import { rateLimited } from "@/lib/server/rate-limit";
import { notifyAdmins } from "@/lib/server/notify";
import { areaCity } from "@/lib/server/repo/areas";
import { welcomeOnce } from "@/lib/server/welcome";
import { normaliseZip, placeById, zipBelongsTo } from "@/lib/home-places";

/**
 * POST /api/seed/profile — save the tap-first profile (spec §16.1).
 *
 * Everything user-typed is sanitized here, before it reaches the database. The
 * write itself is one transaction in `lib/server/repo/profile.ts` (person +
 * children + affinities + relevance + schools + pending options, estimate 1.3).
 *
 * With `DATABASE_URL` unset the route still answers 200 with
 * `persisted: false` — the same honesty rule the n8n seam had, and what keeps
 * the whole flow walkable before there is a database.
 *
 * Not yet here, and deliberately: rate limiting lands with the Phase 3
 * hardening pass (estimate 19.3).
 */

/**
 * The SMS consent, whatever shape the client sent it in.
 *
 * This used to be `raw.sms_consent ?? null`, forwarded straight into a row with a
 * `NOT NULL` text_version — so a client sending the older `sms_consent: true`
 * shape lost **the entire profile** to a 502, not just the consent record. That is
 * not hypothetical: `lib/storage.ts` exists because a stored session is written by
 * whatever build the parent last opened, and mid-pilot they meet several.
 *
 * A boolean is honoured rather than refused: the parent did tick the box, and the
 * wording is a constant we already hold. Anything else is dropped — a consent we
 * cannot describe is worse than no consent record, because the version *is* the
 * artefact (see lib/consent.ts).
 */
function normaliseSmsConsent(
  value: unknown,
): { status: string; text_version: string; source?: string } | null {
  if (value === true) {
    return { status: "opted_in", text_version: SMS_CONSENT_TEXT_VERSION };
  }
  if (value === false) {
    return { status: "declined", text_version: SMS_CONSENT_TEXT_VERSION };
  }
  if (typeof value !== "object" || value === null) return null;

  const record = value as Record<string, unknown>;
  const status = record.status === "opted_in" ? "opted_in" : "declined";
  return {
    status,
    /* A record without a version is still a real decision the parent made, so it
       is kept and stamped with the wording currently on screen rather than
       thrown away. */
    text_version:
      typeof record.text_version === "string" && record.text_version !== ""
        ? record.text_version
        : SMS_CONSENT_TEXT_VERSION,
    source: typeof record.source === "string" ? record.source : undefined,
  };
}

/* ⚠ `normaliseRecurringConsent` stood here until 10 Sep, with the consent it
   validated. Deleted rather than left unused: a validator with no caller is
   how a removed consent comes back through a body nobody meant to accept.
   The field is still tolerated on the payload and dropped — see the call
   site below. */

/**
 * "Text me when the pilot opens" (14 Oct). Only an `opted_in` record is
 * kept — the box is optional and an unticked one is no record at all (see
 * `PILOT_LAUNCH_CONSENT_TEXT`) — and it is stamped with the wording's version
 * when the client sent none, the same kindness `normaliseSmsConsent` extends.
 */
function normalisePilotLaunchConsent(
  value: unknown,
): { status: string; text_version: string; source?: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.status !== "opted_in") return null;
  return {
    status: "opted_in",
    text_version:
      typeof record.text_version === "string" && record.text_version !== ""
        ? record.text_version
        : PILOT_LAUNCH_CONSENT_TEXT_VERSION,
    source: typeof record.source === "string" ? record.source : undefined,
  };
}

/**
 * The listening-ear opt-in. No legacy shape to accommodate — this consent
 * scope did not exist before 18 Aug — so this only guards against a stale or
 * corrupted stored session, not a prior client build's shape.
 */
function normaliseListeningEarConsent(
  value: unknown,
): { status: string; text_version: string; source?: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.status !== "opted_in" && record.status !== "declined") return null;
  return {
    status: record.status,
    text_version:
      typeof record.text_version === "string" && record.text_version !== ""
        ? record.text_version
        : LISTENING_EAR_CONSENT_TEXT_VERSION,
    source: typeof record.source === "string" ? record.source : undefined,
  };
}

type ListKey = Extract<
  QuestionId,
  | "budget"
  | "travel_time"
  | "logistics"
  | "family_structure"
  | "work_setup"
  | "childcare_now"
  | "childcare_backup"
  | "previous_places"
  | "shared_affiliations"
  | "trust_circles"
  | "topics"
  | "topics_lived"
  | "schools"
  | "classes"
  | "camps"
  | "faith"
  | "clubs"
>;

const ID_LIST_KEYS: ListKey[] = [
  "budget",
  "travel_time",
  "logistics",
  "family_structure",
  "work_setup",
  "childcare_now",
  "childcare_backup",
  "previous_places",
  "shared_affiliations",
  "trust_circles",
  "topics",
  "topics_lived",
  "schools",
  "classes",
  "camps",
  "faith",
  "clubs",
];

const MAX_PER_LIST = 30;
const SCHOOL_STATUSES = ["current", "former", "not_yet", "homeschool"] as const;
const MAX_OTHER_PER_QUESTION = 10;

export async function POST(request: Request) {
  /* Bounded by invariant 11 in the ordinary case — nothing about a named
     parent is stored before the phone is verified — but SEED_REQUIRE_VERIFICATION=0
     and SEED_VERIFY_DEV_CODES=1 both exist for QA and both open that door. This
     is what stands there while they are on. */
  const limited = rateLimited(request, "seed_write");
  if (limited) return limited;

  const raw = (await request.json().catch(() => null)) as Partial<ProfilePayload> | null;
  if (!raw) {
    return NextResponse.json({ error: "Malformed body" }, { status: 400 });
  }

  const invite = await validateInviteCode(raw.invite_code ?? null);
  const neighborhood = cleanId(raw.answers?.neighborhood ?? raw.neighborhood);

  /**
   * Where they live, as her §5 asks it to be stored — and **derived here**
   * rather than read from the body, which is the 11 Aug rule that the client
   * is never the author of a fact Pando matches or reports on.
   *
   * Two steps, and the second is the one that can be wrong.
   *
   * 1. The **place** comes from the neighborhood the server just validated,
   *    through the market's own roll-up, so a district resolves to its city.
   *    A neighborhood outside the list resolves to no place, which is a real
   *    answer: the parent still has a profile and simply has no SGV place.
   *
   * 2. The **ZIP** is the parent's answer when there was a choice, and the
   *    place's own when there is only one. ⚠ An answered ZIP is checked
   *    against the place it was chosen for — `zipBelongsTo` — because the two
   *    arrive from the browser separately and a stale pair (they changed town
   *    after answering) would file them in one place for matching and another
   *    for the demand number §5 exists to produce. A mismatch stores no ZIP
   *    rather than the wrong one.
   */
  const place = placeById(await areaCity(invite.market_id, neighborhood));
  const placeId = place?.id ?? null;
  const answeredZip = normaliseZip(
    typeof raw.answers?.home_zip === "string" ? raw.answers.home_zip : null,
  );
  const selectedZip = zipBelongsTo(place, answeredZip)
    ? answeredZip
    : place && place.zips.length === 1
      ? place.zips[0]
      : null;

  /**
   * Who invited them (client §1). From the code the server validated, through
   * a **server-only** accessor — the id never travels to a browser, because
   * `InviteResult` does reach the join page and an id is a handle on another
   * parent's record.
   */
  const invitedBy = await inviterIdFor(raw.invite_code ?? null);
  /* How they know that inviter (16 Sep). Kept only when there is an inviter to
     know and the value is one the question offers — and **Prefer not to say**
     is one of those and is not one of these: `storedRelationship` drops it
     here, so the refusal never reaches `person_relationships`, whose CHECK
     would refuse it and take the whole profile write down with it. */
  const inviterRelationship = invitedBy
    ? storedRelationship(raw.inviter_relationship)
    : null;
  /* Their words for "Something else" (23 Sep), kept only beside an `other`
     edge; never logged (invariant 7). */
  const inviterRelationshipNote = relationshipNote(
    inviterRelationship,
    raw.inviter_relationship_other,
  );

  const rawAges = raw.answers?.child_ages ?? raw.child_ages_at_capture;
  const childAges = cleanAges(rawAges);
  /* 3 Nov: no children is an answer (open signup). Only ages sent and none of
     them recognisable is refused — that is a broken session, not "no kids". */
  const agesUnreadable = Array.isArray(rawAges) && rawAges.length > 0 && childAges.length === 0;

  /**
   * A neighborhood the parent **typed** rather than tapped.
   *
   * P3 sets `allowOther`, and `isQuestionAnswered` counts a typed entry — so
   * the screen lets them past, the review screen prints what they wrote, and the
   * flow tells them it is saved. The route then asked `cleanId` for a canonical
   * id, got null, and refused the entire profile with "Neighborhood and child age
   * are required" — for a question the parent had plainly answered.
   *
   * That is how a real founding contributor lost a completed session: they added
   * their own neighborhood, verified their phone with a correct code, and every
   * save came back 422. Nothing on screen could suggest the fix, because from
   * where they sat the answer was right there.
   *
   * A typed answer **is** an answer for the purpose of §8.5's two required
   * questions. Where it is not enough is matching — invariant 9: an "other"
   * answer is not matchable until an admin promotes it — and that is already
   * handled without this route's help. `derivePendingOptions` files the text
   * under `neighborhoods` for `/admin/options`, `people.neighborhood` is
   * nullable and stays null, and promoting it writes the affinity rows for
   * everyone who typed it (the 12 Aug decision). So the hole closes itself.
   *
   * Only the presence check is relaxed. Nothing invents an id from the text —
   * storing their words as a neighborhood would be the unmatchable state that
   * promotion exists to end, and would put a value in the record that no
   * taxonomy contains.
   */
  const typedNeighborhood = (
    Array.isArray(raw.answers?.other?.neighborhood)
      ? raw.answers.other.neighborhood
      : []
  ).some((v) => typeof v === "string" && v.trim().length > 0);

  /**
   * The only two required answers in the whole flow (spec §8.5).
   *
   * **Named individually, and it matters.** One message for two failures is what
   * made a real 422 undiagnosable: the client finished the whole flow, entered a
   * correct code, and got "Neighborhood and child age are required" for a review
   * screen that plainly showed both — and neither we nor they could tell which
   * of the two the server had rejected, or that it had rejected a *value* rather
   * than an absence. `cleanAges` takes ages in -1..25, so a session carrying a
   * birth year (2025) is refused exactly like an empty one.
   *
   * `reason` is a machine-readable code so the client can act on it; the
   * offending value is deliberately **not** echoed, because it is a stored
   * answer and this response is a log line somewhere.
   */
  if ((!neighborhood && !typedNeighborhood) || agesUnreadable) {
    const missing = [
      !neighborhood && !typedNeighborhood ? "neighborhood" : null,
      agesUnreadable ? "child_ages" : null,
    ].filter(Boolean);
    return NextResponse.json(
      {
        error:
          missing.length === 2
            ? "Neighborhood and child age are required"
            : missing[0] === "neighborhood"
              ? "The neighborhood is missing or is not one Pando recognises"
              : "The children's ages are missing, or are not ages Pando recognises",
        reason: "invalid_required_answers",
        fields: missing,
      },
      { status: 422 },
    );
  }

  const answersIn = raw.answers;
  const lists = Object.fromEntries(
    ID_LIST_KEYS.map((key) => [
      key,
      (Array.isArray(answersIn?.[key]) ? answersIn[key] : [])
        /* One list holds `type:value` refs rather than plain ids, and `cleanId`
           refuses a colon — so routing it through the default cleaner dropped
           every privacy grant a parent made, silently. */
        .map(key === "shared_affiliations" ? cleanAffiliationRef : cleanId)
        .filter((v): v is string => v !== null)
        .slice(0, MAX_PER_LIST),
    ]),
  ) as Record<ListKey, string[]>;

  const other: Partial<Record<QuestionId, string[]>> = {};
  for (const [key, values] of Object.entries(answersIn?.other ?? {})) {
    if (!Array.isArray(values)) continue;
    const cleaned = values
      .map(cleanOptionValue)
      .filter((v): v is string => v !== null)
      .slice(0, MAX_OTHER_PER_QUESTION);
    if (cleaned.length > 0) other[key as QuestionId] = cleaned;
  }

  /**
   * The sanitised answers, and the only thing the derivation below reads.
   *
   * `EMPTY_ANSWERS` is the base rather than a convenience: the derivation walks
   * every question this questionnaire defines, so a key the client simply
   * omitted has to be an
   * empty list and not `undefined`. Every value spread over it here is
   * server-cleaned, so this is not the "stored session overwrites a default with
   * null" trap that `lib/storage.ts` exists to prevent — nothing here can be null.
   */
  /**
   * "Whose is it" — question id → option id → the **children** this answer
   * belongs to, as indexes into `child_ages`.
   *
   * ⚠ **Indexes since 10 Sep, ages before it.** Duplicate birth years are now
   * allowed (the client asked for one Child record per child), so an age names
   * a year and never a child: keyed by age, two siblings born in 2019 were one
   * owner and a school could not be given to just one of them.
   *
   * Cleaned against the *positions* that exist rather than trusted, for the
   * reason the old comment gave about ages: an index naming no child would put
   * a child in the graph who does not exist.
   */
  const childOf: Record<string, Record<string, number[]>> = {};
  for (const [questionId, perOption] of Object.entries(
    (answersIn?.child_of ?? {}) as Record<string, unknown>,
  )) {
    const key = cleanId(questionId);
    if (!key || typeof perOption !== "object" || perOption === null) continue;
    const cleaned: Record<string, number[]> = {};
    for (const [optionId, ages] of Object.entries(
      perOption as Record<string, unknown>,
    )) {
      const option = cleanId(optionId);
      if (!option || !Array.isArray(ages)) continue;
      const kept = ages
        .filter(
          (a): a is number =>
            typeof a === "number" &&
            Number.isInteger(a) &&
            a >= 0 &&
            a < childAges.length,
        )
        .slice(0, 12);
      if (kept.length > 0) cleaned[option] = kept;
    }
    if (Object.keys(cleaned).length > 0) childOf[key] = cleaned;
  }

  /**
   * Which month each child was born in (3 Sep), keyed by the child's **index**
   * (10 Sep — see `child_of` above for why an age can no longer identify one).
   *
   * Bounded to 1–12 and to a child who exists — the same two rules `child_of`
   * follows, and for the same reason: this is the record of what was chosen, so
   * a month against a child who does not exist would put a fact in
   * `raw_answers` that no parent stated.
   */
  /* The moment the ages were tapped — the client's, because a session held on
     the phone until the code is confirmed may be days old and a birth year is
     `capture year − age`. **Never in the future**, though: a device with its
     clock ahead would otherwise file every child a year too young (and stamp
     `profile_captured_at` with a date that has not happened), and nothing the
     parent could have tapped is later than now. */
  const claimedCapture =
    typeof raw.profile_captured_at === "string"
      ? Date.parse(raw.profile_captured_at)
      : Number.NaN;
  const capturedAt = Number.isNaN(claimedCapture)
    ? new Date()
    : new Date(Math.min(claimedCapture, Date.now()));

  const childMonths: Record<string, number> = {};
  for (const [childId, month] of Object.entries(
    (answersIn?.child_months ?? {}) as Record<string, unknown>,
  )) {
    if (typeof month !== "number" || !Number.isInteger(month)) continue;
    if (month < 1 || month > 12) continue;
    const index = Number(childId);
    if (!Number.isInteger(index) || index < 0 || index >= childAges.length) continue;
    childMonths[String(index)] = month;
  }

  /**
   * Why a child is at no school (10 Sep). Bounded to the two answers the
   * question offers and to a child who exists — the same two rules `child_of`
   * and `child_months` follow, and for the same reason.
   */
  const childSchoolStatus: Record<string, string> = {};
  for (const [childId, status] of Object.entries(
    (answersIn?.child_school_status ?? {}) as Record<string, unknown>,
  )) {
    if (status !== "not_yet" && status !== "homeschool") continue;
    const index = Number(childId);
    if (!Number.isInteger(index) || index < 0 || index >= childAges.length) continue;
    childSchoolStatus[String(index)] = status;
  }

  const answers = {
    ...EMPTY_ANSWERS,
    neighborhood,
    /* Her §5 pair, from the values this handler already resolved and checked
       (never the body's own). They were left at their empty defaults, which had
       two effects (29 Sep): `raw_answers` — what `/api/seed/me` hands back to
       a parent signing in on another device — carried no ZIP, so editing one
       answer there re-saved a null `selected_zip`; and `profileDepth` below saw
       the "Which ZIP code?" follow-up as not asked at all for a six-ZIP town,
       where the parent's own screen counted it — so the stored depth that
       gates Founding could sit a few points under the bar they had watched
       themselves clear. */
    home_place: placeId,
    home_zip: selectedZip,
    child_ages: childAges,
    child_months: childMonths,
    child_school_status: childSchoolStatus,
    child_of: childOf as ProfileAnswers["child_of"],
    allowance: cleanId(answersIn?.allowance),
    attribution: cleanId(answersIn?.attribution),
    /* Item 18's second half. Sanitised like every other scalar id: a value the
       server does not name never reaches the database, so leaving this out would
       have silently dropped the answer. */
    shared_connections: cleanId(answersIn?.shared_connections),
    time_in_area: cleanId(answersIn?.time_in_area),
    grew_up_here: cleanId(answersIn?.grew_up_here),
    moved_from: cleanId(answersIn?.moved_from),
    ...lists,
    other,
    skipped: (Array.isArray(answersIn?.skipped) ? answersIn.skipped : [])
      .map(cleanId)
      .filter((v): v is string => v !== null)
      .slice(0, 20),
  };

  /** Answers plus the market from the validated invite — nothing from the body. */
  const derivationInput = { answers, market_id: invite.market_id };

  const claimedPhone = cleanE164(
    typeof raw.phone === "string" ? (toE164(raw.phone) ?? raw.phone) : null,
  );

  /**
   * Nothing is stored until the phone is confirmed (client's v3.2 round). The
   * browser holds the profile until then; this is the half of that rule the
   * browser can't be trusted with.
   */
  const gate = await submitGate(request, {
    phone: claimedPhone,
    wants_founding: raw.wants_founding !== false,
  });
  if (!gate.allowed) {
    console.info("[seed:profile] blocked", { reason: gate.reason });
    return NextResponse.json(
      { error: "Phone verification required", reason: gate.reason },
      { status: 401 },
    );
  }

  const payload = {
    invite_code: invite.valid ? (raw.invite_code ?? null) : null,
    market_id: invite.market_id,
    source: cleanId(raw.source) ?? "direct",
    // QA walkthrough, not a contributor — the workflow must keep these out of the
    // graph and out of pilot metrics.
    is_test: raw.is_test === true,
    /* ⚠ Invariant 11: nothing about a *named* parent is stored before their
       phone is verified. The gate above lets a phone-less write through for
       the anonymous path (no number, no founding), so a name arriving on one
       is dropped here rather than stored against a person nobody proved
       anything about. With a phone the gate has already required the code. */
    name: claimedPhone ? cleanName(raw.name) : null,
    first_name: claimedPhone ? cleanName(raw.first_name) : null,
    last_name: claimedPhone ? cleanName(raw.last_name) : null,
    // The client sends E.164; normalize anyway so a bare 10-digit US number from
    // a future caller isn't silently dropped.
    phone: claimedPhone,
    /**
     * Verification is a server fact, never a client claim: it comes from the
     * verification the gate just checked, not from the body.
     */
    phone_verified: gate.verified_at !== null,
    phone_verified_at: gate.verified_at,
    sms_consent: normaliseSmsConsent(raw.sms_consent),
    pilot_launch_consent: normalisePilotLaunchConsent(raw.pilot_launch_consent),
    listening_ear_consent: normaliseListeningEarConsent(raw.listening_ear_consent),
    /* ⚠ **Read and dropped since 10 Sep**, deliberately rather than removed
       from the payload type: the client folded this consent into the single
       one on /join, so nothing sends it any more — but a session that started
       on the older build still can, and a body that suddenly fails validation
       mid-flow is the dead-end the 12 Aug soft-gate rule exists to prevent.
       What was removed is the *screen*, not the tolerance. See
       `SMS_CONSENT_TEXT`. */
    recurring_messages_consent: null,
    wants_founding: raw.wants_founding !== false,
    neighborhood,
    place_id: placeId,
    selected_zip: selectedZip,
    /**
     * Birth years, not ages — plus the date the ages were taken.
     *
     * The month is re-read from the sanitised map rather than taken from the
     * row the client built (3 Sep). Two reasons, and the second is the one that
     * bites: `children_birth_month_check` refuses anything outside 1–12 and
     * `children_month_needs_year` refuses one on an expecting row, so an
     * out-of-range value from an older or crafted client would abort the whole
     * profile write — a parent losing everything they tapped because of one
     * optional field.
     *
     * So the rows are **derived here** from the ages this route has already
     * sanitised, instead of being read from `raw.children` and repaired. That
     * is the 11 Aug rule (the graph is derived on the server, never taken from
     * the request body) reaching the one part of the profile write that had
     * still been trusting the client — and it is the same
     * `childrenFromAges` the client calls, over the same capture time, so a
     * well-behaved client sends exactly what the server now computes.
     */
    children: childrenFromAges(childAges, capturedAt, childMonths),
    child_ages_at_capture: childAges,
    profile_captured_at: capturedAt.toISOString(),
    /**
     * P14. "As many as are genuinely relevant" has no number, and the send layer
     * must not invent one — it falls back to spacing and relevance rules alone.
     *
     * The allow-list is 5/10 (18 Aug — supersedes the 1/3/5 scheme; "Just 1 ·
     * Basic access" is gone, not renumbered, so 1 and 3 are no longer valid
     * values here either, not only off the tap list). The fallback is 5, the
     * new default, for the same reason 3 was the fallback under the old scheme:
     * an unrecognised value must land on the client's own default, never on
     * whichever number happens to be lowest.
     */
    allowance_mode: raw.allowance_mode === "as_relevant" ? "as_relevant" : "fixed",
    monthly_contact_allowance:
      raw.allowance_mode === "as_relevant"
        ? null
        : typeof raw.monthly_contact_allowance === "number" &&
            [5, 10].includes(raw.monthly_contact_allowance)
          ? raw.monthly_contact_allowance
          : 5,
    /**
     * P13. One of two values or nothing — an unrecognised attribution must fail
     * closed to anonymous, never to a name.
     */
    attribution:
      raw.attribution === "first_name_safe" || raw.attribution === "anonymous_verified"
        ? raw.attribution
        : null,
    /** Disclosed at capture, so it starts true; texting PRIVACY turns it off. */
    aggregate_display: raw.aggregate_display !== false,
    topic_preferences: (Array.isArray(raw.topic_preferences) ? raw.topic_preferences : [])
      .map(cleanId)
      .filter((v): v is string => v !== null)
      .slice(0, 40),
    topics_lived_experience: (Array.isArray(raw.topics_lived_experience)
      ? raw.topics_lived_experience
      : []
    )
      .map(cleanId)
      .filter((v): v is string => v !== null)
      .slice(0, 20),
    /** P5 — only statuses we recognise, only for schools that were selected. */
    school_status: Object.fromEntries(
      Object.entries(raw.school_status ?? {})
        .map(([id, status]) => [cleanId(id), cleanId(status)])
        .filter(
          (pair): pair is [string, string] =>
            pair[0] !== null &&
            pair[1] !== null &&
            SCHOOL_STATUSES.includes(pair[1] as (typeof SCHOOL_STATUSES)[number]),
        )
        .slice(0, MAX_PER_LIST),
    ),
    time_in_area: cleanId(raw.time_in_area),
    moved_from: cleanId(raw.moved_from),
    /**
     * Where the link reached this parent — **from the invite the server just
     * validated, never from the body** (12 Aug). Until then it came from a
     * question in the profile ("Where this link reached you"), which asked a
     * parent to re-enter something the code already knew and produced a second,
     * weaker copy of it. The question is gone.
     *
     * Attribution only. It is deliberately *not* an affinity edge: a link
     * forwarded out of a group says somebody shared it, not that whoever opened it
     * belongs there.
     *
     * Since 14 Aug the "Parent groups" question is gone too, so **nothing writes a
     * parent-group membership edge any more** — a real hole in the matching graph,
     * recorded in CLAUDE.md rather than closed here. Closing it means deciding that
     * an invite *does* assert membership, which is the sentence above reversed.
     */
    invited_via_group: invite.group_option_value ?? null,
    answers,
    /**
     * **Derived here, from the answers above — not taken from the body.**
     *
     * These rows are the matching graph: which schools, groups and neighborhoods
     * this parent is an edge to, and therefore whose questions reach them and
     * whose answers they see. CLAUDE.md calls that graph the long-term asset, so
     * a client deciding its own edges was the wrong shape twice over — a stale
     * build writes stale weights, and a crafted request could assert an affinity
     * with a school the parent has nothing to do with.
     *
     * `lib/derive.ts` is pure and has no browser dependency, so the server runs
     * the *same* functions the client does, over answers it has already
     * sanitised. The client still sends its own copy; we ignore it. That keeps
     * every existing build working — the payload contract only got narrower —
     * and `raw_answers` remains the record of what was actually tapped.
     */
    social_affinities: deriveAffinities(derivationInput),
    life_relevance: deriveLifeRelevance(derivationInput),
    /**
     * The market comes from the **validated invite**, never the body: which
     * market an "other" answer belongs to decides where it can ever be promoted
     * to (invariant 9), and that is not the client's call either.
     */
    pending_options: derivePendingOptions(derivationInput),
    /* Whole and in range: the column is an `integer`, so a fraction or NaN from
       a client would abort the entire profile write rather than be wrong. */
    profile_completeness:
      typeof raw.profile_completeness === "number" &&
      Number.isFinite(raw.profile_completeness)
        ? Math.min(100, Math.max(0, Math.round(raw.profile_completeness)))
        : 0,
    /**
     * DERIVED HERE, never read from the body — unlike the line above it.
     *
     * Since 16 Sep this number decides whether a parent reaches the Founding
     * queue and is paid, so a browser that could set it could pay itself. It
     * is computed from `answers` the route has already sanitised, which is the
     * 11 Aug rule (the graph is derived here and never taken from the request
     * body) applied to the first field that was ever about money.
     *
     * NOTE: `profile_completeness` above is still client-supplied. It gates
     * nothing and is history for rows written months ago, so it is left alone
     * rather than quietly given a second meaning — but it is worth knowing
     * that the two numbers beside each other have different provenance.
     */
    profile_depth: profileDepth(answers).percent,
    client_started_at: raw.client_started_at ?? null,
    client_submitted_at: new Date().toISOString(),
    received_at: new Date().toISOString(),
  };

  // Counts only — never phone numbers, names or free text (spec §19).
  console.info("[seed:profile]", {
    market_id: payload.market_id,
    source: payload.source,
    invite_valid: invite.valid,
    affinities: payload.social_affinities.length,
    relevance: payload.life_relevance.length,
    pending_options: payload.pending_options.length,
    completeness: payload.profile_completeness,
    has_phone: payload.phone !== null,
    phone_verified: payload.phone_verified,
    sms_consent: payload.sms_consent?.status ?? "none",
    pilot_launch_consent: payload.pilot_launch_consent?.status ?? "none",
    listening_ear_consent: payload.listening_ear_consent?.status ?? "none",
    wants_founding: payload.wants_founding,
    children: payload.children.length,
    allowance: payload.monthly_contact_allowance,
    allowance_mode: payload.allowance_mode,
    attribution: payload.attribution ?? "unset",
    schools_with_status: Object.keys(payload.school_status).length,
  });

  const result = await withDb((db) =>
    writeProfile(db, {
      invite_code: payload.invite_code,
      /* The resolved group, from the code the server validated — never from the
         body. Undefined for an env-var code or an unknown one, which is the same
         "no attribution" state as arriving with no code at all. */
      invite_id: invite.invite_id ?? null,
      market_id: payload.market_id,
      source: payload.source,
      is_test: payload.is_test,
      first_name: payload.first_name,
      last_name: payload.last_name,
      phone: payload.phone,
      phone_verified_at: payload.phone_verified_at,
      sms_consent: payload.sms_consent as ProfileConsent,
      pilot_launch_consent: payload.pilot_launch_consent as ProfileConsent,
      listening_ear_consent: payload.listening_ear_consent as ProfileConsent,
      recurring_messages_consent:
        payload.recurring_messages_consent as ProfileConsent,
      wants_founding: payload.wants_founding,
      neighborhood,
      /* Both resolved at the top of this handler, from the neighborhood the
         server validated — never from the body (11 Aug). */
      place_id: placeId,
      selected_zip: selectedZip,
      invited_by: invitedBy,
      inviter_relationship: inviterRelationship,
      inviter_relationship_note: inviterRelationshipNote,
      children: payload.children as never,
      child_ages_at_capture: payload.child_ages_at_capture,
      profile_captured_at: payload.profile_captured_at,
      allowance_mode: payload.allowance_mode as "fixed" | "as_relevant",
      monthly_contact_allowance: payload.monthly_contact_allowance,
      attribution: payload.attribution,
      aggregate_display: payload.aggregate_display,
      topic_preferences: payload.topic_preferences,
      topics_lived_experience: payload.topics_lived_experience,
      school_status: payload.school_status,
      time_in_area: payload.time_in_area,
      moved_from: payload.moved_from,
      invited_via_group: payload.invited_via_group,
      answers: payload.answers,
      /**
       * The privacy grants, taken from the **server-sanitised** answers rather
       * than from anywhere in the payload the client shapes.
       *
       * Same rule as the affinity graph (11 Aug): a permission decides who may be
       * told something about this parent, so the browser does not get to assert
       * one. `answers.shared_affiliations` has already been through
       * `cleanAffiliationRef`, and `resolveAffiliations` drops any ref that does
       * not name a real connection type.
       */
      shared_affiliations: answers.shared_affiliations,
      social_affinities: payload.social_affinities as never,
      life_relevance: payload.life_relevance as never,
      pending_options: payload.pending_options as never,
      profile_completeness: payload.profile_completeness,
      profile_depth: payload.profile_depth,
    }),
  );

  if (!result.persisted) {
    /**
     * `unconfigured` is the honest no-backend answer and must stay a 200: the
     * parent's answers are safe on their phone and the flow continues. A real
     * failure is a 502 — the screen tells them to try again rather than moving
     * on as though the profile were saved.
     */
    if (result.reason === "unconfigured") {
      return NextResponse.json({
        ok: true,
        contributor_id: randomUUID(),
        persisted: false,
      });
    }
    return NextResponse.json(
      { error: "Could not save the profile right now" },
      { status: 502 },
    );
  }

  console.info("[seed:profile] stored", result.data.counts);

  /* The parent's own referral link may have just been minted, and the invite
     table is cached for 60s per process — so the first friend to open it inside
     that minute would be told the code is unknown and arrive with no attribution
     and no referral. Dropped after the commit, never before: a read racing the
     transaction would refill the cache with the table as it was. */
  invalidateInvites();

  /* A new parent, told to the team after the response (30 Sep). Only the first
     capture of a profile, so a parent editing theirs never announces twice. */
  if (result.data.created) {
    const personId = result.data.person_id;
    after(() =>
      notifyAdmins(
        { kind: "parent", person_id: personId, neighborhood },
        { is_test: payload.is_test },
      ),
    );
  }

  /* The welcome text (2 Dec): the same words as a text opt-in, after the response, once per person
     (`welcomeOnce` — a parent who texted Pando first already has it). Only with the SMS box ticked and a
     number the server verified. */
  if (result.data.created && payload.sms_consent?.status === "opted_in" && payload.phone && payload.phone_verified) {
    const personId = result.data.person_id;
    const phone = payload.phone;
    after(() => welcomeOnce({ personId, phone, via: "web" }).then(() => undefined));
  }

  return NextResponse.json({
    ok: true,
    contributor_id: result.data.person_id,
    persisted: true,
    /**
     * The parent's own referral link, for the popup her third instruction asks
     * for. A **code**, not a URL: the browser composes the link, so the domain
     * lives in one place rather than being baked into a response.
     */
    referral_code: result.data.referral_code,
  });
}

/** The shape `lib/consent.ts` produces, narrowed for the repository. */
type ProfileConsent = { status: string; text_version: string; source?: string } | null;
