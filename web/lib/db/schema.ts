import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  char,
  date,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * The data model, in Drizzle.
 *
 * Ported from `supabase/migrations/0001_schema.sql`, which stays in the repo as
 * the applied baseline. This file is the source of truth from here on.
 *
 * The principle the SQL was written under still holds, and matters more now that
 * the logic sits in TypeScript rather than on an n8n canvas: **an invariant that
 * can be a constraint is a constraint.** Application code is where the rules are
 * expressed, but a CHECK is what makes a wrong write fail instead of storing
 * something unsafe. Every constraint below is load-bearing — the comment says
 * which invariant from CLAUDE.md it encodes. Do not relax one to make a query
 * pass.
 */

/* ── Types ──────────────────────────────────────────────────────────────────
   Enums only where the value set is safety-critical. Anything Janet may want to
   extend later (care_type, price_band, category) stays text + CHECK or free
   text, so adding a value is not a migration. */

export const foundingStatus = pgEnum("founding_status", [
  "none",
  "pending_founding",
  "founding",
  "request_invite",
]);
export const allowanceMode = pgEnum("allowance_mode", ["fixed", "as_relevant"]);
export const attributionMode = pgEnum("attribution_mode", [
  "anonymous_verified",
  "first_name_safe",
]);
export const provenance = pgEnum("provenance", [
  "parent_submitted",
  "admin_entered",
  "migrated",
]);
export const reviewStatus = pgEnum("review_status", [
  "pending_review",
  "needs_detail",
  "approved",
  "rejected",
]);
export const consentStatus = pgEnum("consent_status", [
  "mentioned",
  "invited",
  "consented",
  "declined",
  "revoked",
]);
export const shareKind = pgEnum("share_kind", [
  "activity",
  "caregiver",
  "place",
  "tip",
  /** Doctors & medical providers (8 Oct), `drizzle/0053`. */
  "doctor",
]);

/* ── 0. Invites (estimate 1.1) ────────────────────────────────────────────── */

/**
 * One invite per **group**, never per parent.
 *
 * The 31 Jul decision — reaffirmed 12 Aug against QC Answers Q3 — is that there is
 * no unique link per founding contributor. A row here is a parent group, shared by
 * everyone in it; the day a row means one person, cross-device resume, automatic
 * referral attribution and `/seed/[token]` arrive with it, and that is a different
 * decision that has been made twice already.
 *
 * The code is a **soft gate**, not authentication: it keeps the tool off the open
 * web and says which group a contributor came through. `SEED_INVITE_CODES` stays
 * as the fallback for an unconfigured database.
 */
export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** What goes in the URL: `?i=pta-field`. */
    code: text("code").notNull().unique(),
    marketId: text("market_id").notNull(),
    /** Shown to the parent, so it reads like a person wrote it. */
    label: text("label").notNull(),
    /**
     * Optional `market_options.parent_groups` value. When set, P6 confirms the
     * group instead of asking for it — and **only the parent's yes writes the
     * affinity edge**. A link that was forwarded out of the group is not evidence
     * that the person who opened it belongs to it.
     */
    groupOptionValue: text("group_option_value"),
    /**
     * Which of the three things this link points at (`drizzle/0034`).
     *
     * The row says it rather than leaving a reader to infer it from whichever
     * column happens to be full — and `invites_target_matches_kind` makes the
     * two agree, so a `personal` row cannot also claim a group.
     */
    kind: text("kind").notNull().default("group"),
    /**
     * A `market_options.schools` value. **Attribution only**, exactly like the
     * group value above: a link forwarded out of a school's WhatsApp group is
     * evidence somebody shared it, never that whoever opened it has a child
     * there, so no affinity edge is written from it and the 14 Aug hole stays
     * open and documented rather than quietly closed by a link.
     */
    schoolOptionValue: text("school_option_value"),
    /**
     * The parent whose own referral link this is.
     *
     * One row per parent, enforced by a partial unique index. `set null` on
     * delete rather than cascade: `people.invite_id` points here, and that is
     * how everyone who arrived through the link is attributed — deleting the
     * referrer must not take their arrivals' attribution with it.
     */
    /* `AnyPgColumn` because `people.invite_id` points back here: without the
       annotation Drizzle cannot infer either table and reports both as `any`. */
    referrerPersonId: uuid("referrer_person_id").references(
      (): AnyPgColumn => people.id,
      { onDelete: "set null" },
    ),
    active: boolean("active").notNull().default(true),
    /** The admin's own note: where it was posted, who runs the group. */
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdBy: text("created_by"),
  },
  (t) => [
    check("invites_code_check", sql`${t.code} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check("invites_kind_check", sql`${t.kind} in ('group','school','personal')`),
    check(
      "invites_target_matches_kind",
      sql`(${t.kind} = 'group' and ${t.schoolOptionValue} is null and ${t.referrerPersonId} is null)
          or (${t.kind} = 'school' and ${t.referrerPersonId} is null)
          or (${t.kind} = 'personal' and ${t.schoolOptionValue} is null and ${t.groupOptionValue} is null)`,
    ),
  ],
);

/* ── 1. Identity (estimate 1.1, 1.10 · invariants 10, 11) ─────────────────── */

/**
 * One person, one row, keyed by phone. "Contributor" is a derived status from
 * approved contributions, never a second table (invariant 10).
 */
export const people = pgTable(
  "people",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** E.164. Null = the anonymous path. */
    phone: text("phone").unique(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    marketId: text("market_id").notNull().default("pasadena"),
    neighborhood: text("neighborhood"),
    /**
     * The canonical SGV place (`lib/home-places.ts`), recorded at the moment the
     * parent answered — client §5, 9 Sep. Distinct from `neighborhood`, which
     * stays the finer answer: a Bungalow Heaven parent keeps the district and
     * carries `place_id = 'pasadena'` beside it.
     *
     * ⚠ Not derived from `market_options.area_slug`, though that resolves to
     * the same city today: that table is editable taxonomy, and the demand
     * number §5 exists to produce has to keep meaning the place it meant when
     * it was captured. See `drizzle/0039`.
     */
    placeId: text("place_id"),
    /**
     * Five digits, or null for every parent stored before the question asked
     * for one. Never a ZIP+4 — the +4 is a delivery route, and her own note is
     * *"No precise home address."*
     */
    selectedZip: text("selected_zip"),
    /** Moves with `selected_zip`, by CHECK. A ZIP that cannot be aged is a
     *  launch decision made on an answer of unknown vintage. */
    zipRecordedAt: timestamp("zip_recorded_at", { withTimezone: true }),
    inviteCode: text("invite_code"),
    /**
     * The resolved `invites` row, so "which group delivered contributors" is a
     * join rather than string-matching `invite_code`. Null is ordinary: no code,
     * a retired one, or a parent who arrived before invites existed.
     */
    inviteId: uuid("invite_id").references(() => invites.id, {
      onDelete: "set null",
    }),
    /** P6: which group the link came from — the parent's own answer, not the link's. */
    invitedViaGroup: text("invited_via_group"),
    /**
     * Invite provenance (client §1, 9 Sep). See `drizzle/0040`.
     *
     * ⚠ All three are written **once** and never moved: a parent who edits
     * their profile later, or opens a second link, keeps the provenance of the
     * invitation that actually brought them.
     *
     * `invitedBy` is null for most arrivals and that is correct — an invite is
     * per group, and only `kind = 'personal'` has a person behind it.
     */
    invitedBy: text("invited_by"),
    /** When the invitation was taken up — never when it was sent, which Pando
     *  cannot know: the parent sends a personal link themselves. */
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    /** When it produced a founding contributor. Stamped by `founding.approve`. */
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    /** When an admin recorded the launch reward as paid, and who. Both or neither
     *  (`reward_paid_pair`). Set by `contributor.reward_paid`; null = not paid. */
    rewardPaidAt: timestamp("reward_paid_at", { withTimezone: true }),
    rewardPaidBy: text("reward_paid_by"),
    /** 'link' | 'qr' | 'direct' */
    source: text("source"),
    /** P8a */
    timeInArea: text("time_in_area"),
    /** P8b */
    movedFrom: text("moved_from"),

    /**
     * P13 + the disclosed aggregate rule. Display only: matching always uses the
     * full profile (client's design rule 7).
     */
    attribution: attributionMode("attribution"),
    aggregateDisplay: boolean("aggregate_display").notNull().default(true),

    /**
     * P14. Null allowance with mode 'as_relevant' means spacing and relevance
     * rules alone decide — the send layer must not invent a number.
     */
    monthlyContactAllowance: integer("monthly_contact_allowance"),
    allowanceMode: allowanceMode("allowance_mode").notNull().default("fixed"),

    /**
     * P12 — what this parent is willing to be asked about. It decides which
     * questions Pando brings them, so it is a first-class column, not something
     * to re-derive from `raw_answers` later. The lived-experience half is kept
     * separately because it is the sensitive one: it is about willingness to
     * help, never about whether they went through it.
     */
    topicPreferences: text("topic_preferences")
      .array()
      .notNull()
      .default(sql`'{}'`),
    topicsLivedExperience: text("topics_lived_experience")
      .array()
      .notNull()
      .default(sql`'{}'`),

    /**
     * Which path they took at the entry screen. `founding = 'none'` implies it,
     * but the funnel question "how many chose anonymous" deserves a real answer.
     */
    wantsFounding: boolean("wants_founding").notNull().default(true),

    /**
     * Every tap, as captured. Not a substitute for the derived tables — matching
     * never reads this — but it is the answer to "what did the parent actually
     * choose", including their skipped list and their free-text "other" entries.
     */
    rawAnswers: jsonb("raw_answers"),
    childAgesAtCapture: integer("child_ages_at_capture").array(),

    /** A server fact from a completed OTP, never a claim from a browser. */
    phoneVerifiedAt: timestamp("phone_verified_at", { withTimezone: true }),
    founding: foundingStatus("founding").notNull().default("none"),
    profileCompleteness: integer("profile_completeness").notNull().default(0),
    /**
     * `profileDepth` — the whole questionnaire, as if the optional fork had
     * been opened. **Not interchangeable with the line above**, which counts
     * only the screens this parent was shown and therefore reports 100% for
     * somebody who tapped Continue and answered two questions. This one gates
     * Founding and the reward (`drizzle/0045`); that one is history and is read
     * by the admin on rows written months ago, so neither may take the other's
     * formula.
     */
    profileDepth: integer("profile_depth").notNull().default(0),
    profileCapturedAt: timestamp("profile_captured_at", { withTimezone: true }),
    isTest: boolean("is_test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /**
     * Widened by 0013 (18 Aug): 1/3/5 → 5/10, the reciprocity agreement's own
     * numbers. Not a renumbering — 1 and 3 are gone because "Just 1 · Basic
     * access" is gone, the same rule the app-level validation in
     * `/api/seed/profile` already enforces. The two must never disagree, or a
     * value the route accepts would abort the whole write here instead.
     */
    check(
      "allowance_shape",
      sql`(${t.allowanceMode} = 'as_relevant' and ${t.monthlyContactAllowance} is null) or (${t.allowanceMode} = 'fixed' and ${t.monthlyContactAllowance} in (5,10))`,
    ),
    /* Nothing about a named parent is stored before verification (invariant 11). */
    check(
      "verified_if_named",
      sql`${t.phone} is null or ${t.phoneVerifiedAt} is not null`,
    ),
    index("people_market_idx")
      .on(t.marketId)
      .where(sql`not is_test`),
    index("people_founding_idx")
      .on(t.founding)
      .where(sql`not is_test`),
    index("people_created_idx").on(sql`${t.createdAt} desc`),
  ],
);

/**
 * Consents are append-only records, never booleans: the wording version and the
 * timestamp are the artefact. Bumping wording means a new text_version, never an
 * edit (web/lib/consent.ts).
 */
export const consents = pgTable(
  "consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    scope: text("scope").notNull(),
    status: text("status").notNull(),
    source: text("source").notNull(),
    textVersion: text("text_version").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /**
     * Widened by 0004 for 2C (the caregiver's own four permissions, G2/G8–G10)
     * by 0012 for the listening-ear opt-in (18 Aug), and by 0028 for the
     * recurring-messages opt-in (2 Sep) — this line was missed then, so a
     * `drizzle-kit generate` would have proposed dropping `sms_recurring`.
     * And by 0057 for `pilot_launch`, the optional second tick on /join (14 Oct).
     */
    check(
      "consents_scope_check",
      sql`${t.scope} in ('sms','sms_recurring','follow_up','blast','reference','caregiver_profile','caregiver_listing','caregiver_introduction','caregiver_reference','listening_ear','pilot_launch','digest')`,
    ),
    check(
      "consents_status_check",
      sql`${t.status} in ('opted_in','declined','revoked')`,
    ),
    index("consents_person_idx").on(
      t.personId,
      t.scope,
      sql`${t.capturedAt} desc`,
    ),
  ],
);

/**
 * The list the send layer reads first (invariant 6, step 1). STOP writes here;
 * START and UNSTOP are the only keywords that clear it — never YES, because
 * "yes" is an answer to a Network Ask.
 */
export const smsOptOuts = pgTable("sms_opt_outs", {
  phone: text("phone").primaryKey(),
  keyword: text("keyword").notNull(),
  optedOutAt: timestamp("opted_out_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  /** 12.3 — START. Opted out unless this is later than optedOutAt. */
  optedInAt: timestamp("opted_in_at", { withTimezone: true }),
});

/* ── 2. Children and matching (estimate 1.3) ─────────────────────────────── */

/**
 * Birth years, not ages (client, explicit). due_year_precision records that an
 * expecting parent's year was assumed from the capture date, not asked.
 */
export const children = pgTable(
  "children",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    birthYear: integer("birth_year"),
    /* 3 Sep, drizzle/0031. Optional: the year is the required tap and this
       sharpens the age band at a year boundary. */
    birthMonth: integer("birth_month"),
    expecting: boolean("expecting").notNull().default(false),
    dueYear: integer("due_year"),
    dueYearPrecision: text("due_year_precision"),
    /* 16 Sep, drizzle/0043. When an expecting parent said the baby is due. */
    dueMonth: integer("due_month"),
  },
  (t) => [
    check(
      "children_due_year_precision_check",
      sql`${t.dueYearPrecision} in ('assumed_capture_year','stated')`,
    ),
    check(
      "year_shape",
      sql`(${t.expecting} and ${t.birthYear} is null and ${t.dueYear} is not null) or (not ${t.expecting} and ${t.birthYear} is not null)`,
    ),
    index("children_person_idx").on(t.personId),
  ],
);

/**
 * Weights are resolved from config at query time (spec §18.1 wins over §8.1), so
 * weight_at_capture is informational: nothing may join on it.
 */
export const socialAffinities = pgTable(
  "social_affinities",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    affinityType: text("affinity_type").notNull(),
    affinityValue: text("affinity_value").notNull(),
    weightAtCapture: integer("weight_at_capture"),
    /**
     * For the edges that belong to a child rather than to the household —
     * school, class, camp. Two families at "the same school" nine years apart
     * are not the match this edge is for.
     */
    childBirthYears: integer("child_birth_years").array(),
  },
  (t) => [
    primaryKey({ columns: [t.personId, t.affinityType, t.affinityValue] }),
    index("social_affinities_lookup_idx").on(t.affinityType, t.affinityValue),
  ],
);

export const lifeRelevance = pgTable(
  "life_relevance",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    dimension: text("dimension").notNull(),
    value: text("value").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.personId, t.dimension, t.value] }),
    check(
      "life_relevance_dimension_check",
      sql`${t.dimension} in ('budget','logistics','family_setup','childcare','tenure','trust_circle')`,
    ),
  ],
);

/** Weights as data, so a change is a config edit and not a migration. */
export const affinityWeights = pgTable(
  "affinity_weights",
  {
    affinityType: text("affinity_type").primaryKey(),
    weight: integer("weight").notNull(),
  },
  (t) => [check("affinity_weights_weight_check", sql`${t.weight} > 0`)],
);

/**
 * The matcher's scalar knobs — everything that is not a per-connection weight.
 *
 * One row per setting rather than one column per setting, so the next knob is a
 * row and not a migration. `affinity_weights` could not hold this one: its
 * column is `integer` and the context step is 0.5.
 */
export const matchingSettings = pgTable(
  "matching_settings",
  {
    key: text("key").primaryKey(),
    /** `numeric` comes back from the driver as a **string**. Parse it. */
    value: numeric("value", { precision: 4, scale: 2 }).notNull(),
  },
  (t) => [
    /* A typo would otherwise create a setting nothing reads and nothing
       reports: the admin saves 0.8, the page shows 0.8, and the scorer uses the
       default for ever. */
    check("matching_settings_key_check", sql`${t.key} in ('relevance_step')`),
    check("matching_settings_value_check", sql`${t.value} >= 0 and ${t.value} <= 5`),
  ],
);

/** P5: a former school is a different signal from a current one, and both matter. */
export const personSchools = pgTable(
  "person_schools",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    optionValue: text("option_value").notNull(),
    status: text("status").notNull(),
    /**
     * Whose school it is, by the birth year the parent tapped (P4). Null when
     * they skipped the attribution or there is only one child — the question is
     * only asked when it has more than one possible answer.
     */
    childBirthYears: integer("child_birth_years").array(),
  },
  (t) => [
    primaryKey({ columns: [t.personId, t.optionValue] }),
    check(
      "person_schools_status_check",
      sql`${t.status} in ('current','former','not_yet','homeschool')`,
    ),
  ],
);

/* ── 3. Taxonomy (estimate 2.6) ──────────────────────────────────────────── */

/**
 * Per-affiliation visibility — the client's Privacy Guidance §A (24 Aug).
 *
 * One row per (person, connection): may Pando say "a parent at your golf club"
 * about them for *this* connection. Her rule is that the permission is per
 * affiliation, not per person — share the school, keep the club private.
 *
 * **Not re-derived.** Every other derived table here is deleted and rewritten on
 * each profile save, because an affinity is a computed fact. This one is a
 * recorded consent with a wording version and a timestamp, so rewriting it would
 * reset the evidence §I asks us to keep. `repo/profile.ts` upserts grants and
 * *revokes* what is no longer granted, stamping `revoked_at` — §G: "Record the
 * effective time of the change."
 *
 * Deliberately not a foreign key to `social_affinities`: that table *is*
 * re-derived, and a permission must outlive our copy of the graph.
 */
export const affiliationVisibility = pgTable(
  "affiliation_visibility",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    /** Same vocabulary as `social_affinities.affinity_type`. */
    affiliationType: text("affiliation_type").notNull(),
    affiliationValue: text("affiliation_value").notNull(),
    /** `private` | `shared_anonymously`. Identity sharing is never stored here. */
    visibility: text("visibility").notNull().default("private"),
    consentTextVersion: text("consent_text_version"),
    consentedAt: timestamp("consented_at", { withTimezone: true }),
    /** Kept, never deleted: the audit question is "what was allowed, when". */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({
      columns: [t.personId, t.affiliationType, t.affiliationValue],
    }),
    check(
      "affiliation_visibility_state_check",
      sql`${t.visibility} in ('private','shared_anonymously')`,
    ),
    /* Sharing needs evidence — which words, and when — exactly as caregiver
       consent does. A shared row with neither could not be defended. */
    check(
      "affiliation_visibility_consent_evidence",
      sql`${t.visibility} <> 'shared_anonymously'
          or (${t.consentTextVersion} is not null and ${t.consentedAt} is not null)`,
    ),
    /* Revoking returns it to private, in the same row. Otherwise every reader
       would have to remember to check two columns — which is how a revoked
       permission gets used once. */
    check(
      "affiliation_visibility_revoked_is_private",
      sql`${t.revokedAt} is null or ${t.visibility} = 'private'`,
    ),
  ],
);

export const marketOptions = pgTable(
  "market_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    marketId: text("market_id").notNull(),
    category: text("category").notNull(),
    optionValue: text("option_value").notNull(),
    label: text("label").notNull(),
    bands: text("bands").array(),
    /**
     * May this option be *selected* at all. Distinct from `status` and
     * `starter` on purpose — see drizzle/0014. A closed school stays `active`
     * because a former pupil's stored answer resolves against this row.
     */
    active: boolean("active").notNull().default(true),
    /** Search tolerance: "Poly", "LCHS", "CPG". Never displayed. */
    aliases: text("aliases").array().notNull().default(sql`'{}'`),
    /** City or area. Ranking only — never an eligibility filter (client, 24 Aug). */
    area: text("area"),
    /** "K-12 school", "Preschool", "Activity provider", "Church"… Metadata. */
    entityType: text("entity_type"),
    /** Clubs only: the two visible groups inside the one question. */
    section: text("section"),
    /** Curated into the 8-12 tap-first set. Only a live record may be one. */
    starter: boolean("starter").notNull().default(false),
    /** active | paused | closed | unverified. Gates starter eligibility. */
    status: text("status").notNull().default("active"),
    sourceUrl: text("source_url"),
    lastVerifiedAt: date("last_verified_at"),
    /** Typed by a human, so a periodic refresh must not drop it. */
    userAdded: boolean("user_added").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("market_options_market_id_category_option_value_key").on(
      t.marketId,
      t.category,
      t.optionValue,
    ),
    index("market_options_lookup_idx")
      .on(t.marketId, t.category)
      .where(sql`active`),
  ],
);

/**
 * "Other" answers are not matchable until an admin promotes them (invariant 9).
 * Nothing in a matching or answering path may read this table.
 */
export const pendingOptions = pgTable(
  "pending_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    marketId: text("market_id").notNull(),
    category: text("category").notNull(),
    submittedValue: text("submitted_value").notNull(),
    submittedBy: uuid("submitted_by").references(() => people.id, {
      onDelete: "set null",
    }),
    occurrences: integer("occurrences").notNull().default(1),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "pending_options_status_check",
      sql`${t.status} in ('pending','approved','rejected')`,
    ),
    unique("pending_options_market_id_category_submitted_value_key").on(
      t.marketId,
      t.category,
      t.submittedValue,
    ),
  ],
);

/* ── 4. Contributions (estimate 1.4–1.6, 1.8, 2.4) ───────────────────────── */

/**
 * The card exactly as captured, never edited. Corrections re-send the same
 * client_id and overwrite `fields`; the curated rows below are what an admin
 * edits. This is the answer to "did the parent actually say that".
 */
export const submissions = pgTable(
  "submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The idempotency key. */
    clientId: text("client_id").notNull().unique(),
    personId: uuid("person_id").references(() => people.id, {
      onDelete: "set null",
    }),
    kind: shareKind("kind").notNull(),
    fields: jsonb("fields").notNull(),
    isTest: boolean("is_test").notNull().default(false),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("submissions_person_idx").on(t.personId, sql`${t.receivedAt} desc`),
  ],
);

/**
 * **The subject of a recommendation** — an activity, a camp, a place or a tip.
 * Renamed from `places` on 12 Aug (drizzle 0009): the structure was right and the
 * word was wrong, because a music class is not a place and a piece of advice
 * certainly isn't.
 *
 * Not to be confused with `submissions`, which is the raw card exactly as it was
 * typed. A submission is an event — "did the parent actually say that". A share is
 * the thing it was about, and five parents recommending one class is five
 * `share_contributions` rows against one `shares` row.
 *
 * Activities, camps, places and tips share one subject table: they differ by
 * `kind`, not by shape, and an admin reviews them in one queue.
 */
export const shares = pgTable(
  "shares",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    marketId: text("market_id").notNull(),
    kind: shareKind("kind").notNull(),
    name: text("name").notNull(),
    venue: text("venue"),
    neighborhoods: text("neighborhoods").array(),
    ageBands: text("age_bands").array(),
    /** park | library | … (place cards) */
    placeType: text("place_type"),
    /** tip cards */
    topic: text("topic"),
    /**
     * What a parent would ask about to reach this - a `market_options.focus`
     * value, set by the extraction pass the first time it scores a card.
     *
     * ⚠ **There is no admin control for it yet**, so a wrong tag is corrected by
     * `npm run focus:backfill -- --retag` or by hand. That is the gap to close
     * next: the developer chose the model over an admin for this (4 Sep) with
     * the error rate stated, and correction is the other half of that bargain.
     *
     * Distinct from `topic` above, which is the tip script's own question and a
     * different vocabulary. No CHECK on purpose: the values live in
     * `market_options`, so one here would be a second copy of a list this code
     * does not own. See `drizzle/0032`.
     */
    focus: text("focus"),
    /**
     * Doctor records only (8 Oct, `drizzle/0054`): whether the provider could be
     * found, checked after the card is saved (`lib/server/provider-check.ts`).
     *
     * `npi` = an NPPES record names them, one or several (since 9 Oct,
     * `drizzle/0055`) · `web` = found on the open web ·
     * `not_found` = neither · `license` = the DCA step's result before 9 Oct. Null = not checked yet (no key,
     * or the check has not run). It informs the admin and gates nothing: a
     * `not_found` record is still approvable, because the check can miss.
     */
    providerCheck: text("provider_check"),
    providerCheckedAt: timestamp("provider_checked_at", { withTimezone: true }),
    /** The page the check matched on — the admin's way to see it for themselves. */
    providerCheckUrl: text("provider_check_url"),
    /** The claim a running check holds, so one doctor is never searched twice at once. */
    providerCheckStartedAt: timestamp("provider_check_started_at", { withTimezone: true }),
    /** The page this record's facts come from, and its last approved check (0071, Pando MCP). */
    sourceUrl: text("source_url"),
    sourceCheckedAt: timestamp("source_checked_at", { withTimezone: true }),
    /** confirmed | stale | unreachable; null = never checked. Gates nothing. */
    sourceCheck: text("source_check"),
    /**
     * The client's sub-category (9 Oct, `drizzle/0056`): which of the
     * button's sub-categories the chat classified the card into — activities,
     * classes, camps · places, restaurants, schools · doctors, specialists,
     * parties · tips, products (`lib/seed-chat/subcategories.ts`). Null = asked
     * as the general category, or saved before 9 Oct. Text + CHECK, not an enum:
     * it is a taxonomy, and the client adds to it.
     */
    subcategory: text("subcategory"),
    status: reviewStatus("status").notNull().default("pending_review"),
    provenance: provenance("provenance").notNull().default("parent_submitted"),
    confidence: numeric("confidence", { precision: 3, scale: 2 }),

    /**
     * Spec v3.2 §17.1 — the pre-launch golden-answer pass. An admin marks the
     * records already complete enough to answer a common local question with no
     * Blast behind them, prioritised by the demand signals in `demand_signals`.
     *
     * Set only by an admin (`place.answer_ready`), and only on an approved place:
     * the CHECK below is what stops it becoming a route for unreviewed parent
     * text to reach an answer.
     */
    answerReady: boolean("answer_ready").notNull().default(false),

    /** Freshness (v3.2 pings). last_confirmed_at is what a ping refreshes. */
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true }),
    lastPingedAt: timestamp("last_pinged_at", { withTimezone: true }),
    freshnessState: text("freshness_state").notNull().default("fresh"),
    validatedCount: integer("validated_count").notNull().default(0),
    isTest: boolean("is_test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("shares_kind_check", sql`${t.kind} <> 'caregiver'`),
    /* "Good enough to answer with" must be a superset of "a human read it". */
    check(
      "shares_answer_ready_check",
      sql`not ${t.answerReady} or ${t.status} = 'approved'`,
    ),
    check(
      "shares_confidence_check",
      sql`${t.confidence} is null or (${t.confidence} >= 0 and ${t.confidence} <= 1)`,
    ),
    check(
      "shares_freshness_state_check",
      sql`${t.freshnessState} in ('fresh','ageing','stale')`,
    ),
    check(
      "shares_provider_check_check",
      sql`${t.providerCheck} is null or ${t.providerCheck} in ('license','npi','web','not_found')`,
    ),
    check(
      "shares_subcategory_check",
      sql`${t.subcategory} is null or ${t.subcategory} in ('activities','classes','camps','places','restaurants','schools','doctors','specialists','parties','tips','products')`,
    ),
    index("shares_market_idx")
      .on(t.marketId, t.kind, t.status)
      .where(sql`not is_test`),
    index("shares_name_trgm_idx").using(
      "gin",
      sql`lower(${t.name}) gin_trgm_ops`,
    ),
  ],
);

/**
 * One parent's experience of one place. R1–R11 land here, so five parents
 * recommending the same class is five rows and one place.
 */
export const shareContributions = pgTable(
  "share_contributions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shareId: uuid("share_id")
      .notNull()
      .references(() => shares.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => people.id, {
      onDelete: "set null",
    }),
    submissionId: uuid("submission_id").references(() => submissions.id, {
      onDelete: "set null",
    }),

    /**
     * R2. The label system and Founding eligibility both rest on this column: a
     * secondhand contribution is welcome, labelled, and never qualifying.
     */
    firsthand: boolean("firsthand").notNull(),
    childAgeAtTime: integer("child_age_at_time").array(),
    /** current | recent | over_year | unsure */
    lastThere: text("last_there"),
    howMuch: text("how_much"),
    /** yes | yes_with_caveats | probably_not | no */
    recommendation: text("recommendation"),
    whatMakesItGreat: text("what_makes_it_great"),
    caveat: text("caveat"),
    /**
     * R7: "nothing comes to mind" counts as answered, and Founding depends on
     * the distinction between answered-and-empty and never-asked.
     */
    caveatAnswered: boolean("caveat_answered").notNull().default(false),
    whoFor: text("who_for"),
    whoNotFor: text("who_not_for"),
    priceBand: text("price_band"),
    /** per_class | per_session | per_month | per_term | per_camp_week */
    priceUnit: text("price_unit"),
    /** great_value | fair | pricey_worth_it | pricey_not_worth_it | free */
    worthIt: text("worth_it"),
    followUpOk: boolean("follow_up_ok").notNull().default(false),
    /** tip cards keep their one sentence here */
    tipText: text("tip_text"),
    /**
     * The last question on a card (17 Sep): anything else, in their words.
     *
     * ⚠ The one free-text column with **no meaning attached** — every other
     * one on this table is read for what it means (`what_makes_it_great` is
     * the reason `hasReason` gates the reward on, `caveat` is rendered as a
     * reason to hesitate, `tip_text` as advice), so nothing may start
     * inferring from this one without saying so here first.
     */
    extraNote: text("extra_note"),
    /**
     * Doctor cards only (8 Oct, `drizzle/0054`). `visit_reason`: routine |
     * illness | ongoing | specialist | other — what the family saw them for.
     * `appointment_ease`: easy | manageable | difficult | not_sure (optional).
     */
    visitReason: text("visit_reason"),
    appointmentEase: text("appointment_ease"),
    /**
     * The sub-categories' own questions (9 Oct, `drizzle/0056`), each on the
     * unified column that means it, whichever card asked:
     *
     *  - `used_for` — "What did you see or use them for?" (Specialists);
     *  - `timing_note` — when or how long: a camp's hours, a restaurant's best
     *    time with children;
     *  - `detail_note` — the one extra question a sub-category asks: a
     *    restaurant "good for the adults too", a product "what you'd buy
     *    instead", a party vendor's setup; the admin labels it by sub-category;
     *  - `amenities` — a restaurant's practical chips (`RESTAURANT_AMENITIES`).
     */
    usedFor: text("used_for"),
    timingNote: text("timing_note"),
    detailNote: text("detail_note"),
    amenities: text("amenities").array(),

    /**
     * May this one recommendation carry the contributor's first name?
     * (`drizzle/0038`, the client's per-recommendation toggle of 10 Sep.)
     *
     * ⚠ False is the default at every layer — the column, the card and the
     * composer — because naming a parent is the one mistake this field can
     * make. `people.attribution` is the standing *default* the toggle starts
     * from; this is the decision, and only this is read when an answer is
     * composed.
     */
    showFirstName: boolean("show_first_name").notNull().default(false),

    /**
     * 1.8's score for *this contribution's* free text — not for the place. The
     * extractor reads `what_makes_it_great` / `caveat` / `tip_text` / `who_for` /
     * `who_not_for`, all of which live on this row, and the admin's
     * "Low confidence" filter counts contributions below 0.6.
     *
     * Null is a real state and must stay nullable: no API key, a pure-tap card
     * with nothing to judge, or a declined classification all leave it unset, and
     * a guessed number would sort a card out of the queue meant to catch it.
     */
    confidence: numeric("confidence", { precision: 3, scale: 2 }),
    /**
     * One sentence from the same pass, saying *why* the score is what it is —
     * stored for every scored card, not only the ones that tripped a flag, so a
     * number an admin is asked to act on always comes with its reasoning.
     *
     * Never a quote of the parent (the prompt forbids it) and never a summary to
     * publish: this is written for the person reviewing, and it is cleared
     * whenever the score is, because a reason for a sentence that has since been
     * edited is worse than none.
     */
    confidenceNote: text("confidence_note"),

    status: reviewStatus("status").notNull().default("pending_review"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
    /**
     * The one sentence an admin typed for `contribution.needs_detail` — what was
     * actually asked. Without it the question lived only in `audit_log.after`,
     * where nobody reviewing the queue would think to look for it; the screen's
     * own copy promises the card "stays in the queue until they answer", which
     * is only true if the question is still readable when they come back to it.
     */
    needsDetailNote: text("needs_detail_note"),
    isTest: boolean("is_test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /**
     * A band without a unit is unusable: $100/month and $100/term are different
     * recommendations.
     */
    check(
      "price_shape",
      sql`${t.priceBand} is null or ${t.priceBand} in ('free','prefer_not_to_say') or ${t.priceUnit} is not null`,
    ),
    check(
      "share_contributions_confidence_check",
      sql`${t.confidence} is null or (${t.confidence} >= 0 and ${t.confidence} <= 1)`,
    ),
    /* One parent, one contribution per place. A correction upserts, never doubles. */
    unique("share_contributions_share_id_submission_id_key").on(
      t.shareId,
      t.submissionId,
    ),
    index("share_contributions_share_idx").on(t.shareId),
    index("share_contributions_person_idx").on(t.personId, t.status),
    index("share_contributions_review_idx")
      .on(t.status, t.createdAt)
      .where(sql`not is_test`),
  ],
);

/* ── 5. Caregivers (estimate 1.6, 2.5, 2C · invariants 1, 2, 12, 13, 14) ─── */

/**
 * The visibility ladder: mentioned → invited → consented → discoverable →
 * introducible. It only ever increases, and only by the caregiver's own action.
 * Note what is absent: no phone, no email, no address. Pando does not contact a
 * nominated caregiver and stores no way to (invariant 13).
 */
export const caregivers = pgTable(
  "caregivers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    marketId: text("market_id").notNull(),
    firstName: text("first_name").notNull(),
    lastInitial: char("last_initial", { length: 1 }),
    isAdult: boolean("is_adult").notNull(),
    consentStatus: consentStatus("consent_status").notNull().default("mentioned"),
    active: boolean("active").notNull().default(false),
    discoverable: boolean("discoverable").notNull().default(false),
    introducible: boolean("introducible").notNull().default(false),
    /** Set only by the caregiver's own flow (2C), when she creates her profile. */
    profilePersonId: uuid("profile_person_id").references(() => people.id, {
      onDelete: "set null",
    }),
    /** { method, note, at } — required to reach 'consented'. */
    consentEvidence: jsonb("consent_evidence"),
    provenance: provenance("provenance").notNull().default("parent_submitted"),
    isTest: boolean("is_test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /* No minors, ever. Not "stored as pending" — refused (invariant 2). */
    check("adults_only", sql`${t.isAdult}`),
    /* Invariant 1 as a constraint, not a hope. */
    check(
      "visibility_requires_consent",
      sql`(not ${t.active} and not ${t.discoverable} and not ${t.introducible}) or ${t.consentStatus} = 'consented'`,
    ),
    check("ladder_order", sql`not ${t.introducible} or ${t.discoverable}`),
    /* Recording consent requires evidence (31 Jul decision). */
    check(
      "consent_needs_evidence",
      sql`${t.consentStatus} <> 'consented' or ${t.consentEvidence} is not null`,
    ),
    index("caregivers_market_idx")
      .on(t.marketId, t.consentStatus)
      .where(sql`not is_test`),
    index("caregivers_name_trgm_idx").using(
      "gin",
      sql`lower(${t.firstName}) gin_trgm_ops`,
    ),
  ],
);

/** One nomination by one parent (C1–C11). */
export const caregiverNominations = pgTable(
  "caregiver_nominations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caregiverId: uuid("caregiver_id")
      .notNull()
      .references(() => caregivers.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => people.id, {
      onDelete: "set null",
    }),
    submissionId: uuid("submission_id").references(() => submissions.id, {
      onDelete: "set null",
    }),

    /** C1, the hard gate. */
    workedForFamily: boolean("worked_for_family").notNull(),
    /** C2 */
    careType: text("care_type"),
    howKnown: text("how_known"),
    howLong: text("how_long"),
    /** C3. Also answers "are they still employed by you": `current`. */
    lastWorked: text("last_worked"),
    /**
     * Stage 1 of the Product Strategy's caregiver ladder: "schedule pattern …
     * rate, hours and benefits". The band alone cannot separate a guaranteed-hours
     * 40-hour role from ten hours of date nights, and pay benchmarking (C9) on the
     * first without the second is a misleading aggregate rather than a useful one.
     * All three are skippable.
     */
    schedulePattern: text("schedule_pattern").array(),
    hoursPerWeek: text("hours_per_week"),
    benefits: text("benefits").array(),
    /** C4 */
    caredForAges: text("cared_for_ages").array(),
    /** C5, closed */
    strengths: text("strengths").array(),
    inTheirWords: text("in_their_words"),
    /** C6a */
    goodFitFor: text("good_fit_for").array(),
    /** C6a, shareable after review */
    caveat: text("caveat"),
    /** C7 */
    hireAgain: text("hire_again"),
    /** C10 */
    needsHorizon: text("needs_horizon"),
    needsChangeType: text("needs_change_type"),
    recontactOk: boolean("recontact_ok").notNull().default(false),
    /** C9 */
    payBand: text("pay_band"),
    /** A separate decision from the band itself. */
    payBenchmarkConsent: boolean("pay_benchmark_consent")
      .notNull()
      .default(false),
    /** C8, from the parent not the caregiver. */
    referenceWilling: text("reference_willing"),
    /** C11 */
    inviteSentByParent: boolean("invite_sent_by_parent").notNull().default(false),
    /**
     * The token in the invite this card produced (`drizzle/0049`). It names the
     * *recommendation*, never a way to reach the caregiver (invariant 13).
     */
    inviteToken: text("invite_token"),

    reviewHold: boolean("review_hold").notNull().default(false),
    holdReasons: text("hold_reasons")
      .array()
      .notNull()
      .default(sql`'{}'`),
    status: reviewStatus("status").notNull().default("pending_review"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
    isTest: boolean("is_test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "caregiver_nominations_hire_again_check",
      sql`${t.hireAgain} in ('yes','hesitant','no')`,
    ),
    /* Firsthand only. A secondhand nomination is refused, not stored weaker
       (invariant 14). */
    check("firsthand_only", sql`${t.workedForFamily}`),
    /* Anything short of a clear yes cannot be released automatically. */
    check(
      "hold_when_hesitant",
      sql`${t.hireAgain} is null or ${t.hireAgain} = 'yes' or ${t.reviewHold}`,
    ),
    unique("caregiver_nominations_caregiver_id_submission_id_key").on(
      t.caregiverId,
      t.submissionId,
    ),
    index("caregiver_nominations_cg_idx").on(t.caregiverId),
    index("caregiver_nominations_review_idx")
      .on(t.status, t.reviewHold, t.createdAt)
      .where(sql`not is_test`),
  ],
);

/**
 * C6b, and the reason behind a hesitant C7. Never shown to a family, never shown
 * to the caregiver, never AI-summarized — and in its own table so that
 * `select * from caregiver_nominations` cannot leak it (invariant 12).
 */
export const restrictedNotes = pgTable(
  "restricted_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nominationId: uuid("nomination_id")
      .notNull()
      .references(() => caregiverNominations.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "restricted_notes_kind_check",
      sql`${t.kind} in ('private_note','hesitation_reason')`,
    ),
    index("restricted_notes_nom_idx").on(t.nominationId),
  ],
);

/** 2C, G3–G7. Created by the caregiver herself, after G2 consent. */
export const caregiverProfiles = pgTable("caregiver_profiles", {
  caregiverId: uuid("caregiver_id")
    .primaryKey()
    .references(() => caregivers.id, { onDelete: "cascade" }),
  rolesWanted: text("roles_wanted").array(),
  ageExperience: text("age_experience").array(),
  /** Same closed list as the parent's nomination — see lib/caregiver-options.ts. */
  strengths: text("strengths").array(),
  areasServed: text("areas_served").array(),
  drives: boolean("drives"),
  daysAvailable: text("days_available").array(),
  hoursNote: text("hours_note"),
  rateBand: text("rate_band"),
  /** A window, not a date: "available from August 2027" goes stale silently. */
  availableFrom: text("available_from"),
  openToReferenceIntros: boolean("open_to_reference_intros")
    .notNull()
    .default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * 2C — a caregiver's self-registration, before an admin has decided which
 * nomination it belongs to.
 *
 * Deliberately **not** a `caregivers` row. The invite is one shared link with no
 * token (there is no contact detail to key one against — invariant 13), so a
 * caregiver arrives unlinked and we cannot know which nomination is theirs;
 * matching on a first name and an initial is the one thing `cards.ts` already
 * refuses to do. And the client's rule is that a caregiver reaches Pando only
 * through a parent's invite, so a self-made listing must not exist: a claim is
 * invisible to every answering path until a human attaches it.
 *
 * `drizzle/0004_caregiver_claims.sql` carries the long version of the reasoning.
 */
export const caregiverClaims = pgTable(
  "caregiver_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** G1. Their own identity, verified — invariant 10 applies to them too. */
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    marketId: text("market_id").notNull().default("pasadena"),
    firstName: text("first_name").notNull(),
    lastInitial: char("last_initial", { length: 1 }),
    rolesWanted: text("roles_wanted").array().notNull().default([]),
    ageExperience: text("age_experience").array().notNull().default([]),
    /** Same ids as the parent side, or a claim and a nomination never meet. */
    strengths: text("strengths").array().notNull().default([]),
    areasServed: text("areas_served").array().notNull().default([]),
    drives: boolean("drives"),
    daysAvailable: text("days_available").array().notNull().default([]),
    hoursNote: text("hours_note"),
    rateBand: text("rate_band"),
    availableFrom: text("available_from"),
    /** G8–G10 — three decisions, never one visibility level. */
    openToReferenceIntros: boolean("open_to_reference_intros")
      .notNull()
      .default(false),
    appearInAnswers: boolean("appear_in_answers").notNull().default(false),
    openToIntroductions: boolean("open_to_introductions")
      .notNull()
      .default(false),
    consentTextVersion: text("consent_text_version").notNull(),
    status: text("status").notNull().default("pending"),
    linkedCaregiverId: uuid("linked_caregiver_id").references(
      () => caregivers.id,
      { onDelete: "set null" },
    ),
    /**
     * The recommendation this sign-up arrived through, resolved server-side from
     * the invite token (`drizzle/0049`). Null for somebody who came to the bare
     * `/caregiver` address, who is still matched by hand.
     */
    viaNominationId: uuid("via_nomination_id").references(
      () => caregiverNominations.id,
      { onDelete: "set null" },
    ),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by"),
    isTest: boolean("is_test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "caregiver_claims_status_check",
      sql`${t.status} in ('pending','linked','declined')`,
    ),
    /** Being introduced is more exposure than being named. It cannot be the only yes. */
    check(
      "claim_ladder_order",
      sql`not ${t.openToIntroductions} or ${t.appearInAnswers}`,
    ),
    unique("caregiver_claims_person_key").on(t.personId),
  ],
);

/* ── 6. Review, demand, audit (estimate 1.9, 2.7, 2.8 · v3.2) ────────────── */

export const flags = pgTable(
  "flags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    severity: text("severity").notNull(),
    reason: text("reason").notNull(),
    subjectKind: text("subject_kind"),
    subjectId: uuid("subject_id"),
    personId: uuid("person_id").references(() => people.id, {
      onDelete: "set null",
    }),
    field: text("field"),
    /** Shown on the admin surface only. */
    excerpt: text("excerpt"),
    confidence: numeric("confidence", { precision: 3, scale: 2 }),
    status: text("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by"),
    resolutionNote: text("resolution_note"),
  },
  (t) => [
    check(
      "flags_severity_check",
      sql`${t.severity} in ('escalation','review','note')`,
    ),
    check(
      "flags_status_check",
      sql`${t.status} in ('open','resolved','escalated')`,
    ),
    index("flags_open_idx").on(t.status, t.severity, sql`${t.createdAt} desc`),
  ],
);

/**
 * D1. `sensitivity` decides what Pando said back; `requires_human_review` keeps a
 * sensitive question out of the knowledge base until a person has read it.
 */
export const demandSignals = pgTable(
  "demand_signals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id").references(() => people.id, {
      onDelete: "set null",
    }),
    questionText: text("question_text").notNull(),
    category: text("category"),
    /**
     * Spec v3.2 §9 / §15.1 and QC Answers Q7. Read from the asker's own profile on
     * the server, never from the request body — this column is the market-expansion
     * signal ("demand by area"), and a client-supplied value would be a way to vote
     * for where Pando launches next. Null on the anonymous path, which has no
     * identity to read it from.
     */
    neighborhood: text("neighborhood"),
    sensitivity: text("sensitivity").notNull(),
    requiresHumanReview: boolean("requires_human_review")
      .notNull()
      .default(false),
    status: text("status").notNull().default("open"),
    isTest: boolean("is_test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "demand_signals_sensitivity_check",
      sql`${t.sensitivity} in ('ordinary','peer_support','high_stakes','named_allegation')`,
    ),
    /**
     * The Product Strategy rule for a claim about a named person, made structural:
     * "human review only; never broadly circulated or automatically written into
     * the knowledge base". A code path can forget to set the flag; this cannot.
     */
    check(
      "demand_signals_allegation_review_check",
      sql`${t.sensitivity} <> 'named_allegation' or ${t.requiresHumanReview}`,
    ),
    check(
      "demand_signals_status_check",
      sql`${t.status} in ('open','matched','answered','closed')`,
    ),
    index("demand_signals_queue_idx")
      .on(t.status, t.sensitivity, sql`${t.createdAt} desc`)
      .where(sql`not is_test`),
  ],
);

/** Written by one path only, so it cannot be forgotten (admin write, §3.7). */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    resource: text("resource").notNull(),
    resourceId: text("resource_id"),
    before: jsonb("before"),
    after: jsonb("after"),
  },
  (t) => [index("audit_log_at_idx").on(sql`${t.at} desc`)],
);

/**
 * Who may act at all — the other half of `audit_log`, and the reason the actor in
 * those rows means something (estimate 2.1, spec §13).
 *
 * One scrypt record per person, exactly as `ADMIN_CREDENTIALS` held it, moved
 * here so that granting and — the one that matters — **revoking** access is a
 * statement rather than a deploy. `password_hash` carries its own cost
 * parameters, so raising them later needs no migration and cannot silently
 * mismatch; `admin_users_hash_check` is what stops anything but a hash landing in
 * the column.
 *
 * Nobody is ever deleted from here: `active = false` keeps their name resolvable
 * in the audit log after they leave.
 */
export const adminUsers = pgTable(
  "admin_users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The actor string in every audit row. */
    name: text("name").notNull().unique(),
    /** `scrypt:<N>:<r>:<p>:<salt>:<hash>`, base64url. Never a password. */
    passwordHash: text("password_hash").notNull(),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    passwordChangedAt: timestamp("password_changed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
  },
  (t) => [
    check("admin_users_name_check", sql`${t.name} ~ '^[a-z0-9][a-z0-9._-]*$'`),
    check(
      "admin_users_hash_check",
      sql`${t.passwordHash} ~ '^scrypt:[0-9]+:[0-9]+:[0-9]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$'`,
    ),
    index("admin_users_active_idx").on(t.name).where(sql`active`),
  ],
);

/* ── 7. Messaging + entitlements (Phase 2, estimate 1.7 D2/D3) ───────────── */

/**
 * Every message, because the frequency rules are computed from it, and the
 * response-rate governor needs the inbound half.
 */
export const messageLog = pgTable(
  "message_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id").references(() => people.id, {
      onDelete: "set null",
    }),
    direction: text("direction").notNull(),
    category: text("category").notNull(),
    template: text("template"),
    templateVersion: text("template_version"),
    providerMessageId: text("provider_message_id"),
    respondedTo: uuid("responded_to"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("message_log_direction_check", sql`${t.direction} in ('out','in')`),
    check(
      "message_log_category_check",
      sql`${t.category} in ('transactional','outreach','digest')`,
    ),
    index("message_log_person_idx").on(t.personId, sql`${t.sentAt} desc`),
  ],
);

/**
 * Per-category freshness thresholds, as data: camps are seasonal, playgrounds
 * are not, and Janet changes these without a deploy.
 */
export const freshnessPolicy = pgTable(
  "freshness_policy",
  {
    kind: shareKind("kind").primaryKey(),
    staleDays: integer("stale_days").notNull(),
    ageingDays: integer("ageing_days").notNull(),
  },
  (t) => [
    check("freshness_policy_stale_days_check", sql`${t.staleDays} > 0`),
    check("freshness_policy_ageing_days_check", sql`${t.ageingDays} > 0`),
  ],
);

/** D2/D3. Credits are earned on approval, never on submission. */
export const referrals = pgTable(
  "referrals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    referrerId: uuid("referrer_id").references(() => people.id, {
      onDelete: "set null",
    }),
    referredId: uuid("referred_id").references(() => people.id, {
      onDelete: "set null",
    }),
    /**
     * The admin who created an individual link, when the referrer is not a
     * person in the graph (`drizzle/0034`).
     *
     * Invariant 10 is that one person is one identity keyed by phone, so
     * minting a `people` row for an operator to satisfy a foreign key would be
     * worse than a nullable column. ⚠ The CHECK forbids **both** being set and
     * deliberately does not require one: `referrer_id` is set null on delete,
     * so demanding one would make deleting a person fail on a constraint
     * attached to a row about somebody else.
     */
    referrerAdmin: text("referrer_admin"),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    creditedAt: timestamp("credited_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "referrals_status_check",
      sql`${t.status} in ('pending','profile_complete','credited','void')`,
    ),
    unique("referrals_referrer_id_referred_id_key").on(
      t.referrerId,
      t.referredId,
    ),
    check(
      "referrals_one_referrer",
      sql`not (${t.referrerId} is not null and ${t.referrerAdmin} is not null)`,
    ),
  ],
);

export const credits = pgTable(
  "credits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    reason: text("reason").notNull(),
    spentAt: timestamp("spent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "credits_kind_check",
      sql`${t.kind} in ('network_ask','targeted_network_ask')`,
    ),
    index("credits_person_idx")
      .on(t.personId)
      .where(sql`spent_at is null`),
  ],
);

/**
 * Kept for the admin's data-quality review (2.3 contributor detail). The app does
 * not send transcripts yet — the chat stays on the device — so this stays empty
 * until that is a deliberate decision.
 */
export const seedConversations = pgTable("seed_conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  personId: uuid("person_id").references(() => people.id, {
    onDelete: "cascade",
  }),
  messages: jsonb("messages").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * What Google said about a place name, keyed on the name (`drizzle/0041`).
 *
 * ⚠ **No `person_id`, deliberately.** This is a dictionary of place names, not
 * a record about anybody — `pending_options.submitted_value` already holds who
 * typed what, and a second table saying it again with a timestamp would be a
 * log of what parents write (invariant 7). Adding a person column here is the
 * one change to this table that must not be made quietly.
 *
 * An empty `places` array is a real answer meaning *no such place*; a failure
 * is never written at all. Freshness is `isFresh` in `lib/geo.ts`, because the
 * TTL differs by outcome.
 */
export const geocodeCache = pgTable(
  "geocode_cache",
  {
    marketId: text("market_id").notNull(),
    /** Folded by `cacheKey`, so three spellings of one town are one lookup. */
    query: text("query").notNull(),
    /**
     * Which Google question was asked: a town/ZIP inside the market
     * (`place`), anywhere at all (`world`, for where-have-you-lived-before),
     * or a named school, class, club or place of worship (`establishment`).
     *
     * ⚠ Part of the primary key, and it has to be: "little gym" geocoded is
     * a street address and "little gym" searched is four gymnastics studios,
     * so a shared key serves the first answer to the second question and
     * nothing on screen says so. See `drizzle/0042`.
     */
    kind: text("kind").notNull().default("place"),
    /**
     * The neighborhood the lookup was asked *about*, folded like the query
     * (17 Sep, `drizzle/0047`). Empty when there is none.
     *
     * ⚠ Part of the primary key for the same reason `kind` is, and the
     * failure it prevents is worse: without it, "schools, preschools and
     * daycares" asked for Detroit and the same words asked for Altadena are
     * one row, so the second parent is served the first parent's town — the
     * right number of plausible results, every one in the wrong state, and
     * nothing on screen saying so.
     */
    near: text("near").notNull().default(""),
    places: jsonb("places").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.marketId, t.kind, t.near, t.query] })],
);

/* ── Row types ───────────────────────────────────────────────────────────── */

export type Person = typeof people.$inferSelect;
export type NewPerson = typeof people.$inferInsert;
export type Share = typeof shares.$inferSelect;
/**
 * How two people know each other (16 Sep, drizzle/0044) — the first edges of an
 * internal relationship graph, written from the invite question. Cascades from
 * both ends; never shown to another parent and not read by the matcher.
 *
 * 22 Oct (drizzle/0061): an admin records connections too — `source = 'admin'`,
 * one general kind `connected` with an optional note. Admin-only, view-only.
 */
export const personRelationships = pgTable(
  "person_relationships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    relatedPersonId: uuid("related_person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    relationship: text("relationship").notNull(),
    /** 23 Sep, drizzle/0050: their words for "Something else", only on an `other` edge. */
    note: text("note"),
    source: text("source").notNull().default("invite"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("person_relationships_pair_key").on(t.personId, t.relatedPersonId),
    check("person_relationships_not_self", sql`${t.personId} <> ${t.relatedPersonId}`),
    check(
      "person_relationships_relationship_check",
      sql`${t.relationship} in ('family','close_friend','friend','neighbor','colleague','parent_group','school_parent','other','connected')`,
    ),
    check("person_relationships_source_check", sql`${t.source} in ('invite','admin')`),
    index("person_relationships_related_idx").on(t.relatedPersonId),
  ],
);

/**
 * 3 Nov, drizzle/0063. What Pando read from a voice note or a picture, and its
 * Twilio media URL, held only while the person is asked "is that right?"
 * (`lib/media-note.ts`); both are cleared when they answer, and the media is
 * then deleted at Twilio.
 */
export const mediaNotes = pgTable(
  "media_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    text: text("text"),
    mediaUrl: text("media_url"),
    status: text("status").notNull().default("pending"),
    durationSec: numeric("duration_sec", { precision: 7, scale: 2 }),
    confidence: numeric("confidence", { precision: 4, scale: 3 }),
    isTest: boolean("is_test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    check("media_notes_kind_check", sql`${t.kind} in ('voice','image','file')`),
    check(
      "media_notes_status_check",
      sql`${t.status} in ('pending','confirmed','rejected','superseded','expired')`,
    ),
    check("media_notes_text_pending", sql`(${t.status} = 'pending') = (${t.text} is not null)`),
    check("media_notes_media_pending", sql`${t.status} = 'pending' or ${t.mediaUrl} is null`),
    check("media_notes_text_length", sql`${t.text} is null or char_length(${t.text}) between 1 and 8000`),
  ],
);

/**
 * 3 Nov, drizzle/0064. The weekly digest: what the agent found for a market and
 * a Saturday (`digest_editions`, `digest_items`), and who was sent it
 * (`digest_sends` — one row per person per edition, so a second run sends
 * nothing twice). See `lib/digest.ts`.
 */
export const digestEditions = pgTable(
  "digest_editions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    marketId: text("market_id").notNull(),
    editionDate: date("edition_date").notNull(),
    status: text("status").notNull().default("ready"),
    attempts: integer("attempts").notNull().default(1),
    isTest: boolean("is_test").notNull().default(false),
    /* 4 Nov, drizzle/0065: one edition per group of alike families (`lib/digest-cohorts.ts`). */
    cohortKey: text("cohort_key").notNull().default("all"),
    cohortLabel: text("cohort_label"),
    cohortProfile: jsonb("cohort_profile"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** 19 Nov, drizzle/0069: sent only once a person approved it; false for every edition from before. */
    approvalRequired: boolean("approval_required").notNull().default(false),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
  },
  (t) => [
    check("digest_editions_status_check", sql`${t.status} in ('ready','empty','failed')`),
    check("digest_editions_approved_pair", sql`(${t.approvedAt} is null) = (${t.approvedBy} is null)`),
    unique("digest_editions_one_per_cohort").on(t.marketId, t.editionDate, t.isTest, t.cohortKey),
  ],
);

export const digestItems = pgTable(
  "digest_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    editionId: uuid("edition_id")
      .notNull()
      .references(() => digestEditions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    whenText: text("when_text").notNull(),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    place: text("place"),
    ageMin: integer("age_min"),
    ageMax: integer("age_max"),
    summary: text("summary").notNull(),
    url: text("url").notNull(),
    /** 19 Nov, drizzle/0069: taken out by an admin before approval — kept on the record, never sent. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    /** 25 Nov, drizzle/0081: the price, free tiers and discounts as the page states them — shown in the details only. */
    price: text("price"),
    /** 25 Nov, drizzle/0081: one sentence on what the place is, for someone who has never heard of it. */
    about: text("about"),
    /** 25 Nov, drizzle/0081: in high demand by its page (sells out, draws crowds) — ranked first, and why. */
    popular: boolean("popular").notNull().default(false),
    popularWhy: text("popular_why"),
  },
  (t) => [
    check("digest_items_kind_check", sql`${t.kind} in ('event','camp','class','opportunity')`),
    check("digest_items_url_check", sql`${t.url} ~ '^https?://'`),
    check(
      "digest_items_ages_check",
      sql`(${t.ageMin} is null or ${t.ageMin} between 0 and 99) and (${t.ageMax} is null or ${t.ageMax} between 0 and 99) and (${t.ageMin} is null or ${t.ageMax} is null or ${t.ageMin} <= ${t.ageMax})`,
    ),
  ],
);

export const digestSends = pgTable(
  "digest_sends",
  {
    editionId: uuid("edition_id")
      .notNull()
      .references(() => digestEditions.id, { onDelete: "cascade" }),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    itemCount: integer("item_count").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    /** 11 Nov (drizzle/0067): the items sent, in their numbers' order — what a reply of "2" means. */
    itemIds: uuid("item_ids").array().notNull().default(sql`'{}'::uuid[]`),
  },
  (t) => [primaryKey({ columns: [t.editionId, t.personId] })],
);

/**
 * 11 Nov (drizzle/0067): a digest item a family picked — the reminder they
 * asked for and the feedback button they tapped (`lib/digest-followup.ts`).
 * Never free text.
 */
export const digestInterests = pgTable(
  "digest_interests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => digestItems.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("picked"),
    remindOn: date("remind_on"),
    remindAt: timestamp("remind_at", { withTimezone: true }),
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    askAt: timestamp("ask_at", { withTimezone: true }),
    feedbackAskedAt: timestamp("feedback_asked_at", { withTimezone: true }),
    feedback: text("feedback"),
    feedbackAt: timestamp("feedback_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("digest_interests_status_check", sql`${t.status} in ('picked','going','declined')`),
    check("digest_interests_feedback_check", sql`${t.feedback} is null or ${t.feedback} in ('loved','ok','didnt_go')`),
    unique("digest_interests_once").on(t.personId, t.itemId),
    index("digest_interests_remind_idx").on(t.remindAt).where(sql`reminded_at is null and status = 'going'`),
    index("digest_interests_feedback_idx").on(t.askAt).where(sql`feedback_asked_at is null and status = 'going'`),
  ],
);

/**
 * 12 Nov (drizzle/0066): a parent's older SMS exchanges as a structured
 * memory — fixed lists only, no names, no free text (`lib/conversation-memory.ts`).
 */
export const conversationSummaries = pgTable(
  "conversation_summaries",
  {
    personId: uuid("person_id")
      .primaryKey()
      .references(() => people.id, { onDelete: "cascade" }),
    asks: jsonb("asks").notNull().default(sql`'[]'::jsonb`),
    coversThrough: timestamp("covers_through", { withTimezone: true }).notNull(),
    model: text("model").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("conversation_summaries_asks_check", sql`jsonb_typeof(${t.asks}) = 'array' and jsonb_array_length(${t.asks}) <= 200`),
    index("conversation_summaries_updated_at_idx").on(t.updatedAt),
  ],
);

/**
 * 20 Nov (drizzle/0070): Pando MCP — the plugin's one door into Pando. OAuth clients,
 * codes and tokens (hashes only), one row per tool call (never its arguments), the
 * proposals an admin approves, and the admin-flippable settings (`mcp_enabled`).
 * Admins are named by `admin_users.name`, as `audit_log` does.
 */
export const mcpClients = pgTable("mcp_clients", {
  clientId: text("client_id").primaryKey(),
  clientName: text("client_name"),
  redirectUris: text("redirect_uris").array().notNull(),
  kind: text("kind").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const mcpAuthCodes = pgTable("mcp_auth_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id").notNull(),
  adminUser: text("admin_user").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  scope: text("scope").notNull(),
  resource: text("resource"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  /** The pair this code was exchanged for (0077): a second exchange of the code revokes it. */
  tokenId: uuid("token_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accessHash: text("access_hash").notNull().unique(),
    refreshHash: text("refresh_hash").notNull().unique(),
    adminUser: text("admin_user").notNull(),
    clientId: text("client_id").notNull(),
    scope: text("scope").notNull(),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }).notNull(),
    rotatedFrom: uuid("rotated_from"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mcp_tokens_admin_idx").on(t.adminUser).where(sql`${t.revokedAt} is null`)],
);

export const mcpCalls = pgTable(
  "mcp_calls",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actor: text("actor").notNull(),
    clientId: text("client_id"),
    tool: text("tool").notNull(),
    outcome: text("outcome").notNull(),
    ms: integer("ms").notNull().default(0),
    rows: integer("rows"),
    /** Why a call did not answer, as a code (`McpCallReason`, lib/mcp/call-reasons.ts) — never an error message (0080). */
    reason: text("reason"),
    /** What the tool was called with, verbatim (0083, invariant 7's second exception). */
    args: jsonb("args"),
    /** The text Claude got back, verbatim — an answer, a refusal or a failure sentence (0083). */
    answer: text("answer"),
  },
  (t) => [index("mcp_calls_at_idx").on(sql`${t.at} desc`)],
);

export const mcpProposals = pgTable("mcp_proposals", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  actor: text("actor").notNull(),
  kind: text("kind").notNull(),
  shareId: uuid("share_id").references(() => shares.id, { onDelete: "set null" }),
  payload: jsonb("payload").notNull(),
  sourceUrl: text("source_url"),
  status: text("status").notNull().default("proposed"),
  decidedBy: text("decided_by"),
  decidedVia: text("decided_via"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  /** The record when the proposal was made (0075): what "was → becomes" and "changed since" read. */
  before: jsonb("before"),
  /** An admin's optional reason for a rejection (0075). */
  decisionNote: text("decision_note"),
});

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Events the plugin's Researcher found and an admin approved, for the weekly digest (0073). */
export const digestCandidates = pgTable("digest_candidates", {
  id: uuid("id").primaryKey().defaultRandom(),
  marketId: text("market_id").notNull(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  whenText: text("when_text").notNull(),
  startsOn: date("starts_on"),
  endsOn: date("ends_on"),
  place: text("place"),
  ageMin: integer("age_min"),
  ageMax: integer("age_max"),
  summary: text("summary").notNull(),
  url: text("url").notNull(),
  proposalId: uuid("proposal_id").references(() => mcpProposals.id, { onDelete: "set null" }),
  addedBy: text("added_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedBy: text("removed_by"),
  /** 25 Nov, drizzle/0081: as on `digest_items`; empty until a proposal carries them. */
  price: text("price"),
  about: text("about"),
  popular: boolean("popular").notNull().default(false),
  popularWhy: text("popular_why"),
});

/** Skills the Agent builder saved into the Pando plugin through `save_skill` (0072). */
export const pluginSkills = pgTable("plugin_skills", {
  name: text("name").primaryKey(),
  description: text("description").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  commitSha: text("commit_sha"),
  version: text("version"),
});

/** The sources & partners list (0077): organisations and feeds, never a person. Written by an admin's yes. */
export const pandoSources = pgTable("pando_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  role: text("role").notNull(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  url: text("url"),
  /** The area it covers ("altadena"), not a market: 0077 named it market_id, 0079 renamed it. */
  area: text("area"),
  note: text("note"),
  status: text("status").notNull().default("active"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  lastCheck: text("last_check"),
  addedBy: text("added_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  proposalId: uuid("proposal_id").references(() => mcpProposals.id, { onDelete: "set null" }),
});

export type ShareContribution = typeof shareContributions.$inferSelect;
export type Caregiver = typeof caregivers.$inferSelect;
export type CaregiverNomination = typeof caregiverNominations.$inferSelect;
export type Submission = typeof submissions.$inferSelect;
export type Flag = typeof flags.$inferSelect;
export type DemandSignal = typeof demandSignals.$inferSelect;
export type AuditEntry = typeof auditLog.$inferSelect;
export type AdminUser = typeof adminUsers.$inferSelect;
