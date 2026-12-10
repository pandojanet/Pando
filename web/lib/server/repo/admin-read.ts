import "server-only";
import { DEFAULT_MARKET_ID, marketConfig } from "@/lib/markets";

import { sql, type SQL } from "drizzle-orm";
import type { Db } from "@/lib/server/db";
import { deliveryHealth } from "@/lib/delivery";
import { composeDigest, type DigestItem } from "@/lib/digest";
import { completeCounts, completeCountSql } from "@/lib/server/repo/founding-count";
import { matchesFor } from "@/lib/server/repo/matching";
import { deliveryCountsOn } from "@/lib/server/repo/outreach";
import { isSlackRelayEnabled } from "@/lib/server/slack";
import { EVENT_WEIGHT, nextTier, tierFor } from "@/lib/tiers";
import { ALLOWANCE_WINDOW_DAYS, RESPONSE_WINDOW_DAYS, RESPONSE_MIN_SAMPLE, effectiveAllowance } from "@/lib/outreach-policy";
import type {
  AdminResource,
  AnswerRow,
  BlastPoolResult,
  BlastResponseRow,
  BlastRow,
  ConsentStatus,
  ConversationDetail,
  ConversationsResult,
  DuplicateCandidate,
  FreshnessOutcomeRow,
  ImpactResult,
  StandingRow,
  DeliveryHealthRow,
  MatchCandidateRow,
  MatchingResult,
  PlaceDemand,
} from "@/lib/admin/types";
import { AUDIT_PAGE_SIZE, type AdminResourceRows, type CaregiverClaimRow, type CaregiverRow, type McpPeriod, type RestrictedNote } from "@/lib/admin/types";
import { mcpNothing } from "@/lib/admin/mcp-nothing";
import { mcpCallsHaveReason } from "@/lib/server/repo/mcp";
import type { ProviderCheck } from "@/lib/provider-check";
import { subcategoryFor } from "@/lib/seed-chat/subcategories";
import {
  FOUNDING_MIN_APPROVED,
  FOUNDING_MIN_PROFILE_DEPTH,
  REASON_MIN_LENGTH,
  rewardStatus,
} from "@/lib/rewards";
import { detailColumns, hasDigestDetails } from "@/lib/server/repo/digest";

/**
 * Estimates 2.2–2.8 — every admin read, in one place.
 *
 * Replaced the 16-node `admin_read` workflow. Two rules carried over from it:
 *
 *  - **the list views never carry restricted text.** `admin_caregiver_rows`
 *    reports *whether* a private note exists; the body is its own resource,
 *    fetched one at a time, so a list render cannot leak it (invariant 12).
 *  - **a phone leaves this file whole.** It was masked to the last four digits
 *    until 17 Sep, on the reading that an admin needs to recognise a contributor
 *    rather than to read their number out. The client asked for the number
 *    itself, and it is the same call `/admin/consents` has always made: a
 *    number is what a parent is keyed on (invariant 10), what `sms_opt_outs`
 *    joins by, and what arrives attached to a complaint — so four digits is
 *    enough to tell two Sarahs apart and not enough to act on either.
 *    Invariant 7 is untouched by it: that rule is about **logs**, and nothing
 *    here is logged.
 */

/**
 * E.164, verbatim — never a formatted copy.
 *
 * `formatPhone` would read more easily and would put a second rendering of one
 * value on screen: `/admin/consents` has sent the raw string since it was
 * written, and the 20 Aug rule is that the same value reads the same on every
 * page. It is also the form an admin pastes into Twilio or greps a log for.
 */
function adminPhone(phone: string | null): string | null {
  return phone || null;
}

/**
 * A column read straight off a SQL row, taken as the type its page declares
 * (`AdminResourceRows`, 27 Oct). An identity at run time: the database is where
 * these values come from, as it was when each page chose its own row type. What
 * the compiler checks now is everything else — that every field a page reads is
 * supplied, and that every value a reader computes has the declared type.
 */
function col<T = never>(value: unknown): T {
  return value as T;
}

type Row = Record<string, unknown>;

/** A query's rows; `T` names their columns where a reader hands them on as they are. */
async function rows<T = Row>(db: Db, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = await db.execute(query);
  return result as unknown as T[];
}

type Reader<R extends AdminResource> = (db: Db, params: Record<string, unknown>) => Promise<AdminResourceRows[R]>;

/**
 * One reader per resource, each held to the row type the page reads
 * (`AdminResourceRows`, 27 Oct). Until then this was a switch returning
 * `unknown`, and each page chose its own type for what came back.
 */
const READERS: { [R in AdminResource]: Reader<R> } = {
  overview: (db) => overview(db),
  proposals: (db, params) => proposalRows(db, params),
  mcp: (db, params) => mcpAdmin(db, params),
  mcp_call: (db, params) => mcpCallDetail(db, params.id),
  contributors: (db) => contributors(db),
  contributor: (db, params) => contributorDetail(db, String(params.id ?? "")),
  /* 23 Sep: one parent's cards, for the contributor page the Founding
     queue now links to. Anything that is not a uuid reads as "everyone"
     rather than reaching the query. */
  contributions: (db, params) => contributions(db, uuidOrNull(params.person_id)),
  caregivers: (db) => caregivers(db),
  caregiver_claims: (db) => caregiverClaims(db),
  restricted_note: (db, params) => restrictedNote(db, String(params.nomination_id ?? params.id ?? "")),
  duplicates: (db) => duplicates(db),
  options: (db) => pendingOptions(db),
  matching: (db, params) => matchingHarness(db, params),
  answers: (db) => answerQueue(db),
  blast_responses: (db) => blastResponses(db),
  blasts: (db) => blastRows(db),
  blast_pool: (db, params) => blastPool(db, params),
  delivery: (db, params) => deliveryHealthRow(db, params),
  flags: (db) => flagRows(db),
  demand: (db) => demandRows(db),
  demand_places: (db) => demandPlaces(db),
  founding: (db) => foundingQueue(db),
  invites: (db) => inviteRows(db),
  consents: (db) => consentRows(db),
  freshness: (db) => freshnessOutcomes(db),
  standing: (db) => contributorStanding(db),
  impact: (db) => impactRows(db),
  deep_dives: (db) => deepDiveRows(db),
  digests: (db, params) => digestRows(db, params),
  introductions: (db) => introductionRows(db),
  conversations: (db) => conversationRows(db),
  conversation: (db, params) => conversationDetail(db, String(params.person_id ?? params.id ?? "")),
  audit: (db) => auditRows(db),
};

export async function readResource<R extends AdminResource>(
  db: Db,
  resource: R,
  params: Record<string, unknown>,
): Promise<AdminResourceRows[R]> {
  return READERS[resource](db, params);
}

/**
 * The Founding requirements, as one SQL predicate over `founding_checklist fc`.
 *
 * ⚠⚠ **It exists so the queue and the badge above it cannot disagree.** The
 * 2 Sep rule — *a count and the list it describes come from one expression,
 * never from two that happen to agree* — was learned on the demand queue, where
 * a tab said 14 and listed 19. Here the cost of that would be worse than a
 * wrong number: a parent visible in the Founding queue while the contributors
 * page called them unqualified, on the one screen that decides who is paid.
 *
 * ⚠ It restates the **shape** of `meetsFoundingRequirements`, which is the one
 * duplication this design could not remove: the rule has to run in Postgres to
 * filter a query and in TypeScript to label a row. What it does not duplicate
 * is a single **number** — every threshold is interpolated from `lib/rewards.ts`,
 * so the two can drift in wording and never in arithmetic. `test:rewards` walks
 * both against the same fixtures.
 */
/**
 * ⚠⚠ **The count is a parameter, and it is of *complete* contributions** (5 Oct).
 * It was `fc.approved_contributions` — cards an admin had added to Pando,
 * whatever they answered — and the client's rule is that Founding counts a
 * contribution once its minimum questions are answered. The number comes from
 * `repo/founding-count.ts` (the one TypeScript rule, handed in as arrays), so
 * this predicate, the nav badge, the queue and the reward column all read it.
 */
function meetsFoundingRequirements(completeCount: SQL): SQL {
  return sql`(
  fc.verified
  and fc.has_neighborhood
  and fc.profile_depth >= ${FOUNDING_MIN_PROFILE_DEPTH}
  and (${completeCount}) >= ${FOUNDING_MIN_APPROVED}
  and fc.longest_reason >= ${REASON_MIN_LENGTH}
)`;
}

/**
 * Somebody whose Founding standing is still undecided.
 *
 * ⚠ **`none` belongs here as well as `pending_founding`** (4 Oct). Only the
 * completion screen writes `pending_founding`, so a parent who saved a profile
 * and approved cards but closed the tab before `/done/ask` stayed `none` — and
 * was invisible to the queue however much they had done. Measured on the live
 * cohort: the one parent who met every requirement (three approved cards,
 * profile at 84%) was such a parent. `request_invite` stays out: an admin set
 * it on purpose.
 */
const AWAITING_FOUNDING_DECISION = sql`fc.founding in ('none', 'pending_founding')`;

/* ── 2.1 Overview ────────────────────────────────────────────────────────── */

async function overview(db: Db): Promise<AdminResourceRows["overview"]> {
  const completeCount = completeCountSql(await completeCounts(db), sql`fc.person_id`);
  const [r] = await rows(
    db,
    sql`
      /**
       * One pass over founding_checklist, not four.
       *
       * The view runs two correlated counts per person, so every extra scan of
       * it costs that again — and this page had grown to four (two-plus, plus
       * the three reward states). A CTE referenced more than once is
       * materialised by Postgres, so the counts below share a single scan and
       * separate with FILTER.
       */
      with checklist as (
        select fc.founding,
               ${completeCount} as approved_contributions,
               ${meetsFoundingRequirements(completeCount)} as meets_requirements,
               ${AWAITING_FOUNDING_DECISION} and ${meetsFoundingRequirements(completeCount)}
                                                 as in_founding_queue
        from founding_checklist fc
      ),
      reward as (
        select
          count(*) filter (where approved_contributions >= 2)              as with_two_plus,
          /**
           * The three states the contributors page shows, counted from the one
           * predicate the queue filters on — so this tile, that badge and that
           * column are three readings of a single rule.
           *
           * NOTE: founding = 'founding' is checked first here, exactly as
           * rewardStatus checks it first: an admin's yes is final, and a
           * requirement that later stops holding must not un-approve somebody
           * already told they earned it.
           */
          count(*) filter (where founding = 'founding')                    as reward_approved,
          count(*) filter (where founding <> 'founding'
                             and meets_requirements)                       as reward_in_review,
          count(*) filter (where founding <> 'founding'
                             and not meets_requirements)                   as reward_not_met,
          /* The nav badge, and it must equal what foundingQueue returns. */
          count(*) filter (where in_founding_queue)                        as founding_pending
        from checklist
      )
      select
        -- 26 Oct: everybody who opened the Seed Tool, not every number on file.
        -- A parent who only ever texted is a people row too (onboarding.ts writes
        -- source sms_inbound, completeness 0), and counting them here made
        -- "finished the profile" read as a share of people who never saw it.
        (select count(*) from people
          where not is_test
            and not (source = 'sms_inbound' and profile_completeness = 0))         as contributors_total,
        (select count(*) from people where not is_test and profile_completeness > 0) as contributors_completed,
        r.with_two_plus,
        -- 26 Oct: what came in, counted as contributions (the cards on a record),
        -- not as Seed Tool submissions — so an SMS capture and an approved
        -- Network Ask reply count, which a submissions count never saw.
        (select count(*) from share_contributions sc join shares s on s.id = sc.share_id
          where s.kind::text = 'activity' and not sc.is_test)                      as activities,
        (select count(*) from caregiver_nominations where not is_test)             as caregivers,
        (select count(*) from share_contributions sc join shares s on s.id = sc.share_id
          where s.kind::text = 'place' and not sc.is_test)                         as places,
        (select count(*) from share_contributions sc join shares s on s.id = sc.share_id
          where s.kind::text = 'tip' and not sc.is_test)                           as tips,
        (select count(*) from share_contributions sc join shares s on s.id = sc.share_id
          where s.kind::text = 'doctor' and not sc.is_test)                        as doctors,
        (select count(distinct person_id) from consents
           where scope = 'follow_up' and status = 'opted_in')                      as follow_up_opt_in,
        (select count(*) from caregiver_nominations
           where reference_willing = 'yes' and not is_test)                        as reference_willing,
        (select count(*) from caregivers where consent_status = 'mentioned' and not is_test) as cg_mentioned,
        (select count(*) from caregivers where consent_status = 'invited'   and not is_test) as cg_invited,
        (select count(*) from caregivers where consent_status = 'consented' and not is_test) as cg_consented,
        (select count(*) from caregivers where consent_status = 'declined'  and not is_test) as cg_declined,
        (select count(*) from share_contributions
           where confidence is not null and confidence < 0.6 and not is_test)      as low_confidence,
        -- Two statuses count as open: flag.escalate used to write the third,
        -- so a flag an admin escalated left every count and every list.
        (select count(*) from flags where status in ('open', 'escalated'))         as open_flags,
        (select count(*) from flags
           where status in ('open', 'escalated')
             and (severity = 'escalation' or status = 'escalated'))                as escalations,
        /* 14.9 — a subset of open_flags, counted separately because it is the
           one flag reason with its own decision rather than a read-and-resolve. */
        (select count(*) from flags f join shares s on s.id = f.subject_id
           where f.status = 'open' and f.reason = 'recommendation_withdrawn'
             and not s.is_test)                                                    as withdrawn_records,
        (select count(*) from pending_options where status = 'pending')            as pending_options,
        /* 14.2 — the nav has carried a comment since 27 Aug saying this page
           "counts, because 19 says every one is read by a person", and it had
           no count at all: the payload never carried one. Approved-but-unsent
           is inside it deliberately — that is a parent still waiting, and the
           answers page gives it its own gold card for exactly that reason. */
        (select count(*) from answers
           where status in ('pending_review', 'approved') and not is_test)         as answers_waiting,
        /* 7.6 / 14.8 — same story one queue along. A reply nobody has read is
           a parent who answered and has not been told it mattered. */
        (select count(*) from blast_recipients br
           join blasts b on b.id = br.blast_id
          where br.response_text is not null
            and br.review_status = 'pending_review'
            and not b.is_test)                                                     as replies_waiting,
        (select count(*) from caregiver_nominations where review_hold and not is_test) as review_holds,
        (select count(*) from caregiver_claims
           where status = 'pending' and not is_test)                            as pending_claims,
        -- 26 Oct: needs_detail too. The contributions page's "To review" tab
        -- keeps a card held for one detail on purpose (18 Aug: held, not
        -- rejected), so counting only pending_review made this, the sidebar
        -- badge and that tab three numbers for one queue (10 against 11).
        (select count(*) from share_contributions
           where status in ('pending_review', 'needs_detail') and not is_test)     as pending_contributions,
        -- NOTE: both of these used to be their own count over people, and the
        -- first of them is now the queue's own rule rather than "everybody who
        -- finished the flow" — so it comes from the same CTE the queue filters
        -- with, never from a second count that happens to agree.
        r.founding_pending,
        (select count(*) from people where founding = 'founding' and not is_test)  as founding_approved,
        r.reward_approved,
        r.reward_in_review,
        r.reward_not_met,
        (select count(*) from demand_signals
           where status = 'open' and sensitivity = 'ordinary' and not is_test)     as demand_ordinary,
        (select count(*) from demand_signals
           where status = 'open' and sensitivity = 'peer_support' and not is_test) as demand_peer,
        (select count(*) from demand_signals
           where status = 'open' and sensitivity = 'high_stakes' and not is_test)  as demand_high,
        (select count(*) from demand_signals
           where status = 'open' and sensitivity = 'named_allegation'
             and not is_test)                                                     as demand_allegation,
        -- §17.1. Not a queue: this one counts *up* as the golden-answer pass
        -- progresses, which is why it is not one of the quality numbers.
        (select count(*) from shares where answer_ready and not is_test)           as answer_ready,
        -- 14.3. The Network Asks still open.
        -- (Note: no backticks in here — one inside a sql template closes it,
        --  and tsc then reports the syntax error thirty lines away.)
        -- And not past its window. expire_blasts is what writes the expired
        -- status and nothing schedules it, so status alone counts an Ask that
        -- shut ten days ago as work waiting on somebody. /admin/blasts reads
        -- the date for the same reason (windowClosed), and a sidebar badge
        -- that disagrees with the tab it points at is the fault the 7 Sep
        -- worklist pass exists to have fixed.
        (select count(*) from blasts
          where not is_test
            and status in ('draft', 'pending_review', 'active')
            -- An answered Ask stays live past its date: expire_blasts never
            -- expires one with an approved reply, and the tab agrees (26 Oct).
            and (expires_at is null or expires_at > now()
                 or exists (select 1 from blast_recipients br2
                             where br2.blast_id = blasts.id
                               and br2.review_status = 'approved')))       as blasts_open,
        -- Estimate 2.2's funnel. Four counts, each a real row rather than an
        -- event: opens come from the invite counter, the rest from what landed.
        (select coalesce(sum(opens), 0) from invites)                              as funnel_opens,
        -- 26 Oct: a finished profile, the step's own name — it counted every
        -- people row, including numbers that only ever texted (completeness 0).
        (select count(*) from people
          where not is_test and profile_completeness > 0)                          as funnel_arrived,
        -- The same Seed Tool population as the tile above: a number that only
        -- texted is verified by texting, and is not a step in this funnel.
        (select count(*) from people
          where not is_test and phone_verified_at is not null
            and not (source = 'sms_inbound' and profile_completeness = 0))         as funnel_verified,
        (select count(*) from founding_checklist
          where qualifying_approved > 0 or caregiver_approved > 0)                 as funnel_delivered
      from reward r
    `,
  );

  const n = (key: string) => Number(r?.[key] ?? 0);
  /* Its own statement: the table may not exist yet, and one missing relation
     must not take the whole overview down with it. */
  const introductionsOpen = await openIntroductions(db);
  const proposalsOpen = await openProposals(db);

  return {
    introductions: { open: introductionsOpen },
    proposals: { open: proposalsOpen },
    contributors: {
      total: n("contributors_total"),
      completed: n("contributors_completed"),
      with_two_plus: n("with_two_plus"),
    },
    submissions: {
      activities: n("activities"),
      caregivers: n("caregivers"),
      places: n("places"),
      tips: n("tips"),
      doctors: n("doctors"),
    },
    consent: {
      follow_up_opt_in: n("follow_up_opt_in"),
      reference_willing: n("reference_willing"),
    },
    caregivers: {
      mentioned: n("cg_mentioned"),
      invited: n("cg_invited"),
      consented: n("cg_consented"),
      declined: n("cg_declined"),
    },
    quality: {
      low_confidence: n("low_confidence"),
      open_flags: n("open_flags"),
      pending_options: n("pending_options"),
      review_holds: n("review_holds"),
      pending_contributions: n("pending_contributions"),
      escalations: n("escalations"),
      pending_claims: n("pending_claims"),
      withdrawn_records: n("withdrawn_records"),
    },
    founding: { pending: n("founding_pending"), approved: n("founding_approved") },
    reward: {
      approved: n("reward_approved"),
      in_review: n("reward_in_review"),
      not_met: n("reward_not_met"),
    },
    demand: {
      ordinary: n("demand_ordinary"),
      peer_support: n("demand_peer"),
      high_stakes: n("demand_high"),
      named_allegation: n("demand_allegation"),
    },
    blasts: { open: n("blasts_open") },
    answers: { waiting: n("answers_waiting"), replies: n("replies_waiting") },
    answer_ready: n("answer_ready"),
    /**
     * Estimate 2.2's funnel, and it used to be a hardcoded `[]` under a comment
     * saying funnels live in PostHog.
     *
     * That was half right and wholly unhelpful: PostHog is the place to *analyse*
     * a funnel, but the admin has to work with PostHog unconfigured — the same
     * honesty rule as `persisted: false` — and the overview cannot ask a third
     * party a question it needs in order to render. The page already had the
     * component to draw this; the server simply never sent anything, so the block
     * never appeared and nobody could tell whether that meant "no drop-off" or
     * "not built".
     *
     * Four steps, each a **stored row** rather than a client event, so the numbers
     * survive an ad-blocker and a parent who never loaded analytics:
     *
     *  - **opened** the invite counter (see drizzle/0016 — it counts opens, not
     *    people, and is honest about that);
     *  - **arrived** a finished profile (`profile_completeness > 0`) — not
     *    merely a `people` row, which an SMS-only number also has (26 Oct);
     *  - **confirmed a number** the point after which anything is stored at all;
     *  - **shared something we could use** at least one qualifying contribution.
     *
     * Steps two and three can invert — a number is confirmed in the same moment
     * the profile is written, but an older row may predate that — and the bar
     * chart handles it, because a widening step is itself worth seeing rather
     * than smoothing away.
     */
    drop_off: [
      { step: "Opened the link", reached: n("funnel_opens") },
      { step: "Finished the profile", reached: n("funnel_arrived") },
      { step: "Confirmed their number", reached: n("funnel_verified") },
      { step: "Shared something usable", reached: n("funnel_delivered") },
    ],
    posthog_url: process.env.POSTHOG_DASHBOARD_URL ?? null,
  };
}

/* ── 2.3 Contributors ────────────────────────────────────────────────────── */

async function contributors(db: Db): Promise<AdminResourceRows["contributors"]> {
  const complete = await completeCounts(db);
  const list = await rows(
    db,
    sql`
      select p.id, p.first_name, p.last_name, p.phone, p.neighborhood,
             p.founding, p.wants_founding, p.is_test, p.created_at,
             p.monthly_contact_allowance, p.allowance_mode::text as allowance_mode,
             -- Read through the row rather than by name, so this page keeps
             -- working in the window between a deploy and npm run migrate
             -- (0052): a missing key is null here, where a missing column is an
             -- error that would take the whole contributors list down with it.
             to_jsonb(p) ->> 'reward_paid_at'                                     as reward_paid_at,
             -- The three facts her 10 Sep completion trigger adds to the one
             -- this query already had. Each is a scalar sub-select rather than
             -- a join, on the 10 Aug rule: against the pooler the cost is round
             -- trips, and these ride on the statement that is already running.
             p.phone_verified_at is not null                                     as phone_verified,
             p.profile_depth                                                      as profile_depth,
             coalesce(array_agg(c.birth_year) filter (where c.birth_year is not null), '{}') as birth_years,
             -- 27 Oct: what they shared, counted as the detail page counts it —
             -- their cards (share_contributions) plus their caregiver
             -- nominations — not Seed Tool submissions, which never saw an SMS
             -- capture or an approved Network Ask reply.
             ((select count(*) from share_contributions sc
                where sc.person_id = p.id and not sc.is_test)
              + (select count(*) from caregiver_nominations cn
                  where cn.person_id = p.id and not cn.is_test))                  as submissions,
             -- A caregiver who signed herself up (2C) is a people row too; she
             -- is labelled as one, never read as a parent (27 Oct).
             exists (select 1 from caregiver_claims cl where cl.person_id = p.id) as is_caregiver,
             -- Joined, not sub-selected twice: founding_checklist runs two
             -- correlated counts per person, so asking it for one column and
             -- then the other ran the whole view twice for every row.
             coalesce(fc.qualifying_approved, 0)                                  as qualifying_approved,
             coalesce(fc.caregiver_approved, 0)                                   as caregiver_approved,
             -- What the reward now turns on, and longest_reason is read from
             -- the view rather than sub-selected again here: it was written in
             -- both places, which is two definitions of "a reason" waiting to
             -- disagree about whitespace.
             coalesce(fc.approved_contributions, 0)                               as approved_contributions,
             coalesce(fc.longest_reason, 0)                                       as longest_reason,
             (select cs.status from consents cs
                where cs.person_id = p.id and cs.scope = 'follow_up'
                order by cs.captured_at desc limit 1)                             as follow_up
      from people p
      left join children c on c.person_id = p.id
      left join founding_checklist fc on fc.person_id = p.id
      group by p.id, fc.qualifying_approved, fc.caregiver_approved,
               fc.approved_contributions, fc.longest_reason
      order by p.created_at desc
      limit 500
    `,
  );

  return list.map((r) => {
    const qualifying = Number(r.qualifying_approved ?? 0);
    const caregivers = Number(r.caregiver_approved ?? 0);
    const submissions = Number(r.submissions ?? 0);

    return {
      id: col(r.id),
      name: fullName(r.first_name, r.last_name),
      phone: adminPhone(r.phone as string | null),
      neighborhood: col(r.neighborhood),
      child_birth_years: (r.birth_years as number[]) ?? [],
      submissions,
      qualifying_approved: qualifying,
      caregiver_approved: caregivers,
      /**
       * ⚠⚠ **A decision now, where it used to be an arithmetic.**
       *
       * Until 16 Sep this computed eligibility on its own — one approved
       * contribution until 10 Sep, then her four conditions. The developer's
       * instruction folds it into the Founding queue: a parent meets the
       * requirements, an admin looks, and the admin's yes is what the reward
       * column reports. So `approved` is read off `people.founding` and the
       * three remaining states describe where somebody is on the way to it.
       *
       * The rule itself is `lib/rewards.ts`, imported rather than written here
       * so one arithmetic answers the admin, the queue and the suite.
       *
       * ⚠ `longest_reason` is the longest `what_makes_it_great` they have
       * written on any non-test contribution, not the newest — a parent whose
       * second card is thin has still met the condition with their first.
       */
      reward_status: rewardStatus({
        phone_verified: r.phone_verified === true,
        neighborhood_answered: Boolean(r.neighborhood),
        profile_depth: Number(r.profile_depth ?? 0),
        /* Complete, not merely approved (5 Oct) — see `founding-count.ts`. */
        approved_contributions: complete.get(String(r.id)) ?? 0,
        /* A length rather than the text: the sentence itself is a parent's own
           words and has no business travelling to a list view (invariant 7 is
           about logs, and this is the same instinct one layer over). */
        reason: "x".repeat(Number(r.longest_reason ?? 0)),
        founding_approved: r.founding === "founding",
      }),
      reward_paid_at: r.reward_paid_at ? String(r.reward_paid_at) : null,
      founding_status: col(r.founding),
      follow_up_opt_in: r.follow_up === null ? null : r.follow_up === "opted_in",
      wants_founding: col(r.wants_founding),
      monthly_contact_allowance:
        r.monthly_contact_allowance === null ? null : Number(r.monthly_contact_allowance),
      allowance_mode: r.allowance_mode === "as_relevant" ? "as_relevant" : "fixed",
      is_caregiver: r.is_caregiver === true,
      is_test: col(r.is_test),
      created_at: col(r.created_at),
    };
  });
}

async function contributorDetail(db: Db, id: string): Promise<AdminResourceRows["contributor"]> {
  if (!id) return null;
  /**
   * One statement, ten result sets.
   *
   * This used to be a `Promise.all` of ten queries, which reads like the fast
   * version and is not. Measured against the Supabase pooler: a query is ~195ms
   * of round trip and ~5ms of work, but a *new connection* is ~1300ms of TLS and
   * auth — so fanning ten queries out opened ten sockets and paid the handshake
   * on nine of them. Collapsing them into one scalar-subquery statement is one
   * round trip on one connection.
   *
   * Each sub-select is independent and keyed on the same person, so this is the
   * same work the planner was doing anyway, minus the network.
   *
   * **One shape did change.** Timestamps inside these json_build_object calls are
   * serialised by Postgres (`2026-08-10T11:30:27.680876+00:00`) rather than by the
   * driver, which used to hand back a JS `Date` that `NextResponse.json` rendered
   * as `2026-08-10T11:30:27.680Z`. Both are ISO 8601 and `new Date()` parses them
   * to the same instant, which is all `when()` in `components/admin/ui.tsx` needs —
   * but anything that ever string-compares or slices one of these must not assume
   * the `Z` form.
   */
  const [p] = await rows(
    db,
    sql`
      select
        p.*,
        (select coalesce(json_agg(k.birth_year), '[]'::json)
           from children k where k.person_id = p.id)                    as kids,
        (select coalesce(json_agg(json_build_object(
                  'affinity_type', a.affinity_type,
                  'affinity_value', a.affinity_value,
                  'weight', a.weight_at_capture)), '[]'::json)
           from social_affinities a where a.person_id = p.id)           as affinities,
        (select coalesce(json_agg(json_build_object(
                  'dimension', l.dimension, 'value', l.value)), '[]'::json)
           from life_relevance l where l.person_id = p.id)              as relevance,
        (select coalesce(json_agg(json_build_object(
                  'affiliation_type', v.affiliation_type,
                  'affiliation_value', v.affiliation_value,
                  'visibility', v.visibility,
                  'consent_text_version', v.consent_text_version,
                  'consented_at', v.consented_at,
                  'revoked_at', v.revoked_at)
                  order by v.affiliation_type, v.affiliation_value), '[]'::json)
           from affiliation_visibility v
          where v.person_id = p.id)                                    as visibility,
        (select coalesce(json_agg(json_build_object(
                  'option_value', sc.option_value, 'status', sc.status)), '[]'::json)
           from person_schools sc where sc.person_id = p.id)            as schools,
        (select coalesce(json_agg(json_build_object(
                  'id', x.id, 'kind', x.kind, 'title', x.title,
                  'status', x.status, 'firsthand', x.firsthand,
                  'received_at', x.received_at)
                  order by x.received_at desc), '[]'::json)
           from (
             select s.id, s.kind, s.received_at,
                    coalesce(pl.name, cg.first_name, 'Untitled') as title,
                    coalesce(pc.status, cn.status, 'pending_review') as status,
                    coalesce(pc.firsthand, cn.worked_for_family, false) as firsthand
             from submissions s
             left join share_contributions pc on pc.submission_id = s.id
             left join shares pl on pl.id = pc.share_id
             left join caregiver_nominations cn on cn.submission_id = s.id
             left join caregivers cg on cg.id = cn.caregiver_id
             where s.person_id = p.id
           ) x)                                                         as cards,
        (select coalesce(json_agg(json_build_object(
                  'scope', cs.scope, 'status', cs.status,
                  'text_version', cs.text_version, 'captured_at', cs.captured_at)
                  order by cs.captured_at desc), '[]'::json)
           from consents cs where cs.person_id = p.id)                  as consent_rows,
        (select coalesce(json_agg(json_build_object(
                  'id', al.id, 'actor', al.actor, 'after', al.after, 'at', al.at)
                  order by al.at desc), '[]'::json)
           from audit_log al
           where al.resource = 'contributor_note'
             and al.resource_id = p.id::text)                           as notes,
        (select to_json(fc) from founding_checklist fc
           where fc.person_id = p.id)                                   as checklist,
        exists (select 1 from caregiver_claims cl
                 where cl.person_id = p.id)                             as is_caregiver,
        -- A voided link is excluded rather than deleted: "we thought Sarah
        -- brought her, we were wrong" is still something the trail should hold.
        (select json_build_object('id', r.referrer_id,
                  'first_name', p2.first_name, 'last_name', p2.last_name)
           from referrals r join people p2 on p2.id = r.referrer_id
           where r.referred_id = p.id and r.status <> 'void'
           limit 1)                                                     as referred_by,
        (select coalesce(json_agg(json_build_object(
                  'referral_id', r.id, 'id', r.referred_id, 'status', r.status,
                  'first_name', p2.first_name, 'last_name', p2.last_name)
                  order by r.created_at desc), '[]'::json)
           from referrals r join people p2 on p2.id = r.referred_id
           where r.referrer_id = p.id)                                  as referred,
        -- Parent ↔ parent connections (22 Oct), either way round.
        (select coalesce(json_agg(json_build_object(
                  'id', pr.id, 'other_id', o.id, 'first_name', o.first_name,
                  'last_name', o.last_name, 'neighborhood', o.neighborhood,
                  'relationship', pr.relationship, 'note', pr.note,
                  'source', pr.source, 'outgoing', pr.person_id = p.id,
                  'created_at', pr.created_at)
                  order by pr.created_at desc), '[]'::json)
           from person_relationships pr
           join people o on o.id = case when pr.person_id = p.id
                                        then pr.related_person_id else pr.person_id end
           where pr.person_id = p.id or pr.related_person_id = p.id)    as connections
      from people p
      where p.id = ${id}::uuid
      limit 1
    `,
  );
  if (!p) return null;

  const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

  const kids = list<number>(p.kids);
  const affinities = list<Row>(p.affinities);
  const relevance = list<Row>(p.relevance);
  const schools = list<Row>(p.schools);
  const cards = list<Row>(p.cards);
  const consentRows = list<Row>(p.consent_rows);
  const notes = list<Row>(p.notes);
  const checklist = p.checklist ? [p.checklist as Row] : [];
  /* Complete, not merely approved (5 Oct) - see `founding-count.ts`. */
  const completeForPerson = (await completeCounts(db, id)).get(String(p.id)) ?? 0;
  const referredBy = p.referred_by ? [p.referred_by as Row] : [];
  const referred = list<Row>(p.referred);
  const connections = list<Row>(p.connections);

  return {
    id: col(p.id),
    name: fullName(p.first_name, p.last_name),
    phone: adminPhone(p.phone as string | null),
    neighborhood: col(p.neighborhood),
    child_birth_years: kids.filter((y): y is number => typeof y === "number"),
    submissions: cards.length,
    qualifying_approved: Number(checklist[0]?.qualifying_approved ?? 0),
    caregiver_approved: Number(checklist[0]?.caregiver_approved ?? 0),
    /**
     * ⚠⚠ **The same `rewardStatus` the list calls, and until 16 Sep this
     * was a second, older rule written out by hand** — *one approved
     * contribution is `eligible`*, in the `eligible`/`started`/`none`
     * vocabulary the 10 Sep round replaced. It survived because
     * `contributorDetail` declares no return type, so nothing ever checked
     * this object against `ContributorRow`: a page could have shown one
     * parent as earning the $10 while the row above it said their
     * requirements were not met.
     *
     * ⚠ It was also read by nobody — the detail page never rendered it —
     * which is the dead-payload fault this repository has already paid for
     * on estimate 2.2. It is rendered now, beside the Founding badge, because
     * this is the page somebody stands on to decide about one parent.
     */
    reward_status: rewardStatus({
      phone_verified: checklist[0]?.verified === true,
      neighborhood_answered: Boolean(p.neighborhood),
      profile_depth: Number(checklist[0]?.profile_depth ?? 0),
      approved_contributions: completeForPerson,
      /* A length, never the sentence — see the note on the list query. */
      reason: "x".repeat(Number(checklist[0]?.longest_reason ?? 0)),
      founding_approved: p.founding === "founding",
    }),
    reward_paid_at: p.reward_paid_at ? String(p.reward_paid_at) : null,
    founding_status: col(p.founding),
    /* Null when there is no follow_up row at all (27 Oct): "never asked" is not
       "declined", and the list one click away already said so. */
    follow_up_opt_in: (() => {
      const row = consentRows.find((c) => c.scope === "follow_up");
      return row ? row.status === "opted_in" : null;
    })(),
    wants_founding: col(p.wants_founding),
    is_caregiver: p.is_caregiver === true,
    is_test: col(p.is_test),
    created_at: col(p.created_at),
    invite_code: col(p.invite_code),
    source: col(p.source),
    profile_completeness: Number(p.profile_completeness ?? 0),
    profile_depth: Number(checklist[0]?.profile_depth ?? 0),
    approved_contributions: completeForPerson,
    time_in_area: col(p.time_in_area),
    moved_from: col(p.moved_from),
    attribution: col(p.attribution),
    aggregate_display: col(p.aggregate_display),
    monthly_contact_allowance: col(p.monthly_contact_allowance),
    allowance_mode: col(p.allowance_mode),
    topic_preferences: col(p.topic_preferences ?? []),
    topics_lived_experience: col(p.topics_lived_experience ?? []),
    school_status: Object.fromEntries(
      schools.map((s) => [s.option_value as string, s.status as string]),
    ),
    affiliation_visibility: list<Row>(p.visibility).map((v) => ({
      affiliation_type: String(v.affiliation_type ?? ""),
      affiliation_value: String(v.affiliation_value ?? ""),
      visibility: String(v.visibility ?? "private"),
      consent_text_version: v.consent_text_version ? String(v.consent_text_version) : null,
      /* Serialised by Postgres inside `json_build_object` (`…+00:00`) rather
         than by the driver (`…Z`) — both parse to the same instant, and nothing
         may string-compare them. Recorded in CLAUDE.md's 10 Aug row. */
      consented_at: v.consented_at ? String(v.consented_at) : null,
      revoked_at: v.revoked_at ? String(v.revoked_at) : null,
    })),
    affinities: affinities.map((a) => ({
      affinity_type: col(a.affinity_type),
      affinity_value: col(a.affinity_value),
      /** `weight`, not `weight_at_capture`: the json_build_object above renames it. */
      weight: col(a.weight),
    })),
    relevance: relevance.map((r) => ({ dimension: col(r.dimension), value: col(r.value) })),
    cards: cards.map((c) => ({
      id: col(c.id),
      kind: col(c.kind),
      title: col(c.title),
      status: col(c.status),
      firsthand: col(c.firsthand),
      created_at: col(c.received_at),
    })),
    consents: col(consentRows),
    /** The chat stays on the device; nothing is stored until that is a decision. */
    transcript: [],
    notes: notes.map((n) => ({
      id: col(n.id),
      author: col(n.actor),
      body: (n.after as { body?: string } | null)?.body ?? "",
      at: col(n.at),
    })),
    connections: connections.map((r) => ({
      id: String(r.id),
      person_id: String(r.other_id),
      name: fullName(r.first_name, r.last_name),
      neighborhood: (r.neighborhood as string | null) ?? null,
      relationship: String(r.relationship),
      note: (r.note as string | null) ?? null,
      source: r.source === "admin" ? "admin" : "invite",
      outgoing: r.outgoing === true,
      created_at: String(r.created_at),
    })),
    referral: {
      referred_by: referredBy[0]
        ? {
            id: referredBy[0].id as string,
            name: fullName(referredBy[0].first_name, referredBy[0].last_name),
          }
        : null,
      referred: referred.map((r) => ({
        referral_id: r.referral_id as string,
        id: r.referred_id as string,
        name: fullName(r.first_name, r.last_name),
        status: col(r.status),
      })),
    },
  };
}

/* ── 2.4 Contributions ───────────────────────────────────────────────────── */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidOrNull(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

/** `reason|severity` from the contributions read, split (26 Oct). */
function splitFlag(value: string | null): { reason: string; severity: string } | null {
  if (!value) return null;
  const at = value.lastIndexOf("|");
  return at < 0
    ? { reason: value, severity: "note" }
    : { reason: value.slice(0, at), severity: value.slice(at + 1) };
}

async function contributions(db: Db, personId: string | null = null): Promise<AdminResourceRows["contributions"]> {
  const list = await rows(
    db,
    sql`
      select pc.*, pl.name, pl.venue, pl.neighborhoods, pl.age_bands,
             pl.freshness_state, pl.last_confirmed_at, pl.validated_count,
             pl.answer_ready,
             pl.provider_check, pl.provider_checked_at, pl.provider_check_url,
             pl.subcategory,
             sub.fields->>'subcategory' as card_subcategory,
             pl.id as share_id, pl.kind, pl.provenance,
             p.id as contributor_id, p.first_name, p.last_name,
             /* 26 Oct — an open flag on this card (flags.ts writes the
                possible-named-person one against the contribution) or on its
                record, so the card says so where Add to Pando is pressed.
                The reason only: the words stay on /admin/flags. */
             (select f.reason || '|' ||
                     case when f.status = 'escalated' then 'escalation' else f.severity::text end
                from flags f
               where f.status in ('open', 'escalated')
                 and ((f.subject_kind in ('share_contribution', 'place_contribution')
                       and f.subject_id = pc.id)
                   or (f.subject_kind = 'share' and f.subject_id = pc.share_id))
               -- The most serious first (a named person outranks a thin note),
               -- then the card's own flag over its record's, then the newest.
               order by case when f.status = 'escalated' or f.severity = 'escalation' then 0
                             when f.severity = 'review' then 1 else 2 end,
                        (f.subject_id = pc.id) desc, f.created_at desc
               limit 1) as open_flag_reason
      from share_contributions pc
      join shares pl on pl.id = pc.share_id
      left join people p on p.id = pc.person_id
      left join submissions sub on sub.id = pc.submission_id
      where ${personId}::uuid is null or pc.person_id = ${personId}::uuid
      -- Waiting ones first: the sidebar counts every pending row, and a plain
      -- newest-first cut at 500 would drop the oldest of them once enough
      -- decided cards had been added behind them. needs_detail is in the
      -- count since 26 Oct, so it is in the head of the list too.
      order by (pc.status in ('pending_review', 'needs_detail')) desc, pc.created_at desc
      limit 500
    `,
  );

  return list.map((r) => ({
    id: col(r.id),
    kind: col(r.kind),
    share: {
      id: col(r.share_id),
      name: col(r.name),
      venue: col(r.venue),
      neighborhoods: col(r.neighborhoods ?? []),
      age_bands: col(r.age_bands ?? []),
      freshness_state: col(r.freshness_state),
      last_confirmed_at: col(r.last_confirmed_at),
      validated_count: Number(r.validated_count ?? 0),
      answer_ready: r.answer_ready === true,
      provider_check: (r.provider_check ?? null) as ProviderCheck | null,
      provider_checked_at: (r.provider_checked_at as string | null) ?? null,
      provider_check_url: (r.provider_check_url as string | null) ?? null,
      subcategory: (r.subcategory as string | null) ?? null,
    },
    firsthand: col(r.firsthand),
    child_age_at_time: col(r.child_age_at_time ?? []),
    last_there: col(r.last_there),
    how_much: col(r.how_much),
    recommendation: col(r.recommendation),
    what_makes_it_great: col(r.what_makes_it_great),
    caveat: col(r.caveat),
    caveat_answered: col(r.caveat_answered),
    who_for: col(r.who_for),
    who_not_for: col(r.who_not_for),
    price_band: col(r.price_band),
    price_unit: col(r.price_unit),
    worth_it: col(r.worth_it),
    follow_up_ok: col(r.follow_up_ok),
    tip_text: col(r.tip_text),
    extra_note: col(r.extra_note),
    visit_reason: (r.visit_reason as string | null) ?? null,
    appointment_ease: (r.appointment_ease as string | null) ?? null,
    /* What this card was asked as (9 Oct) — read from its own capture, because
       a record two parents share keeps one sub-category and the cards on it
       may have been asked differently (the walk: a pottery class on a record a
       first card had filed as an activity). Checked against the card's kind. */
    subcategory: subcategoryFor(r.kind as string, r.card_subcategory),
    used_for: (r.used_for as string | null) ?? null,
    timing_note: (r.timing_note as string | null) ?? null,
    detail_note: (r.detail_note as string | null) ?? null,
    amenities: (r.amenities as string[] | null) ?? [],
    status: col(r.status),
    confidence: r.confidence === null ? null : Number(r.confidence),
    confidence_note: (r.confidence_note as string | null) ?? null,
    needs_detail_note: (r.needs_detail_note as string | null) ?? null,
    /* 26 Oct — the Ask this card came from (drizzle/0022), read through the
       row so a missing column is null rather than an error. */
    source_blast_id: (r.source_blast_id as string | null | undefined) ?? null,
    open_flag: splitFlag(r.open_flag_reason as string | null),
    provenance: col(r.provenance),
    contributor: col(r.contributor_id)
      ? { id: col(r.contributor_id), name: fullName(r.first_name, r.last_name) }
      : null,
    is_test: col(r.is_test),
    created_at: col(r.created_at),
  }));
}

/* ── 2.5 Caregivers ──────────────────────────────────────────────────────── */

async function caregivers(db: Db): Promise<AdminResourceRows["caregivers"]> {
  /**
   * Straight off `admin_caregiver_rows`, which is the view that decides what a
   * list is allowed to know. Note what it returns about the restricted notes: a
   * boolean, never the text.
   */
  const list = await rows(
    db,
    sql`
      select r.*, n.needs_horizon, n.needs_change_type, n.recontact_ok,
             n.pay_band, n.pay_benchmark_consent,
             n.schedule_pattern, n.hours_per_week, n.benefits, n.hire_again,
             exists (select 1 from caregiver_nominations n2
                      where n2.caregiver_id = r.id
                        and n2.invite_token is not null)        as has_invite_link,
             (select cl.status from caregiver_claims cl
               where cl.linked_caregiver_id = r.id
                  or cl.via_nomination_id in (
                       select n3.id from caregiver_nominations n3
                        where n3.caregiver_id = r.id)
               order by cl.created_at desc
               limit 1)                                         as claim_status
      from admin_caregiver_rows r
      -- The newest nomination, by id — the one the view's row describes. It
      -- was joined on status (n.status = r.nomination_status), so two
      -- nominations in the same status put one caregiver on the page twice
      -- (27 Oct).
      left join lateral (
        select n0.* from caregiver_nominations n0
         where n0.caregiver_id = r.id
         order by n0.created_at desc nulls last
         limit 1) n on true
      order by r.created_at desc
      limit 500
    `,
  );

  return list.map((r) => ({
    id: col(r.id),
    first_name: col(r.first_name),
    last_initial: col(r.last_initial),
    type: col(r.type),
    good_with_bands: col(r.good_with_bands ?? []),
    strengths: [],
    good_fit_for: [],
    consent_status: col(r.consent_status),
    active: col(r.active),
    discoverable: col(r.discoverable),
    introducible: col(r.introducible),
    consent_evidence: col(r.consent_evidence),
    invite_sent_by_parent: col(r.invite_sent_by_parent),
    has_invite_link: r.has_invite_link === true,
    claim_status: (r.claim_status ?? null) as CaregiverRow["claim_status"],
    /* The answer only (yes · hesitant · no), never the reason behind it — that
       stays a restricted note (invariant 12). It decides whether a hold can be
       released at all (`hold_when_hesitant`), so the card needs it (27 Oct). */
    hire_again: (r.hire_again as string | null) ?? null,
    review_hold: col(r.review_hold ?? false),
    hold_reasons: col(r.hold_reasons ?? []),
    has_restricted_notes: col(r.has_restricted_notes ?? false),
    caveat: col(r.caveat),
    nomination_status: col(r.nomination_status ?? "pending_review"),
    contributor_reference_opt_in: col(r.contributor_reference_opt_in),
    needs_horizon: col(r.needs_horizon),
    needs_change_type: col(r.needs_change_type),
    recontact_ok: col(r.recontact_ok ?? false),
    pay_band: col(r.pay_band),
    pay_benchmark_consent: col(r.pay_benchmark_consent ?? false),
    schedule_pattern: col(r.schedule_pattern ?? []),
    hours_per_week: col(r.hours_per_week),
    benefits: col(r.benefits ?? []),
    nominations: Number(r.nominations ?? 0),
    provenance: col(r.provenance),
    is_test: col(r.is_test),
    created_at: col(r.created_at),
  }));
}

/**
 * Fetched one at a time, deliberately. The caller writes an audit row for every
 * read — that is the whole reason this is not a column on the list.
 */
async function restrictedNote(db: Db, nominationId: string): Promise<AdminResourceRows["restricted_note"]> {
  if (!nominationId) return null;
  /**
   * The id may be a nomination's or a caregiver's (audit, 29 Sep): the
   * caregivers page lists one row per caregiver and passes *that* id, which
   * matched no `nomination_id` — so the private note could never be opened.
   * A caregiver id resolves to the newest nomination, the one the list row
   * describes and whose `has_restricted_notes` offered the button.
   */
  const list = await rows<RestrictedNote>(
    db,
    sql`select id, nomination_id, kind, body, created_at
        from restricted_notes
        where nomination_id = coalesce(
                (select n.id from caregiver_nominations n where n.id = ${nominationId}::uuid),
                (select n.id from caregiver_nominations n
                  where n.caregiver_id = ${nominationId}::uuid
                  order by n.created_at desc limit 1))
        order by created_at`,
  );
  return list;
}

/**
 * Suggestions only — never merged automatically (2.5). Name and initial are not
 * an identifier, so this proposes and a human decides.
 */
async function duplicates(db: Db): Promise<AdminResourceRows["duplicates"]> {
  /**
   * 27 Oct — each member carries what a merge decision rests on: her consent
   * state, the kind of care, where she works or where the family is, and
   * whether her own sign-up is linked to the record. It sent `null` for the
   * type and the place and nothing about consent, so an admin chose which
   * record to delete blind — and `caregiver.merge` deletes the other one.
   */
  const member = (alias: string) => sql.raw(`
             json_build_object(
               'id', ${alias}.id, 'first_name', ${alias}.first_name,
               'last_initial', ${alias}.last_initial,
               'consent_status', ${alias}.consent_status,
               'active', ${alias}.active, 'discoverable', ${alias}.discoverable,
               'introducible', ${alias}.introducible,
               'type', (select n.care_type from caregiver_nominations n
                         where n.caregiver_id = ${alias}.id
                         order by n.created_at desc nulls last limit 1),
               'neighborhood', (select fam.neighborhood from caregiver_nominations n
                                 join people fam on fam.id = n.person_id
                                 where n.caregiver_id = ${alias}.id
                                 order by n.created_at desc nulls last limit 1),
               'areas', coalesce((select cp.areas_served from caregiver_profiles cp
                                   where cp.caregiver_id = ${alias}.id), '{}'),
               'nominations', (select count(*) from caregiver_nominations n
                                where n.caregiver_id = ${alias}.id),
               'claim_linked', exists (select 1 from caregiver_claims cl
                                        where cl.linked_caregiver_id = ${alias}.id),
               'self_profile', ${alias}.profile_person_id is not null)`);
  const list = await rows(
    db,
    sql`
      select a.id as a_id, b.id as b_id,
             ${member("a")} as a_member,
             ${member("b")} as b_member,
             similarity(lower(a.first_name), lower(b.first_name)) as score
      from caregivers a
      join caregivers b
        on b.id > a.id
       and b.market_id = a.market_id
       and coalesce(b.last_initial,'') = coalesce(a.last_initial,'')
       and similarity(lower(a.first_name), lower(b.first_name)) > 0.6
      where not a.is_test and not b.is_test
      limit 100
    `,
  );

  const toMember = (m: unknown): DuplicateCandidate["members"][number] => {
    const v = (m ?? {}) as Row;
    return {
      id: String(v.id),
      first_name: String(v.first_name ?? ""),
      last_initial: (v.last_initial as string | null) ?? null,
      type: (v.type as string | null) ?? null,
      neighborhood: (v.neighborhood as string | null) ?? null,
      areas: Array.isArray(v.areas) ? (v.areas as string[]) : [],
      consent_status: String(v.consent_status ?? "mentioned") as ConsentStatus,
      active: v.active === true,
      discoverable: v.discoverable === true,
      introducible: v.introducible === true,
      nominations: Number(v.nominations ?? 0),
      claim_linked: v.claim_linked === true,
      self_profile: v.self_profile === true,
    };
  };

  return list.map((r) => ({
    key: `${r.a_id}:${r.b_id}`,
    score: Number(r.score ?? 0),
    reason: ["similar first name", "same last initial"],
    members: [toMember(r.a_member), toMember(r.b_member)],
  }));
}

/* ── 2.6 Tap lists ───────────────────────────────────────────────────────── */

async function pendingOptions(db: Db): Promise<AdminResourceRows["options"]> {
  /**
   * One statement with the details as sub-selects (the pooler rule: round trips
   * are the cost, not query complexity).
   *
   * ⚠ **Who typed it comes from the profiles, not from `pending_options`**
   * (5 Oct). That table keeps one row per value with the *first* submitter and a
   * counter bumped on every save that carries it, so it can say "3" and name one
   * parent — and it counts a parent who edits their profile twice twice. The
   * profiles themselves hold what each parent typed (`raw_answers.other`, keyed
   * by question id, so every key is read), and that is what a reader opening the
   * number needs.
   *
   * `recommendations` is the other half: a name a parent only *mentioned* is
   * not a contribution, and this is where an admin sees whether anyone has also
   * *said* something about it — filed under the same name in the same market.
   */
  /* ⚠ The row's own category and market only (27 Oct). It matched the words
     under any question key in any market, so "Lincoln" typed as a school was
     counted against "Lincoln" parked as a neighborhood. `raw_answers.other` is
     keyed by question id; the map turns that into the category it was parked
     under, the way `derivePendingOptions` does. */
  const { pendingCategoryByQuestion } = await import("@/lib/derive");
  const categoryOf = JSON.stringify(pendingCategoryByQuestion());
  const mentions = sql`exists (
      select 1
        from jsonb_each(
               case when jsonb_typeof(pp.raw_answers -> 'other') = 'object'
                    then pp.raw_answers -> 'other' else '{}'::jsonb end) e,
             jsonb_array_elements_text(
               case when jsonb_typeof(e.value) = 'array' then e.value else '[]'::jsonb end
             ) v
       where pp.market_id = po.market_id
         and (${categoryOf}::jsonb ->> e.key) = po.category
         and lower(trim(v)) = lower(trim(po.submitted_value)))`;
  const list = await rows(
    db,
    sql`
      select po.*, p.id as person_id, p.first_name, p.last_name,
             (select count(*) from people pp
               where not pp.is_test and ${mentions})                    as parent_count,
             (select coalesce(json_agg(m), '[]'::json) from (
                select pp.id, pp.first_name, pp.last_name, pp.neighborhood,
                       pp.profile_captured_at as at
                  from people pp
                 where not pp.is_test and ${mentions}
                 order by pp.profile_captured_at desc nulls last
                 limit 12) m)                                          as parents,
             (select coalesce(json_agg(r), '[]'::json) from (
                select s.id, s.name, s.kind, s.status,
                       (select count(*) from share_contributions sc
                         where sc.share_id = s.id and not sc.is_test)   as contributions,
                       (select count(*) from share_contributions sc
                         where sc.share_id = s.id and not sc.is_test
                           and sc.status = 'approved')                  as approved
                  from shares s
                 where s.market_id = po.market_id
                   and lower(trim(s.name)) = lower(trim(po.submitted_value))
                 limit 6) r)                                           as recommendations
      from pending_options po
      left join people p on p.id = po.submitted_by
      where po.status = 'pending'
      order by po.occurrences desc, po.created_at desc
      limit 300
    `,
  );

  return list.map((r) => {
    const parents = (r.parents ?? []) as Array<{
      id: string;
      first_name: string | null;
      last_name: string | null;
      neighborhood: string | null;
      at: string | null;
    }>;
    const recommendations = (r.recommendations ?? []) as Array<{
      id: string;
      name: string;
      kind: string;
      status: string;
      contributions: number | string;
      approved: number | string;
    }>;
    return {
      id: col(r.id),
      market_id: col(r.market_id),
      category: col(r.category),
      submitted_value: col(r.submitted_value),
      submitted_by: col(r.person_id)
        ? { id: col(r.person_id), name: fullName(r.first_name, r.last_name) }
        : null,
      occurrences: Number(r.occurrences ?? 1),
      status: col(r.status),
      created_at: col(r.created_at),
      parent_count: Number(r.parent_count ?? 0),
      parents: parents.map((pp) => ({
        id: col(pp.id),
        name: fullName(pp.first_name, pp.last_name),
        neighborhood: col(pp.neighborhood),
        at: col(pp.at),
      })),
      recommendations: recommendations.map((rec) => ({
        ...rec,
        contributions: Number(rec.contributions ?? 0),
        approved: Number(rec.approved ?? 0),
      })),
    };
  });
}

/* ── 2.7 Flags and demand ────────────────────────────────────────────────── */

/**
 * The review queue — and **the text being reviewed**, which it used to leave out.
 *
 * `flags.excerpt` holds the model's reason for raising the flag, never the
 * parent's sentence (invariant 8 keeps those apart on purpose). That was right
 * for the row and wrong for the screen: an admin asked to decide about a note
 * naming a person cannot decide without reading the note. `subject.text` is that
 * sentence, joined here, and this read is the only path it takes — it is shown to
 * a human reviewing it and never published to a parent, which is exactly the
 * review invariant 8 exists to require.
 *
 * `subject.title` used to be the reason string repeated, which told nobody
 * anything. It is now what the flag is actually about: the class, or the question.
 */
async function flagRows(db: Db): Promise<AdminResourceRows["flags"]> {
  const list = await rows(
    db,
    sql`
      select f.*, p.id as person_id, p.first_name, p.last_name,
             -- 26 Oct: a flag raised on a record itself (subject 'share' — an
             -- SMS capture or an Ask reply named after a person) has its name
             -- here too; it read as a blank card until then.
             coalesce(sh.name, fsh.name) as share_name,
             sc.what_makes_it_great, sc.caveat, sc.tip_text,
             sc.who_for, sc.who_not_for,
             -- 26 Oct: an SMS question's flag is on its answers row, not a
             -- demand signal, so its words were never joined. The question
             -- only: answers.phone is never selected here.
             coalesce(ds.question_text, ans.question_text) as question_text
      from flags f
      left join people p on p.id = f.person_id
      left join share_contributions sc
        on sc.id = f.subject_id
       and f.subject_kind in ('share_contribution', 'place_contribution')
      left join shares sh on sh.id = sc.share_id
      left join shares fsh
        on fsh.id = f.subject_id and f.subject_kind = 'share'
      left join demand_signals ds
        on ds.id = f.subject_id and f.subject_kind = 'demand_signal'
      left join answers ans
        on ans.id = f.subject_id and f.subject_kind = 'answer'
      order by
        -- Open ones first, or the 300 below fills with resolved escalations
        -- (which sort first on severity) and cuts off open flags the sidebar
        -- still counts.
        case when f.status = 'resolved' then 1 else 0 end,
        case f.severity when 'escalation' then 0 when 'review' then 1 else 2 end,
        f.created_at desc
      limit 300
    `,
  );

  return list.map((r) => {
    /**
     * Field by field, never concatenated. Running "what they liked" into "who it
     * would not suit" with a dash made two different answers read as one
     * sentence — the admin then cannot tell which part of it named a person.
     * The field name travels, and the screen supplies the English.
     */
    const wrote = (
      [
        ["question_text", r.question_text],
        ["what_makes_it_great", r.what_makes_it_great],
        ["caveat", r.caveat],
        ["tip_text", r.tip_text],
        ["who_for", r.who_for],
        ["who_not_for", r.who_not_for],
      ] as const
    )
      .filter(([, v]) => typeof v === "string" && v.trim() !== "")
      .map(([field, v]) => ({ field, body: (v as string).trim() }));

    return {
      id: col(r.id),
      /* A legacy `escalated` row (flag.escalate wrote it until 29 Sep) is an
         open flag at the top: the page lists `open` and sorts on severity. */
      severity: r.status === "escalated" ? "escalation" : col(r.severity),
      reason: col(r.reason),
      excerpt: col(r.excerpt ?? ""),
      field: col(r.field),
      subject: col(r.subject_kind)
        ? {
            kind: r.subject_kind as string,
            id: r.subject_id as string,
            title: (r.share_name as string | null) ?? "",
            wrote,
            href: flagSubjectHref(r.subject_kind as string),
          }
        : null,
      contributor: col(r.person_id)
        ? { id: col(r.person_id), name: fullName(r.first_name, r.last_name) }
        : null,
      status: r.status === "escalated" ? "open" : col(r.status),
      confidence: r.confidence === null ? null : Number(r.confidence),
      created_at: col(r.created_at),
    };
  });
}

/**
 * Where a flag's subject is worked (26 Oct). An answer is decided on the answer
 * queue; a record or a card on the contributions page, which has no per-record
 * address yet, so the link opens every card. Null where no page acts on it.
 */
function flagSubjectHref(kind: string): string | null {
  if (kind === "answer") return "/admin/answers";
  if (kind === "demand_signal") return "/admin/demand?filter=open";
  if (kind === "share" || kind === "share_contribution" || kind === "place_contribution")
    return "/admin/activities?filter=all";
  return null;
}

async function demandRows(db: Db): Promise<AdminResourceRows["demand"]> {
  const list = await rows(
    db,
    sql`
      select d.*, p.id as person_id, p.first_name, p.last_name,
             /**
              * The city this question rolls up to (21 Sep).
              *
              * ⚠⚠ **The same lateral as demandPlaces, and it has to be** —
              * without it the two panels of this page cannot be joined at all:
              * the place table counts *Pasadena* while the question rows are
              * stored under *Bungalow Heaven*, so "show me the eight questions
              * behind that 8" is unanswerable on the client. Same rule as
              * there: roll up only where the value means one city in every
              * market that has it, and otherwise leave it as its own name.
              */
             coalesce(mo.area_slug, d.neighborhood) as city
      from demand_signals d
      left join people p on p.id = d.person_id
      left join lateral (
        select max(m.area_slug) as area_slug
          from market_options m
         where m.category = 'neighborhoods'
           and m.option_value = d.neighborhood
           and (p.market_id is null or m.market_id = p.market_id)
        having count(distinct m.area_slug) = 1
      ) mo on true
      order by
        -- Open first, so the 300 below is spent on work rather than on closed
        -- questions that sort above it by sensitivity.
        case when d.status = 'open' then 0 else 1 end,
        -- A claim about a named person sorts above everything, including a
        -- high-stakes question: it is the one class where nothing at all can
        -- happen until somebody has read it.
        case d.sensitivity
          when 'named_allegation' then 0
          when 'high_stakes' then 1
          when 'peer_support' then 2
          else 3 end,
        d.created_at desc
      limit 300
    `,
  );

  return list.map((r) => ({
    id: col(r.id),
    question_text: col(r.question_text),
    category: col(r.category),
    neighborhood: col(r.neighborhood),
    city: col(r.city ?? null),
    sensitivity: col(r.sensitivity),
    requires_human_review: col(r.requires_human_review),
    status: col(r.status),
    contributor: col(r.person_id)
      ? { id: col(r.person_id), name: fullName(r.first_name, r.last_name) }
      : null,
    is_test: col(r.is_test),
    created_at: col(r.created_at),
  }));
}

/* ── 2C Caregiver claims ─────────────────────────────────────────────────── */

/**
 * A caregiver's own registration, plus the nominations it *might* belong to.
 *
 * The candidate list is a shortlist, not a match. It is scoped to the same market,
 * the same first name and the same initial, and to nominees whose invite a parent
 * actually sent — because the only legitimate way here is that invite. Anything
 * looser would invite an admin to link two different people who share a name, which
 * is the one mistake this table exists to make impossible to do by accident.
 *
 * Note what is absent: nothing at all from `restricted_notes`. A private note about
 * a named person does not travel to a screen about that person (invariant 12).
 *
 * **`via` is the one exception to "a shortlist, not a match"** (23 Sep,
 * `drizzle/0049`): a sign-up that followed a token link names the recommendation
 * it came from, resolved on the server, so the page shows that card — who
 * recommended her, the kind of care, whether it is held — and asks the admin to
 * confirm it. The candidate list is still computed and still shown for a sign-up
 * that came through the bare address.
 */
async function caregiverClaims(db: Db): Promise<AdminResourceRows["caregiver_claims"]> {
  const list = await rows(
    db,
    sql`
      select cc.*, p.phone,
             lc.first_name as linked_first_name,
             lc.last_initial as linked_last_initial,
             (select coalesce(json_agg(json_build_object(
                       'id', c.id,
                       'first_name', c.first_name,
                       'last_initial', c.last_initial,
                       'consent_status', c.consent_status,
                       'nominations', (select count(*) from caregiver_nominations n
                                         where n.caregiver_id = c.id),
                       'invite_sent_by_parent', exists (
                         select 1 from caregiver_nominations n
                         where n.caregiver_id = c.id and n.invite_sent_by_parent))
                     ), '[]'::json)
                from caregivers c
                where c.market_id = cc.market_id
                  and not c.is_test
                  and lower(c.first_name) = lower(cc.first_name)
                  and coalesce(upper(c.last_initial), '') = coalesce(upper(cc.last_initial), '')
                  and c.consent_status in ('mentioned', 'invited')
             ) as candidates,
             (select json_build_object(
                       'nomination_id', n.id,
                       'caregiver_id', c.id,
                       'caregiver_first_name', c.first_name,
                       'caregiver_last_initial', c.last_initial,
                       'consent_status', c.consent_status,
                       'recommender_id', rp.id,
                       'recommender_first_name', rp.first_name,
                       'recommender_last_name', rp.last_name,
                       'recommender_phone', rp.phone,
                       'care_type', n.care_type,
                       'review_hold', n.review_hold,
                       'recommended_at', n.created_at)
                from caregiver_nominations n
                join caregivers c on c.id = n.caregiver_id
                left join people rp on rp.id = n.person_id
               where n.id = cc.via_nomination_id
             ) as via
      from caregiver_claims cc
      join people p on p.id = cc.person_id
      left join caregivers lc on lc.id = cc.linked_caregiver_id
      where not cc.is_test
      order by cc.status = 'pending' desc, cc.created_at desc
      limit 200
    `,
  );

  return list.map((r) => ({
    id: col(r.id),
    first_name: col(r.first_name),
    last_initial: col(r.last_initial),
    phone: adminPhone(r.phone as string | null),
    roles_wanted: col(r.roles_wanted ?? []),
    age_experience: col(r.age_experience ?? []),
    strengths: col(r.strengths ?? []),
    areas_served: col(r.areas_served ?? []),
    drives: col(r.drives),
    days_available: col(r.days_available ?? []),
    available_from: col(r.available_from),
    hours_note: col(r.hours_note),
    rate_band: col(r.rate_band),
    appear_in_answers: col(r.appear_in_answers),
    open_to_introductions: col(r.open_to_introductions),
    open_to_reference_intros: col(r.open_to_reference_intros),
    consent_text_version: col(r.consent_text_version),
    status: col(r.status),
    linked_caregiver: col(r.linked_caregiver_id)
      ? {
          id: r.linked_caregiver_id as string,
          first_name: r.linked_first_name as string,
          last_initial: r.linked_last_initial as string | null,
        }
      : null,
    candidates: Array.isArray(r.candidates) ? r.candidates : [],
    via: viaOf(r.via),
    created_at: col(r.created_at),
  }));
}

/** The token-resolved recommendation, reshaped for the page (or null). */
function viaOf(v: unknown): CaregiverClaimRow["via"] {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  return {
    nomination_id: String(r.nomination_id),
    caregiver_id: String(r.caregiver_id),
    caregiver_first_name: String(r.caregiver_first_name ?? ""),
    caregiver_last_initial: (r.caregiver_last_initial as string | null) ?? null,
    consent_status: String(r.consent_status ?? ""),
    recommender: r.recommender_id
      ? {
          id: String(r.recommender_id),
          name: fullName(
            r.recommender_first_name as string | null,
            r.recommender_last_name as string | null,
          ),
          phone: adminPhone((r.recommender_phone as string | null) ?? null),
        }
      : null,
    care_type: (r.care_type as string | null) ?? null,
    review_hold: r.review_hold === true,
    recommended_at: String(r.recommended_at ?? ""),
  };
}

/* ── 2.2 Founding queue ──────────────────────────────────────────────────── */

async function foundingQueue(db: Db): Promise<AdminResourceRows["founding"]> {
  const complete = await completeCounts(db);
  const completeCount = completeCountSql(complete, sql`fc.person_id`);
  const list = await rows(
    db,
    sql`
      select fc.*, p.first_name, p.last_name, p.phone, p.neighborhood,
             p.invited_via_group, p.source, p.invite_code, p.created_at,
             coalesce(array_agg(c.birth_year) filter (where c.birth_year is not null), '{}') as birth_years,
             (select ps.option_value from person_schools ps
                where ps.person_id = p.id limit 1)                                as school,
             -- 27 Oct: their cards and nominations, as the contributor page
             -- counts them — not Seed Tool submissions, which missed every SMS
             -- capture and approved Network Ask reply.
             (select count(*) from share_contributions sc join shares s on s.id = sc.share_id
                where sc.person_id = p.id and not sc.is_test
                  and s.kind::text = 'activity')                                  as activities,
             (select count(*) from caregiver_nominations cn
                where cn.person_id = p.id and not cn.is_test)                     as caregivers,
             (select count(*) from share_contributions sc join shares s on s.id = sc.share_id
                where sc.person_id = p.id and not sc.is_test
                  and s.kind::text = 'place')                                     as places,
             (select count(*) from share_contributions sc join shares s on s.id = sc.share_id
                where sc.person_id = p.id and not sc.is_test
                  and s.kind::text = 'tip')                                       as tips,
             (select count(*) from share_contributions sc join shares s on s.id = sc.share_id
                where sc.person_id = p.id and not sc.is_test
                  and s.kind::text = 'doctor')                                    as doctors
      from founding_checklist fc
      join people p on p.id = fc.person_id
      left join children c on c.person_id = p.id
      where ${AWAITING_FOUNDING_DECISION}
        /**
         * THE QUEUE IS THE REQUIREMENTS, not everybody who finished.
         * writeCompletion writes pending_founding for every parent who
         * reaches the end of the flow, so before 16 Sep this listed all of
         * them — fifteen people, none of whom had two approved contributions,
         * under a heading asking whether each was really from the group.
         *
         * Filtered here rather than sorted, because the developer's sentence is
         * *"після цього рекорд додається в чергу"*: a record arrives once it is
         * ready, and a queue that also lists the not-yet-ready is a queue
         * somebody has to re-triage by eye every morning.
         *
         * NOTE: the predicate is meetsFoundingRequirements — the very one
         * the overview counts the nav badge from. This query used to restate
         * only two of its six conditions (depth and approvals), so a parent
         * with an unverified number, or a "reason" under twelve characters,
         * sat in the queue while the badge - and rewardStatus - called them
         * unqualified: the two-expressions-that-happen-to-agree fault (29 Sep).
         */
        and ${meetsFoundingRequirements(completeCount)}
      group by fc.person_id, fc.founding, fc.verified, fc.has_neighborhood,
               fc.has_children, fc.allowance_ok, fc.qualifying_approved,
               fc.caregiver_approved, fc.profile_depth,
               fc.approved_contributions, fc.longest_reason, p.id
      order by p.created_at desc
      limit 300
    `,
  );

  return list.map((r) => ({
    id: col(r.person_id),
    name: fullName(r.first_name, r.last_name),
    phone: adminPhone(r.phone as string | null),
    neighborhood: col(r.neighborhood),
    child_birth_years: (r.birth_years as number[]) ?? [],
    school: col(r.school),
    invited_by: col(r.invited_via_group),
    arrived_via: col(r.invite_code ?? r.source),
    submissions: {
      activities: Number(r.activities ?? 0),
      caregivers: Number(r.caregivers ?? 0),
      places: Number(r.places ?? 0),
      tips: Number(r.tips ?? 0),
      doctors: Number(r.doctors ?? 0),
    },
    checklist: {
      verified: col(r.verified),
      has_neighborhood: col(r.has_neighborhood),
      has_children: col(r.has_children),
      allowance_ok: col(r.allowance_ok),
      qualifying_approved: Number(r.qualifying_approved ?? 0),
      caregiver_approved: Number(r.caregiver_approved ?? 0),
      /* The two the queue is now filtered on, carried so the card can show what
         it is about to pay for rather than only that it qualified. */
      profile_depth: Number(r.profile_depth ?? 0),
      approved_contributions: complete.get(String(r.person_id)) ?? 0,
    },
    status: col(r.founding),
    created_at: col(r.created_at),
  }));
}

/* ── Invites (one per group) ─────────────────────────────────────────────── */

/**
 * Every invite with what it actually produced.
 *
 * `delivered` is the number worth reading: contributors who arrived on this code
 * *and* have at least one approved contribution. A group that delivers two out of
 * forty is telling you something a click count never would — and `founding_checklist`
 * is where "approved contribution" is defined, so this cannot drift from the
 * founding queue's idea of the same thing.
 *
 * One statement with scalar sub-selects rather than three round trips (CLAUDE.md:
 * against the pooler the round trip is the cost, not the query).
 */
async function inviteRows(db: Db): Promise<AdminResourceRows["invites"]> {
  const list = await rows(
    db,
    sql`
      select i.*,
             -- Whose link it is, when a parent's. An admin's individual link has
             -- no person behind it and is named by created_by instead.
             (select trim(concat(rp.first_name, ' ', rp.last_name)) from people rp
               where rp.id = i.referrer_person_id)                      as referrer_name,
             (select count(*) from people p
               where p.invite_id = i.id and not p.is_test)              as contributors,
             (select count(*) from people p
               join founding_checklist fc on fc.person_id = p.id
              where p.invite_id = i.id and not p.is_test
                and (fc.qualifying_approved > 0 or fc.caregiver_approved > 0)) as delivered
      from invites i
      order by i.active desc, i.created_at desc
      limit 200
    `,
  );

  return list.map((r) => ({
    id: col(r.id),
    code: col(r.code),
    label: col(r.label),
    market_id: col(r.market_id),
    kind: (r.kind ?? "group") as "group" | "school" | "personal",
    group_option_value: col(r.group_option_value),
    school_option_value: col(r.school_option_value ?? null),
    referrer_name: (r.referrer_name as string | null) || null,
    active: r.active === true,
    note: col(r.note),
    opens: Number(r.opens ?? 0),
    contributors: Number(r.contributors ?? 0),
    delivered: Number(r.delivered ?? 0),
    created_at: col(r.created_at),
    created_by: col(r.created_by),
  }));
}

/* ── Consent export (A2P §3.3) ───────────────────────────────────────────── */

/**
 * Every consent decision, newest first, with the opt-out state that may have
 * overridden it. A2P §3.3: "consent records must be exportable — if there's ever a
 * TCPA complaint, this table is the defense."
 *
 * Two deliberate choices. Test rows are included, because a complaint is about a
 * phone number and not about our idea of which rows count — and they are labelled
 * rather than hidden. And the opt-out is joined from `sms_opt_outs` by phone
 * rather than looked up per row: the defence has to show the *sequence* (agreed
 * here, withdrew there), and one join gives it.
 */
async function consentRows(db: Db): Promise<AdminResourceRows["consents"]> {
  const list = await rows(
    db,
    sql`
      select c.id, c.person_id, c.scope, c.status, c.source,
             c.text_version, c.captured_at,
             p.first_name, p.last_name, p.phone, p.is_test,
             -- Both halves of the sequence (27 Oct): setOptOut keeps
             -- opted_out_at on START and stamps opted_in_at, so reading only
             -- the first showed a number that texted START as still opted out.
             -- "Current" is the send layer's rule (outreach.ts).
             o.opted_out_at, o.opted_in_at,
             (o.phone is not null
              and (o.opted_in_at is null or o.opted_in_at < o.opted_out_at)) as opted_out
      from consents c
      left join people p on p.id = c.person_id
      left join sms_opt_outs o on o.phone = p.phone
      order by c.captured_at desc
      limit 5000
    `,
  );

  return list.map((r) => ({
    id: col(r.id),
    person_id: col(r.person_id),
    name: fullName(r.first_name, r.last_name),
    phone: col(r.phone),
    scope: col(r.scope),
    status: col(r.status),
    source: col(r.source),
    text_version: col(r.text_version),
    captured_at: col(r.captured_at),
    opted_out_at: col(r.opted_out_at),
    opted_in_at: (r.opted_in_at as string | null) ?? null,
    opted_out: r.opted_out === true,
    is_test: r.is_test === true,
  }));
}

/* ── 2.8 Audit ───────────────────────────────────────────────────────────── */

async function auditRows(db: Db): Promise<AdminResourceRows["audit"]> {
  const list = await rows(
    db,
    sql`select * from audit_log order by at desc limit ${AUDIT_PAGE_SIZE}`,
  );
  return list.map((r) => ({
    id: col(r.id),
    at: col(r.at),
    user: col(r.actor),
    action: col(r.action),
    resource: col(r.resource),
    resource_id: col(r.resource_id),
    before: col(r.before),
    after: col(r.after),
  }));
}

function fullName(first: unknown, last: unknown): string | null {
  const f = typeof first === "string" ? first : "";
  const l = typeof last === "string" ? last : "";
  const name = `${f} ${l}`.trim();
  return name === "" ? null : name;
}

/**
 * 6.7 — the matching harness.
 *
 * Runs the real scorer against real seed data and hands back the ranking *with
 * its reasons*, so matching can be argued with before anything is ever sent.
 *
 * ## Why it reuses `matchesFor` rather than scoring here
 *
 * Because a harness that scored differently from the thing it validates is worse
 * than no harness. Every number on the page comes from the same
 * `lib/server/repo/matching.ts` call a live Ask will make, including the weights
 * and the approval gate — the page's only additions are names, so a human can
 * recognise who came back.
 *
 * ## The one thing it deliberately does not do
 *
 * Send. Its only writes are the weights and the context step (`matching.weight`,
 * `matching.relevance_step`) — numbers, never a message. The estimate's own framing is
 * "validated **before** any live outreach", and a page that could both score and
 * message would make the pilot's first blast one mis-click away.
 */
async function matchingHarness(db: Db, params: Record<string, unknown>): Promise<AdminResourceRows["matching"]> {
  /* Who can be asked about, and who can be asked. Contributors first, so the
     picker leads with the people whose graph is actually populated. */
  const people = (await rows(
    db,
    sql`select p.id, p.first_name, p.last_name, p.neighborhood,
               (select count(*)::int from social_affinities sa where sa.person_id = p.id) as edges
          from people p
         where not p.is_test
           and p.first_name is not null
         order by edges desc, p.first_name
         limit 200`,
  )).map((r: Row) => ({
    person_id: String(r.id),
    name: [r.first_name, r.last_name].filter(Boolean).join(" ") || null,
    neighborhood: r.neighborhood ? String(r.neighborhood) : null,
  }));

  const askerId = String(params.asker ?? "");
  const wanted = Math.min(20, Math.max(1, Number(params.wanted ?? 5) || 5));

  /**
   * The context step, read the same way for both branches below.
   *
   * `numeric` arrives as a **string** from postgres.js, and null when the row
   * is missing — a deployment that has not run `0036`. Null is passed through
   * rather than defaulted to `RELEVANCE_STEP`, because the page has to be able
   * to say "this is what the code uses, and nothing here can change it" instead
   * of offering a field whose value nothing reads.
   */
  const [setting] = await rows(
    db,
    sql`select value from matching_settings where key = 'relevance_step'`,
  );
  const parsed = setting ? Number(setting.value) : NaN;
  const step = Number.isFinite(parsed) ? parsed : null;

  if (!askerId) {
    /**
     * The coefficients come back even with nobody picked, and that is not
     * padding: since 2 Sep they are editable on this page, and configuration a
     * reader can only reach by first choosing a parent to score is
     * configuration hidden behind an unrelated step. One extra round trip on a
     * page that has not run a scoring query at all.
     */
    return {
      asker: null,
      ranked: [],
      cold: false,
      wanted,
      found: 0,
      weights: sortWeights(
        (await rows(
          db,
          sql`select affinity_type, weight from affinity_weights`,
        )).map((r: Row) => ({
          affinity_type: String(r.affinity_type),
          weight: Number(r.weight),
        })),
      ),
      relevance_step: step,
      people,
    } satisfies MatchingResult;
  }

  const outcome = await matchesFor({ askerId, wanted });

  /* Names for the ids the scorer returned — one query, not one per row. */
  const ids = outcome.ranked.map((r) => r.person_id);
  const named = new Map<string, Row>();
  if (ids.length > 0) {
    /* An array literal, not `sql.array`: drizzle expands a JS array into a record
       and `unnest` then fails — the same trap `repo/caregiver.ts` and
       `option.promote` already carry a comment about. */
    const literal = `{${ids.map((id: string) => `"${id}"`).join(",")}}`;
    for (const r of await rows(
      db,
      sql`select p.id, p.first_name, p.last_name, p.phone,
                 (select count(*)::int
                    from share_contributions sc
                    join shares s on s.id = sc.share_id
                   where sc.person_id = p.id
                     and sc.status = 'approved' and s.status = 'approved') as approved
            from people p
           where p.id = any(${literal}::uuid[])`,
    )) {
      named.set(String(r.id), r);
    }
  }

  const askerRow = outcome.asker
    ? (
        await rows(
          db,
          sql`select first_name, last_name from people where id = ${outcome.asker.person_id}::uuid`,
        )
      )[0]
    : null;

  return {
    asker: outcome.asker
      ? {
          person_id: outcome.asker.person_id,
          name: askerRow
            ? [askerRow.first_name, askerRow.last_name].filter(Boolean).join(" ") || null
            : null,
          neighborhood: outcome.asker.neighborhood,
          child_birth_years: outcome.asker.child_birth_years,
          edges: outcome.asker.edges.length,
          relevance: outcome.asker.relevance.length,
        }
      : null,
    ranked: outcome.ranked.map((r): MatchCandidateRow => {
      const p = named.get(r.person_id);
      return {
        person_id: r.person_id,
        name: p ? [p.first_name, p.last_name].filter(Boolean).join(" ") || null : null,
        neighborhood: null,
        phone: adminPhone(p?.phone ? String(p.phone) : null),
        score: r.score,
        affinity: r.affinity,
        relevance: r.relevance,
        reasons: r.reasons,
        approved_contributions: Number(p?.approved ?? 0),
      };
    }),
    cold: outcome.cold,
    wanted: outcome.wanted,
    found: outcome.found,
    weights: sortWeights(
      Object.entries(outcome.config.weights).map(([affinity_type, weight]) => ({
        affinity_type,
        weight: Number(weight),
      })),
    ),
    relevance_step: step,
    people,
  } satisfies MatchingResult;
}

/**
 * One order for the coefficients, and it is **not** by weight.
 *
 * They used to come back heaviest first, which reads well in a list and is
 * wrong for a set of inputs: now that each one is an editable field, sorting by
 * value means a row jumps to a different place in the list the moment somebody
 * changes it — under the cursor of the person who just typed. Sorted by name,
 * the field an admin is editing stays where they found it.
 */
function sortWeights(
  weights: Array<{ affinity_type: string; weight: number }>,
): Array<{ affinity_type: string; weight: number }> {
  return [...weights].sort((a, b) => a.affinity_type.localeCompare(b.affinity_type));
}

/**
 * 14.2 — answers waiting for a person.
 *
 * The queue leads with what is still unread, because that is the worklist; sent
 * and rejected ones follow so a reviewer can see what they decided this morning
 * without leaving the page.
 *
 * `known_person` is carried because it changes what the reviewer is looking at:
 * an answer to somebody with no profile is a **cold inbound** (5.9), typically
 * from a forwarded answer, and the first reply they get is the whole of their
 * first impression.
 */
async function answerQueue(db: Db): Promise<AnswerRow[]> {
  const found = await rows(
    db,
    sql`
      select a.id, a.question_text, a.answer_text, a.hold_reason, a.labels,
             a.public_only, a.next_step, a.status, a.created_at, a.sent_at,
             a.phone, p.first_name, p.last_name, p.id as person_id,
             /* How many *other* answers are waiting for this number on this
                question. A window rather than a second query — and it runs
                before the LIMIT, over every non-test answer, so the count
                stays true on the day the queue is longer than the hundred
                rows this page renders. */
             sum(case when a.status = 'pending_review' then 1 else 0 end)
               over (partition by a.phone, a.question_text)
               - case when a.status = 'pending_review' then 1 else 0 end
               as pending_twins,
             /* 26 Oct — a Deep Dive report is an answers row a deep_dives row
                points at; its labels are [] by construction (deep-dive.ts). */
             exists (select 1 from deep_dives dd where dd.answer_id = a.id)
               as deep_dive
        from answers a
        left join people p on p.id = a.person_id
       where not a.is_test
       order by
         -- 26 Oct: approved-but-unsent is a parent still waiting too (the
         -- sidebar counts it), so it is in the head of the list, not cut at
         -- a hundred behind sent rows.
         case a.status when 'pending_review' then 0 when 'approved' then 1 else 2 end,
         a.created_at desc
       limit 100
    `,
  );

  return found.map((r) => ({
    id: String(r.id),
    question: String(r.question_text ?? ""),
    answer_text: String(r.answer_text ?? ""),
    hold_reason: String(r.hold_reason ?? ""),
    labels: (r.labels as string[] | null) ?? [],
    public_only: r.public_only === true,
    next_step: String(r.next_step ?? "none"),
    status: String(r.status ?? "pending_review"),
    asker: [r.first_name, r.last_name].filter(Boolean).join(" ") || null,
    asker_phone: adminPhone(r.phone ? String(r.phone) : null),
    known_person: r.person_id !== null,
    /* Only meaningful while this row is itself waiting: on a sent one the
       window still counts the pending twins, and "3 more waiting" under a
       decision already taken would be a fact about somebody else's row. */
    duplicates:
      String(r.status ?? "") === "pending_review" ? Number(r.pending_twins ?? 0) : 0,
    deep_dive: r.deep_dive === true,
    created_at: String(r.created_at ?? ""),
    sent_at: (r.sent_at as string | null) ?? null,
  }));
}

/**
 * 7.6 — blast responses waiting to be read, with their merge candidates.
 *
 * ## The candidates are the point
 *
 * 7.9 asks for "likely-duplicate candidates surfaced so it can be merged as a
 * validation instead of creating a second copy of the same place". That sentence
 * is the difference between a knowledge base that compounds and one that
 * fragments: two parents saying the same class is good is the
 * `Validated by multiple parents` label, while two records each with one parent
 * is nothing at all.
 *
 * A merge that is one click harder than creating is a merge that stops happening,
 * so the candidates arrive with the row rather than behind a search.
 *
 * Matching is by trigram similarity against the share name, restricted to the
 * blast's own market. Deliberately loose: this is a suggestion for a human, and a
 * near-miss that gets ignored costs a glance, while a miss costs a duplicate that
 * nobody will ever notice.
 */
async function blastResponses(db: Db): Promise<BlastResponseRow[]> {
  const found = await rows(
    db,
    sql`
      select
        br.blast_id, br.person_id, br.response_text, br.responded_at,
        br.quality, br.review_status,
        b.question_text, b.tier, b.category, b.neighborhood, b.market_id,
        p.first_name, p.last_name, p.phone,
        (select count(*)::int
           from share_contributions sc
           join shares s on s.id = sc.share_id
          where sc.person_id = p.id
            and sc.status = 'approved' and s.status = 'approved')  as approved_count,
        coalesce((
          select json_agg(c) from (
            select s.id as share_id, s.name, s.kind::text as kind,
                   (select count(*)::int from share_contributions x
                     where x.share_id = s.id and x.firsthand)      as firsthand_count
              from shares s
             where s.market_id = b.market_id
               and not s.is_test
               and s.status <> 'rejected'
               -- Loose on purpose: a suggestion for a human. pg_trgm is already
               -- installed for the taxonomy search.
               and similarity(s.name, br.response_text) > 0.12
             order by similarity(s.name, br.response_text) desc
             limit 4) c), '[]'::json)                              as candidates
      from blast_recipients br
      join blasts b on b.id = br.blast_id
      join people p on p.id = br.person_id
      where br.response_text is not null
        and not b.is_test
      order by
        -- Unread first, then newest: the queue is a worklist, not an archive.
        case when br.review_status = 'pending_review' then 0 else 1 end,
        br.responded_at desc nulls last
      limit 100
    `,
  );

  return found.map((r) => ({
    blast_id: String(r.blast_id),
    person_id: String(r.person_id),
    question: String(r.question_text ?? ""),
    tier: String(r.tier ?? ""),
    category: r.category ? String(r.category) : null,
    neighborhood: r.neighborhood ? String(r.neighborhood) : null,
    responder: [r.first_name, r.last_name].filter(Boolean).join(" ") || null,
    responder_phone: adminPhone(r.phone ? String(r.phone) : null),
    responder_contributions: Number(r.approved_count ?? 0),
    response_text: String(r.response_text ?? ""),
    responded_at: (r.responded_at as string | null) ?? null,
    quality: r.quality === null ? null : Number(r.quality),
    review_status: String(r.review_status ?? "pending_review"),
    merge_candidates: (r.candidates ?? []) as BlastResponseRow["merge_candidates"],
  }));
}

/**
 * 12.5 — the delivery picture, for the admin view.
 *
 * Thin on purpose: `deliveryCountsOn` does the one query and `deliveryHealth`
 * turns it into the rate and the alerts. Both are used by the daily check too,
 * so the page and the alarm can never disagree about what 95% means.
 *
 * On the caller's connection, so a failure is an error on the page and in
 * Pando MCP's `delivery_health`, never "not configured" (23 Nov). With no
 * database at all the admin route answers `configured: false` before it reads.
 */
async function deliveryHealthRow(
  db: Db,
  params: Record<string, unknown>,
): Promise<DeliveryHealthRow> {
  const windowDays = Math.min(90, Math.max(1, Number(params.days ?? 7) || 7));
  const counts = await deliveryCountsOn(db, windowDays);
  return {
    configured: true,
    relay: isSlackRelayEnabled(),
    window_days: windowDays,
    ...deliveryHealth(counts),
  };
}
/* ── 14.1 Conversations ──────────────────────────────────────────────────── */

/**
 * Every parent Pando has exchanged a message with, newest first.
 *
 * **No message bodies, because `message_log` holds none** — see
 * `ConversationRow`. What this answers instead is the set of questions an admin
 * actually arrives with: did Pando text her, did it arrive, did she reply, and
 * how often has she been asked lately. The last two are the same arithmetic the
 * response-rate governor acts on (8.4), so a contributor whose tier is about to
 * drop is visible here before it does.
 *
 * One statement, and the counters are `filter (where …)` aggregates rather than
 * separate reads — the 10 Aug rule that against the pooler the round trips are
 * the cost and the query itself is single digits.
 */
async function conversationRows(db: Db): Promise<AdminResourceRows["conversations"]> {
  const list = await rows(
    db,
    sql`
      select
        p.id, p.first_name, p.last_name, p.phone, p.is_test,
        max(m.sent_at)                                                as last_at,
        count(*) filter (where m.direction = 'out')::int              as sent,
        count(*) filter (where m.direction = 'in')::int               as received,
        -- The governor's own arithmetic (repo/outreach.ts), and the standing
        -- view's: requests only, a retry once, a thank-you not at all, and
        -- answered = distinct requests replied to. Until 25 Sep this counted
        -- every outreach row and every linked text, so a weekly thank-you read
        -- as "1 asked, 0 answered" and one answer in three texts as three.
        count(*) filter (where m.direction = 'out'
                           and m.category = 'outreach'
                           and m.retry_of is null
                           and m.template is distinct from 'thanks'
                           and m.sent_at > now() - make_interval(days => ${ALLOWANCE_WINDOW_DAYS}))::int as outreach_30,
        count(distinct m.responded_to) filter (where m.direction = 'in'
                           and m.responded_to is not null
                           and m.sent_at > now() - make_interval(days => ${RESPONSE_WINDOW_DAYS}))::int as answered_30,
        count(*) filter (where m.status in ('failed', 'undelivered'))::int  as failed,
        (array_agg(m.direction order by m.sent_at desc))[1]           as last_direction,
        (array_agg(m.template order by m.sent_at desc))[1]            as last_template
      from message_log m
      join people p on p.id = m.person_id
      group by p.id, p.first_name, p.last_name, p.phone, p.is_test
      order by max(m.sent_at) desc
      limit 200`,
  );

  /**
   * Messages with nobody attached, counted rather than listed.
   *
   * Two things produce them and both are legitimate: a cold inbound from a
   * number Pando had not yet made a person for, and a caregiver who texted
   * DELETE — `message_log.person_id` is `on delete set null`, so the row
   * survives them (11.3). A count says the history is not the whole story
   * without pretending there is somebody to open.
   */
  const [orphans] = await rows(
    db,
    sql`select count(*)::int as n from message_log where person_id is null`,
  );

  return {
    rows: list.map((r: Row) => ({
      person_id: String(r.id),
      name: [r.first_name, r.last_name].filter(Boolean).join(" ") || null,
      phone: adminPhone(r.phone as string | null),
      last_at: String(r.last_at),
      last_direction: r.last_direction === "in" ? "in" : "out",
      last_template: r.last_template ? String(r.last_template) : null,
      sent: Number(r.sent ?? 0),
      received: Number(r.received ?? 0),
      outreach_30: Number(r.outreach_30 ?? 0),
      answered_30: Number(r.answered_30 ?? 0),
      failed: Number(r.failed ?? 0),
      is_test: r.is_test === true,
    })),
    unattributed: Number(orphans?.n ?? 0),
  } satisfies ConversationsResult;
}

/**
 * One parent's history, oldest first — the order a conversation happened in.
 *
 * Their own agreement rides along (allowance, and whether they have opted out),
 * because the history only means anything read against what they permitted:
 * eight outbound messages is either well inside "ask me anytime" or a bug,
 * and the page cannot tell without it.
 */
async function conversationDetail(db: Db, personId: string): Promise<AdminResourceRows["conversation"]> {
  if (!personId) return null;

  const [person] = await rows(
    db,
    sql`
      select p.id, p.first_name, p.last_name, p.phone,
             p.monthly_contact_allowance, p.allowance_mode::text as allowance_mode,
             exists (
               select 1 from sms_opt_outs o
                where o.phone = p.phone
                  and o.opted_out_at is not null
                  and (o.opted_in_at is null or o.opted_in_at < o.opted_out_at)
             ) as opted_out,
             -- 27 Oct: the governor's two counts, the list row's arithmetic
             -- (outreach_30 / answered_30 above), so the page can say the
             -- allowance Pando applies when it is not the one they chose.
             (select count(*)::int from message_log m
               where m.person_id = p.id and m.direction = 'out'
                 and m.category = 'outreach' and m.retry_of is null
                 and m.template is distinct from 'thanks'
                 and m.sent_at > now() - make_interval(days => ${ALLOWANCE_WINDOW_DAYS})) as asked_30,
             (select count(distinct m.responded_to)::int from message_log m
               where m.person_id = p.id and m.direction = 'in'
                 and m.responded_to is not null
                 and m.sent_at > now() - make_interval(days => ${RESPONSE_WINDOW_DAYS})) as answered_30
        from people p
       where p.id = ${personId}::uuid
       limit 1`,
  );
  if (!person) return null;
  const stated = {
    allowance_mode: person.allowance_mode === "as_relevant" ? "as_relevant" : "fixed",
    monthly_contact_allowance:
      person.monthly_contact_allowance === null ? null : Number(person.monthly_contact_allowance),
  } as const;
  /* The send layer's own rule (`effectiveAllowance`), as the standing view reads it. */
  const applied = effectiveAllowance(stated, {
    sent_last_30_days: Number(person.asked_30 ?? 0),
    sent_last_7_days: 0,
    responded_last_30_days: Number(person.answered_30 ?? 0),
    last_outreach_at: null,
    pings_this_month: 0,
    blast_today: false,
  });

  const messages = await rows(
    db,
    sql`
      select id, direction, category, template, sent_at, status, error_code,
             responded_to
        from message_log
       where person_id = ${personId}::uuid
       order by sent_at asc
       limit 500`,
  );

  return {
    person_id: String(person.id),
    name: [person.first_name, person.last_name].filter(Boolean).join(" ") || null,
    phone: adminPhone(person.phone as string | null),
    monthly_contact_allowance:
      person.monthly_contact_allowance === null
        ? null
        : Number(person.monthly_contact_allowance),
    allowance_mode: person.allowance_mode === "as_relevant" ? "as_relevant" : "fixed",
    effective_allowance: applied.allowance,
    allowance_lowered: applied.lowered,
    opted_out: person.opted_out === true,
    messages: messages.map((m: Row) => ({
      id: String(m.id),
      direction: m.direction === "in" ? "in" : "out",
      category: String(m.category),
      template: m.template ? String(m.template) : null,
      sent_at: String(m.sent_at),
      status: m.status ? String(m.status) : null,
      error_code: m.error_code === null || m.error_code === undefined ? null : Number(m.error_code),
      /* 8.4's signal: an inbound that named an outbound is what the governor
         counts as a response. Carried as a boolean because the id itself is of
         no use on screen. */
      answered_something: m.responded_to !== null && m.responded_to !== undefined,
    })),
  } satisfies ConversationDetail;
}

/* ── 14.9 Freshness outcomes ─────────────────────────────────────────────── */

/**
 * Records a contributor said are no longer worth recommending.
 *
 * 10.2 marks such a record stale and raises `recommendation_withdrawn` — and
 * deliberately does **not** reject it, because one parent's changed mind is
 * evidence rather than a verdict. This is the queue where somebody decides, and
 * the two numbers that make it a decision rather than a formality are
 * `firsthand_count` and `recommending_count`: a record three other parents still
 * stand behind is a different case from one nobody else has used.
 *
 * Driven from the open flag rather than from `freshness_pings.still_good`, so
 * clearing this queue and clearing the flag are the same act — a row that
 * disappeared from here while its flag stayed open would leave the Flags page
 * insisting on something this page had already dealt with.
 */
async function freshnessOutcomes(db: Db): Promise<AdminResourceRows["freshness"]> {
  const list = await rows(
    db,
    sql`
      select
        s.id, s.name, s.kind::text as kind, s.neighborhoods,
        s.last_confirmed_at, s.freshness_state, s.status::text as status, s.is_test,
        p.first_name                                                  as said_no_by,
        -- Scalar sub-selects, not two left joins under one group by: joining
        -- the "no" replies and the contributions together multiplied every
        -- contribution by the number of "no"s, so two withdrawals showed twice
        -- the parents and twice the recommenders (25 Sep).
        (select max(fp.answered_at) from freshness_pings fp
          where fp.share_id = s.id and fp.still_good = false)         as said_no_at,
        (select count(*) from share_contributions sc
          where sc.share_id = s.id and not sc.is_test
            and sc.firsthand and sc.status = 'approved')::int         as firsthand_count,
        -- "Would still recommend" leaves out anybody who has since said no to
        -- a freshness ping about this record: their contribution still reads
        -- "yes", and counting it made a record whose only parent took it back
        -- read "1 still recommends it".
        (select count(*) from share_contributions sc
          where sc.share_id = s.id and not sc.is_test
            and sc.firsthand and sc.status = 'approved'
            and sc.recommendation in ('yes','yes_with_caveats')
            and not exists (
              select 1 from freshness_pings fp
               where fp.share_id = s.id and fp.person_id = sc.person_id
                 and fp.still_good = false))::int                     as recommending_count
      from flags f
      join shares s on s.id = f.subject_id
      left join people p on p.id = f.person_id
      where f.reason = 'recommendation_withdrawn'
        and f.status = 'open'
      order by said_no_at desc nulls last
      limit 200`,
  );

  return list.map((r: Row) => ({
    share_id: String(r.id),
    name: String(r.name),
    kind: String(r.kind),
    neighborhoods: (r.neighborhoods as string[] | null) ?? [],
    said_no_by: r.said_no_by ? String(r.said_no_by) : null,
    said_no_at: r.said_no_at ? String(r.said_no_at) : null,
    firsthand_count: Number(r.firsthand_count ?? 0),
    recommending_count: Number(r.recommending_count ?? 0),
    last_confirmed_at: r.last_confirmed_at ? String(r.last_confirmed_at) : null,
    freshness_state: String(r.freshness_state),
    status: String(r.status),
    is_test: r.is_test === true,
  })) satisfies FreshnessOutcomeRow[];
}

/* ── 14.4 Contributor standing ───────────────────────────────────────────── */

/**
 * Counters, response rate, tier and limits — the four things the row names.
 *
 * The tier is **computed here from the events**, never read from a column:
 * `tierFor` recomputes on every call precisely so there is no second copy to go
 * stale (9.4), and this page is the first thing that has ever consumed it.
 *
 * The response rate is null below `RESPONSE_MIN_SAMPLE`, deliberately — one
 * unanswered request out of one is a 0% rate, and putting that on screen would
 * show a contributor's very first missed message as a verdict. `governed` is
 * what the send layer would actually do about it, so the page reports the
 * consequence rather than leaving a reader to infer it from a percentage.
 */
async function contributorStanding(db: Db): Promise<AdminResourceRows["standing"]> {
  const list = await rows(
    db,
    sql`
      select
        p.id, p.first_name, p.last_name, p.phone, p.is_test,
        p.founding::text as founding,
        p.monthly_contact_allowance, p.allowance_mode::text as allowance_mode,
        count(e.id) filter (where e.kind = 'contribution_approved')::int as contributions_approved,
        count(e.id) filter (where e.kind = 'blast_answered')::int        as asks_answered,
        count(e.id) filter (where e.kind = 'freshness_confirmed')::int   as freshness_confirmed,
        count(e.id) filter (where e.kind = 'answer_used')::int           as answers_used,
        count(e.id) filter (where e.kind = 'blast_answered'
                              and e.quality is null)::int                as asks_unrated,
        count(e.id) filter (where e.kind = 'blast_answered'
                              and e.quality >= 3)::int                   as asks_good,
        -- The governor's own two numbers, counted the way the send layer counts
        -- them (repo/outreach.ts): requests only, a retry once, a thank-you not
        -- at all, and answered = distinct requests replied to. A standing view
        -- that counted differently would show a rate the governor never used.
        (select count(*) from message_log m
          where m.person_id = p.id and m.direction = 'out'
            and m.category = 'outreach'
            and m.retry_of is null
            and m.template is distinct from 'thanks'
            and m.sent_at > now() - make_interval(days => ${ALLOWANCE_WINDOW_DAYS}))::int             as asked_30,
        (select count(distinct m.responded_to) from message_log m
          where m.person_id = p.id and m.direction = 'in'
            and m.responded_to is not null
            and m.sent_at > now() - make_interval(days => ${RESPONSE_WINDOW_DAYS}))::int             as answered_30,
        -- What the page shows (27 Oct): replies to the requests counted in
        -- asked_30 — a reply this month to last month's request counted above
        -- and not in asked_30, so the rate could read 2 of 1 · 200%. The
        -- governor's own number stays above, for effectiveAllowance.
        (select count(distinct q.id) from message_log m
           join message_log q on q.id = m.responded_to
          where m.person_id = p.id and m.direction = 'in'
            and q.person_id = p.id and q.direction = 'out'
            and q.category = 'outreach'
            and q.retry_of is null
            and q.template is distinct from 'thanks'
            and q.sent_at > now() - make_interval(days => ${RESPONSE_WINDOW_DAYS}))::int             as answered_in_window,
        -- A current STOP (the send layer's rule, outreach.ts): nobody asks them.
        exists (select 1 from sms_opt_outs o
                 where o.phone = p.phone
                   and (o.opted_in_at is null or o.opted_in_at < o.opted_out_at)) as opted_out,
        exists (select 1 from caregiver_claims cl where cl.person_id = p.id) as is_caregiver
      from people p
      left join impact_events e on e.person_id = p.id and not e.is_test
      -- Everybody, named or not (27 Oct): a parent who only ever texted has no
      -- first name and can still be asked, so the filter hid exactly the
      -- people whose standing nobody had looked at. Shown by number instead.
      group by p.id, p.first_name, p.last_name, p.phone, p.is_test, p.founding,
               p.monthly_contact_allowance, p.allowance_mode
      order by p.first_name nulls last, p.created_at desc
      limit 300`,
  );

  return list.map((r: Row) => {
    const contributions = Number(r.contributions_approved ?? 0);
    const confirmed = Number(r.freshness_confirmed ?? 0);
    const unrated = Number(r.asks_unrated ?? 0);
    const good = Number(r.asks_good ?? 0);

    /**
     * The same arithmetic `lib/tiers.ts` does, fed the counts this query already
     * grouped rather than a row per event — rebuilding the events one by one to
     * hand to `responseEquivalents` would be a loop to undo a `group by`. The
     * weights are **imported**, never restated, so the two cannot drift.
     */
    const equivalents =
      contributions * EVENT_WEIGHT.contribution_approved +
      good * EVENT_WEIGHT.blast_answered +
      unrated * (EVENT_WEIGHT.blast_answered / 2) +
      confirmed * EVENT_WEIGHT.freshness_confirmed;

    const tier = tierFor({ founding: r.founding === "founding", equivalents });
    const next = nextTier(tier);
    const asked = Number(r.asked_30 ?? 0);
    /* The governor's count, fed to effectiveAllowance below so "Lowered" is
       what the send layer decides; the page shows `shown`, which only counts
       replies to the requests in `asked` and so can never pass 100% (27 Oct). */
    const answered = Number(r.answered_30 ?? 0);
    const shown = Math.min(asked, Number(r.answered_in_window ?? 0));
    const rate = asked >= RESPONSE_MIN_SAMPLE ? shown / asked : null;
    /* The send layer's own rule rather than a restatement of it (25 Sep): the
       rate alone called a contributor already at five "Lowered" when the
       governor has nothing left to take, and the page showed the limit they
       chose rather than the one applied. */
    const allowanceMode = r.allowance_mode === "as_relevant" ? "as_relevant" : "fixed";
    const stated = {
      allowance_mode: allowanceMode,
      monthly_contact_allowance:
        r.monthly_contact_allowance === null ? null : Number(r.monthly_contact_allowance),
    } as const;
    const applied = effectiveAllowance(stated, {
      sent_last_30_days: asked,
      /* effectiveAllowance never reads the weekly count; only decideOutreach does. */
      sent_last_7_days: 0,
      responded_last_30_days: answered,
      last_outreach_at: null,
      pings_this_month: 0,
      blast_today: false,
    });

    return {
      person_id: String(r.id),
      name: [r.first_name, r.last_name].filter(Boolean).join(" ") || null,
      phone: adminPhone(r.phone as string | null),
      tier,
      next_tier: next?.id ?? null,
      equivalents: Math.round(equivalents * 100) / 100,
      contributions_approved: contributions,
      asks_answered: Number(r.asks_answered ?? 0),
      freshness_confirmed: confirmed,
      answers_used: Number(r.answers_used ?? 0),
      asked_30: asked,
      answered_30: shown,
      response_rate: rate,
      monthly_contact_allowance:
        r.monthly_contact_allowance === null
          ? null
          : Number(r.monthly_contact_allowance),
      allowance_mode: allowanceMode,
      governed: applied.lowered,
      effective_allowance: applied.allowance,
      opted_out: r.opted_out === true,
      is_caregiver: r.is_caregiver === true,
      is_test: r.is_test === true,
    };
  }) satisfies StandingRow[];
}

/* ── 14.6 Thanks and impact ──────────────────────────────────────────────── */

/**
 * The 9.1/9.2 loop, as one row per answer.
 *
 * Read as a pair on purpose. The interesting case is invisible from either half
 * alone: a parent who said **yes** and whose contributors have *not* been
 * thanked. From the answers side that is an ordinary answered prompt; from the
 * thanks side it is simply an absence. Together it is a loop that stopped.
 *
 * `share_ids` is what makes this possible at all — before `drizzle/0026` an
 * answer knew what it said and never which records it said it from, so there was
 * no path from "we booked it" back to the person who earned the thanks.
 */
/**
 * Introductions (21 Oct), newest first, with the parents who could be asked.
 * Reads nothing until `drizzle/0059` is applied.
 *
 * Candidates are the record's approved, firsthand contributors other than the
 * requester — the same set the offer counted — with whether they texted STOP,
 * so nobody is contacted by SMS who said not to be.
 */
async function introductionRows(db: Db): Promise<AdminResourceRows["introductions"]> {
  const exists = await rows(db, sql`select to_regclass('public.introductions') is not null as ok`);
  if (exists[0]?.ok !== true) return { configured: false, rows: [] };
  const list = await rows(
    db,
    sql`
      select i.id, i.status, i.trigger, i.share_id, i.share_name, i.note, i.created_at,
             i.requested_at, i.decided_at, i.decided_by, i.contacted_at, i.closed_at, i.is_test,
             rq.id as rq_id, rq.first_name as rq_first, rq.last_name as rq_last,
             rq.phone as rq_phone, rq.neighborhood as rq_hood,
             a.question_text,
             op.id as op_id, op.first_name as op_first, op.last_name as op_last, op.phone as op_phone,
             coalesce((
               select json_agg(c order by c.recency_rank, c.vouched_at desc, c.person_id) from (
                 select p.id::text as person_id, p.first_name, p.last_name, p.phone,
                        exists (select 1 from sms_opt_outs o
                                 where o.phone = p.phone
                                   and (o.opted_in_at is null or o.opted_in_at < o.opted_out_at)) as opted_out,
                        (array_agg(sc.last_there order by case sc.last_there
                           when 'current' then 0 when 'recent' then 1 when 'unsure' then 2
                           when 'over_year' then 3 else 4 end))[1] as last_there,
                        -- 27 Oct: the order is the default pick (the page takes
                        -- the first), so it is decided here rather than left to
                        -- the planner: whoever goes there now, then went
                        -- recently, then the latest to vouch for it.
                        min(case sc.last_there
                              when 'current' then 0 when 'recent' then 1 when 'unsure' then 2
                              when 'over_year' then 3 else 4 end) as recency_rank,
                        max(sc.created_at) as vouched_at
                   from share_contributions sc
                   join people p on p.id = sc.person_id
                  where sc.share_id = i.share_id and sc.status = 'approved' and sc.firsthand and sc.follow_up_ok
                    -- A test request lists test parents, a real one real parents (audit).
                    and p.id <> i.requester_id and p.is_test = i.is_test
                    -- Texted STOP: not a candidate at all, not merely badged (audit, 22 Oct).
                    and not exists (select 1 from sms_opt_outs o2
                                     where o2.phone = p.phone
                                       and (o2.opted_in_at is null or o2.opted_in_at < o2.opted_out_at))
                  group by p.id
               ) c), '[]'::json) as candidates
        from introductions i
        join people rq on rq.id = i.requester_id
        left join answers a on a.id = i.answer_id
        left join people op on op.id = i.other_parent_id
       order by coalesce(i.requested_at, i.created_at) desc
       limit 500
    `,
  );
  return {
    configured: true,
    rows: list.map((r) => ({
      id: String(r.id),
      status: col(String(r.status)),
      trigger: r.trigger === "explicit" ? "explicit" : "proactive",
      requester: {
        id: String(r.rq_id),
        name: fullName(r.rq_first, r.rq_last),
        phone: adminPhone(r.rq_phone as string | null),
        neighborhood: (r.rq_hood as string | null) ?? null,
      },
      record: { id: r.share_id ? String(r.share_id) : null, name: (r.share_name as string | null) ?? null },
      question: (r.question_text as string | null) ?? null,
      other_parent: col(r.op_id)
        ? { id: String(r.op_id), name: fullName(r.op_first, r.op_last), phone: adminPhone(r.op_phone as string | null) }
        : null,
      candidates: ((r.candidates as Array<Record<string, unknown>>) ?? []).map((c) => ({
        person_id: String(c.person_id),
        name: fullName(c.first_name, c.last_name),
        phone: adminPhone((c.phone as string | null) ?? null),
        opted_out: c.opted_out === true,
        last_there: (c.last_there as string | null) ?? null,
      })),
      note: (r.note as string | null) ?? null,
      created_at: String(r.created_at),
      requested_at: r.requested_at ? String(r.requested_at) : null,
      decided_at: r.decided_at ? String(r.decided_at) : null,
      decided_by: (r.decided_by as string | null) ?? null,
      contacted_at: r.contacted_at ? String(r.contacted_at) : null,
      closed_at: r.closed_at ? String(r.closed_at) : null,
      is_test: r.is_test === true,
    })),
  };
}

/** Requests a person still has to move, for the nav badge. Zero until `drizzle/0059` exists. */
/* ── Pando MCP (20 Nov) ──────────────────────────────────────────────────── */

const mcpTables = async (db: Db) =>
  (await rows(db, sql`select to_regclass('public.mcp_proposals') is not null as ok`))[0]?.ok === true;

async function openProposals(db: Db): Promise<number> {
  if (!(await mcpTables(db))) return 0;
  const out = await rows(db, sql`select count(*) as n from mcp_proposals where status = 'proposed'`);
  return Number(out[0]?.n ?? 0);
}

/** Proposals for /admin/proposals: open ones, or every one with `status: "all"`. Reads nothing before 0070. */
async function proposalRows(db: Db, params: Record<string, unknown>): Promise<AdminResourceRows["proposals"]> {
  if (!(await mcpTables(db))) return { configured: false, rows: [] };
  if (params.status === "candidates") {
    const [has] = await rows(db, sql`select to_regclass('public.digest_candidates') is not null as ok`);
    if (has?.ok !== true) return { configured: true, rows: [], candidates: [] };
    const live = await rows(db, sql`
      select id, kind, title, when_text, place, age_min, age_max, price, popular, popular_why, about, url, added_by, created_at
        from digest_candidates
       where removed_at is null
         and coalesce(ends_on, starts_on, (now() at time zone ${marketConfig(DEFAULT_MARKET_ID).timeZone}::text)::date) >= (now() at time zone ${marketConfig(DEFAULT_MARKET_ID).timeZone}::text)::date
       order by coalesce(starts_on, ends_on) nulls last, created_at limit 200
    `);
    const [waiting] = await rows(db, sql`select count(*) as n from mcp_proposals where status = 'proposed'`);
    return {
      configured: true,
      rows: [],
      counts: { waiting: Number(waiting?.n ?? 0), candidates: live.length },
      candidates: live.map((r) => ({
        id: String(r.id),
        kind: String(r.kind),
        title: String(r.title),
        when_text: String(r.when_text),
        place: r.place ? String(r.place) : null,
        ages: r.age_min === null && r.age_max === null ? null : `${r.age_min ?? 0}–${r.age_max ?? 18}`,
        price: r.price ? String(r.price) : null,
        popular: r.popular === true,
        popular_why: r.popular_why ? String(r.popular_why) : null,
        about: r.about ? String(r.about) : null,
        url: String(r.url),
        added_by: String(r.added_by),
        created_at: new Date(String(r.created_at)).toISOString(),
      })),
    };
  }
  const status = params.status === "all" ? "all" : params.status === "decided" ? "decided" : "proposed";
  /* 0075 may not be applied yet: then nothing has a "before" and nothing reads it. */
  const [hasBefore] = await rows(db, sql`select exists (select 1 from information_schema.columns where table_name = 'mcp_proposals' and column_name = 'before') as ok`);
  const out = await rows(db, sql`
    select p.*, s.name as share_name, s.kind as share_kind,
           s.venue as cur_venue, s.neighborhoods as cur_areas, s.age_bands as cur_bands, s.subcategory as cur_subcategory,
           s.status as cur_status, s.answer_ready as cur_ready, s.freshness_state as cur_freshness
      from mcp_proposals p left join shares s on s.id = p.share_id
     ${status === "proposed" ? sql`where p.status = 'proposed'` : status === "decided" ? sql`where p.status <> 'proposed'` : sql``}
     order by p.created_at ${status === "proposed" ? sql`asc` : sql`desc`} limit 200
  `);
  /* The queue oldest first (review, 20 Nov: a queue is worked in the order it arrived); decided, newest first. */
  const [counts] = await rows(db, sql`
    select (select count(*) from mcp_proposals where status = 'proposed') as waiting,
           ${(await rows(db, sql`select to_regclass('public.digest_candidates') is not null as ok`))[0]?.ok === true
             ? sql`(select count(*) from digest_candidates where removed_at is null and coalesce(ends_on, starts_on, current_date) >= current_date)`
             : sql`0`} as candidates
  `);
  const facts = (r: Row, prefix: "cur_" | null, from?: Record<string, unknown> | null) => {
    if (prefix === null) {
      if (!from) return null;
      return {
        name: from.name ? String(from.name) : null, venue: from.venue ? String(from.venue) : null,
        areas: ((from.areas as string[] | null) ?? []).map(String), age_bands: ((from.age_bands as string[] | null) ?? []).map(String),
        subcategory: from.subcategory ? String(from.subcategory) : null, status: from.status ? String(from.status) : null,
        answer_ready: from.answer_ready === true, freshness: from.freshness ? String(from.freshness) : null,
      };
    }
    if (!r.share_id || r.share_name == null) return null;
    return {
      name: String(r.share_name), venue: r.cur_venue ? String(r.cur_venue) : null,
      areas: ((r.cur_areas as string[] | null) ?? []).map(String), age_bands: ((r.cur_bands as string[] | null) ?? []).map(String),
      subcategory: r.cur_subcategory ? String(r.cur_subcategory) : null, status: r.cur_status ? String(r.cur_status) : null,
      answer_ready: r.cur_ready === true, freshness: r.cur_freshness ? String(r.cur_freshness) : null,
    };
  };
  return {
    configured: true,
    counts: { waiting: Number(counts?.waiting ?? 0), candidates: Number(counts?.candidates ?? 0) },
    rows: out.map((r) => ({
      id: String(r.id),
      created_at: new Date(String(r.created_at)).toISOString(),
      proposed_by: String(r.actor),
      kind: String(r.kind) as "record_edit" | "new_record" | "fact_check" | "event",
      record: r.share_id ? { id: String(r.share_id), name: String(r.share_name ?? ""), kind: String(r.share_kind ?? "") } : null,
      change: (r.payload as Record<string, unknown>) ?? {},
      source_url: r.source_url ? String(r.source_url) : null,
      status: String(r.status),
      decided_by: r.decided_by ? String(r.decided_by) : null,
      decided_via: r.decided_via ? String(r.decided_via) : null,
      decided_at: r.decided_at ? new Date(String(r.decided_at)).toISOString() : null,
      ...(() => {
        const before = hasBefore?.ok === true ? facts(r, null, r.before as Record<string, unknown> | null) : null;
        const current = facts(r, "cur_");
        /* Changed since: a field the agent saw is different now — only while the proposal still waits. */
        const changed = String(r.status) === "proposed" && before !== null && current !== null &&
          JSON.stringify({ ...before, freshness: null }) !== JSON.stringify({ ...current, freshness: null });
        return { before, current, changed_since: changed, decision_note: hasBefore?.ok === true && r.decision_note ? String(r.decision_note) : null };
      })(),
    })),
  };
}

/**
 * The switch, live connections (one row per admin and client) and the calls: a period's totals against
 * the period before, a timeline on the market's clock, per tool and per admin, the slowest, the latest
 * (24 Nov — the developer: *"хотілось би бачити більш детальну аналітику колів"*). All from `mcp_calls`,
 * which keeps who, which tool, the outcome, the time and the rows. The arguments and the answer (0083) are
 * read one call at a time, by `mcpCallDetail`, so the list stays small.
 */
async function mcpAdmin(db: Db, params: Record<string, unknown> = {}): Promise<AdminResourceRows["mcp"]> {
  const envOff = (process.env.PANDO_MCP ?? "").trim().toLowerCase() === "off";
  const days: McpPeriod = params.days === 1 || params.days === "1" ? 1 : params.days === 30 || params.days === "30" ? 30 : 7;
  if (!(await mcpTables(db))) return mcpNothing(days, envOff);
  const [setting] = await rows(db, sql`select value, updated_by, updated_at from app_settings where key = 'mcp_enabled'`);
  /* One row per admin and app (review, 20 Nov): Claude registers anew on each reconnect, so an app is
     many client ids. The app is told by where its codes go — Claude's hosted callback, or a loopback
     address (Claude Code) — never by the name a client gave itself alone. */
  const connections = await rows(db, sql`
    select t.admin_user,
           case when exists (select 1 from unnest(c.redirect_uris) u where u like 'https://claude.%') then 'Claude' else 'Claude Code' end as app,
           c.client_name,
           array_agg(distinct t.client_id) as client_ids,
           count(distinct t.client_id) as sessions,
           min(t.created_at) as since, max(t.last_used_at) as last_used_at
      from mcp_tokens t left join mcp_clients c on c.client_id = t.client_id
     where t.revoked_at is null and t.refresh_expires_at > now()
     group by 1, 2, 3
     order by max(coalesce(t.last_used_at, t.created_at)) desc
  `);
  /* Why a call did not answer is kept since drizzle/0080; before it the column is not there. */
  const keepsReason = await mcpCallsHaveReason(db);
  const reasonCol = keepsReason ? sql`reason` : sql`null::text as reason`;
  const recent = await rows(db, sql`
    select id, at, actor, tool, outcome, ${reasonCol}, ms, rows from mcp_calls order by at desc limit 100
  `);
  const history = await rows(db, sql`
    select at, actor, (after->>'on')::boolean as on from audit_log
     where action = 'mcp.switch' order by at desc limit 5
  `).catch(() => [] as Row[]);

  /* The period's calls. `days` is one of three numbers; the bucket unit is one of two words, never input. */
  const inPeriod = sql`at > now() - make_interval(days => ${days}::int)`;
  const counts = sql`count(*) as calls, count(*) filter (where outcome = 'ok') as ok, count(*) filter (where outcome = 'refused') as refused,
    count(*) filter (where outcome = 'off') as off, count(*) filter (where outcome = 'error') as error`;
  const timing = sql`percentile_cont(0.5) within group (order by ms) as p50, percentile_cont(0.95) within group (order by ms) as p95`;
  const [total] = await rows(db, sql`select ${counts}, ${timing}, count(distinct actor) as people from mcp_calls where ${inPeriod}`);
  const [before] = await rows(db, sql`
    select count(*) as calls, count(*) filter (where outcome = 'error') as error from mcp_calls
     where at > now() - make_interval(days => ${days * 2}::int) and at <= now() - make_interval(days => ${days}::int)
  `);
  const tools = await rows(db, sql`
    select tool, ${counts}, ${timing}, avg(rows) as avg_rows, max(at) as last_at
      from mcp_calls where ${inPeriod} group by tool order by count(*) desc, tool
  `);
  const tz = marketConfig(DEFAULT_MARKET_ID).timeZone;
  const unit = sql.raw(days === 1 ? "'hour'" : "'day'");
  const step = sql.raw(days === 1 ? "interval '1 hour'" : "interval '1 day'");
  const buckets = days === 1 ? 24 : days;
  const timeline = await rows(db, sql`
    with b as (
      select generate_series(date_trunc(${unit}, now() at time zone ${tz}::text) - (${buckets - 1}::int * ${step}),
                             date_trunc(${unit}, now() at time zone ${tz}::text), ${step}) as local
    )
    select to_char(b.local, 'YYYY-MM-DD"T"HH24:MI') as at,
           count(c.id) as calls, count(c.id) filter (where c.outcome = 'ok') as ok, count(c.id) filter (where c.outcome = 'refused') as refused,
           count(c.id) filter (where c.outcome = 'off') as off, count(c.id) filter (where c.outcome = 'error') as error
      from b left join mcp_calls c
        on c.at > now() - make_interval(days => ${days}::int) and date_trunc(${unit}, c.at at time zone ${tz}::text) = b.local
     group by b.local order by b.local
  `);
  const people = await rows(db, sql`
    select actor, ${counts}, count(distinct tool) as tools, mode() within group (order by tool) as top_tool, max(at) as last_at
      from mcp_calls where ${inPeriod} group by actor order by count(*) desc, actor limit 20
  `);
  const slowest = await rows(db, sql`select at, actor, tool, outcome, ${reasonCol}, ms from mcp_calls where ${inPeriod} order by ms desc, at desc limit 8`);
  const reasons = await rows(db, sql`
    select outcome, ${keepsReason ? sql`reason` : sql`null::text`} as reason, count(*) as calls, max(at) as last_at
      from mcp_calls where ${inPeriod} and outcome <> 'ok' group by 1, 2 order by count(*) desc, 2
  `);

  const n = (v: unknown) => Number(v ?? 0);
  const ms = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v)));
  const countsOf = (r: Row) => ({ calls: n(r.calls), ok: n(r.ok), refused: n(r.refused), off: n(r.off), error: n(r.error) });
  const iso = (v: unknown) => new Date(String(v)).toISOString();
  return {
    configured: true,
    enabled: setting?.value === true && !envOff,
    env_off: envOff,
    switched_by: setting?.updated_by ? String(setting.updated_by) : null,
    switched_at: setting?.updated_at ? new Date(String(setting.updated_at)).toISOString() : null,
    connections: connections.map((c) => ({
      admin_user: String(c.admin_user),
      app: String(c.app),
      client_name: c.client_name ? String(c.client_name) : null,
      client_ids: ((c.client_ids as string[] | null) ?? []).map(String),
      sessions: Number(c.sessions ?? 0),
      since: new Date(String(c.since)).toISOString(),
      last_used_at: c.last_used_at ? new Date(String(c.last_used_at)).toISOString() : null,
    })),
    period_days: days,
    totals: { ...countsOf(total ?? {}), p50_ms: ms(total?.p50), p95_ms: ms(total?.p95), people: n(total?.people), prev_calls: n(before?.calls), prev_error: n(before?.error) },
    tools: tools.map((t) => ({ tool: String(t.tool), ...countsOf(t), p50_ms: ms(t.p50), p95_ms: ms(t.p95), avg_rows: t.avg_rows === null || t.avg_rows === undefined ? null : Math.round(Number(t.avg_rows) * 10) / 10, last_at: iso(t.last_at) })),
    timeline: timeline.map((b) => ({ at: String(b.at), ...countsOf(b) })),
    people: people.map((p) => ({ admin_user: String(p.actor), ...countsOf(p), tools: n(p.tools), top_tool: p.top_tool ? String(p.top_tool) : null, last_at: iso(p.last_at) })),
    keeps_reason: keepsReason,
    reasons: reasons.map((r) => ({ outcome: String(r.outcome), reason: r.reason ? String(r.reason) : null, calls: n(r.calls), last_at: iso(r.last_at) })),
    slowest: slowest.map((r) => ({ at: iso(r.at), admin_user: String(r.actor), tool: String(r.tool), outcome: String(r.outcome), reason: r.reason ? String(r.reason) : null, ms: n(r.ms) })),
    recent: recent.map((r) => ({ id: n(r.id), at: iso(r.at), admin_user: String(r.actor), tool: String(r.tool), outcome: String(r.outcome), reason: r.reason ? String(r.reason) : null, ms: n(r.ms), rows: r.rows === null || r.rows === undefined ? null : n(r.rows) })),
    history: history.map((h) => ({ at: iso(h.at), by: String(h.actor), on: h.on === true })),
  };
}

/** One call's arguments and the text Claude got back (0083, 10 Dec). Anything but a whole number reads as no call. */
async function mcpCallDetail(db: Db, id: unknown): Promise<AdminResourceRows["mcp_call"]> {
  const callId = Number(id);
  if (!Number.isSafeInteger(callId) || callId < 1) return null;
  const [r] = await rows(db, sql`select args, answer from mcp_calls where id = ${callId}`);
  if (!r) return null;
  return { args: (r.args as Record<string, unknown> | null) ?? null, answer: r.answer === null || r.answer === undefined ? null : String(r.answer) };
}

async function openIntroductions(db: Db): Promise<number> {
  const exists = await rows(db, sql`select to_regclass('public.introductions') is not null as ok`);
  if (exists[0]?.ok !== true) return 0;
  const out = await rows(
    db,
    sql`select count(*) as n from introductions where status in ('requested', 'approved', 'contacted') and not is_test`,
  );
  return Number(out[0]?.n ?? 0);
}

/**
 * Deep dives (21 Oct), newest first. Reads nothing until `drizzle/0058` is
 * applied — `configured: false` rather than an error, so the page says the
 * table is missing instead of failing.
 */
async function deepDiveRows(db: Db): Promise<AdminResourceRows["deep_dives"]> {
  const exists = await rows(db, sql`select to_regclass('public.deep_dives') is not null as ok`);
  if (exists[0]?.ok !== true) return { configured: false, rows: [] };
  const list = await rows(
    db,
    sql`
      select d.id, d.question, d.trigger, d.status, d.created_at, d.accepted_at, d.sent_at,
             d.parts, d.drafted, d.reasons_kept, d.parent_options, d.public_options,
             d.offer_version, d.is_test, p.first_name as asker
        from deep_dives d
        left join people p on p.id = d.person_id
       order by d.created_at desc
       limit 500
    `,
  );
  return {
    configured: true,
    rows: list.map((r) => ({
      id: String(r.id),
      question: r.question === null ? null : String(r.question),
      asker: r.asker === null ? null : String(r.asker),
      trigger: r.trigger === "explicit" ? "explicit" : "proactive",
      status: col(String(r.status)),
      created_at: String(r.created_at),
      accepted_at: r.accepted_at ? String(r.accepted_at) : null,
      sent_at: r.sent_at ? String(r.sent_at) : null,
      parts: r.parts === null ? null : Number(r.parts),
      drafted: r.drafted === null ? null : r.drafted === true,
      reasons_kept: r.reasons_kept === null ? null : Number(r.reasons_kept),
      parent_options: r.parent_options === null ? null : Number(r.parent_options),
      public_options: r.public_options === null ? null : Number(r.public_options),
      offer_version: r.offer_version === null ? null : String(r.offer_version),
      is_test: r.is_test === true,
    })),
  };
}

/** How many Saturdays the digest page shows, newest first. */
const DIGEST_WEEKS = 12;

/**
 * The weekly digest, week by week and group by group (12 Nov, `DigestsResult`).
 * Reads nothing until `drizzle/0064`; what each family was sent and their picks
 * only once `drizzle/0067` is applied (`picks_configured`). The texts are
 * rebuilt from each send's stored items — bodies are never stored.
 */
async function digestRows(db: Db, params: Record<string, unknown> = {}): Promise<AdminResourceRows["digests"]> {
  const ready = await rows(db, sql`
    select to_regclass('public.digest_editions') is not null as editions,
           to_regclass('public.digest_interests') is not null
             and exists (select 1 from information_schema.columns
                          where table_schema = 'public' and table_name = 'digest_sends' and column_name = 'item_ids') as picks,
           exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'digest_editions' and column_name = 'approval_required') as approval
  `);
  if (ready[0]?.editions !== true) return { configured: false, picks_configured: false, weeks: [], index: [] };
  const picks = ready[0]?.picks === true;
  /* drizzle/0069 (19 Nov): approval and items taken out; before it, every edition reads as needing none. */
  const approval = ready[0]?.approval === true;
  const awaitingSql = approval
    ? sql`count(*) filter (where e.approval_required and e.approved_at is null and e.status = 'ready')`
    : sql`0`;

  /* Every Saturday, one line each (12 Nov: the calendar finds any week, not only the latest twelve). */
  const indexRows = await rows(db, sql`
    select e.edition_date::text as edition_date, e.is_test,
           count(*) as groups,
           count(*) filter (where e.status = 'failed') as failed,
           ${awaitingSql} as awaiting,
           (select count(*) from digest_sends s join digest_editions e2 on e2.id = s.edition_id
             where e2.edition_date = e.edition_date and e2.is_test = e.is_test and s.item_count > 0) as families
      from digest_editions e
     group by e.edition_date, e.is_test
     order by e.edition_date desc, e.is_test
  `);
  const index = indexRows.map((r) => ({
    edition_date: String(r.edition_date),
    is_test: r.is_test === true,
    groups: Number(r.groups ?? 0),
    families: Number(r.families ?? 0),
    failed: Number(r.failed ?? 0),
    awaiting: Number(r.awaiting ?? 0),
  }));
  if (index.length === 0) return { configured: true, picks_configured: picks, weeks: [], index };
  /* The latest Saturdays in full, and one asked for by date however old — only a real YYYY-MM-DD reaches the query. */
  const asked = typeof params.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.week) ? params.week : null;
  const dates = [...new Set([...index.map((w) => w.edition_date).slice(0, DIGEST_WEEKS * 2), ...(asked ? [asked] : [])])]
    .sort()
    .reverse()
    .filter((d, i, all) => d === asked || all.indexOf(d) < DIGEST_WEEKS);
  const dateList = sql.join(dates.map((d) => sql`${d}::date`), sql`, `);

  const editions = await rows(db, sql`
    select id::text as id, edition_date::text as edition_date, is_test, cohort_key, cohort_label,
           status, attempts, created_at::text as created_at,
           ${approval ? sql`approval_required, approved_at::text as approved_at, approved_by` : sql`false as approval_required, null::text as approved_at, null::text as approved_by`}
      from digest_editions where edition_date in (${dateList})
     order by edition_date desc, is_test, (cohort_key = 'c-general'), cohort_label nulls last, created_at
  `);
  const editionIds = editions.map((e) => String(e.id));
  if (editionIds.length === 0) return { configured: true, picks_configured: picks, weeks: [], index };
  const idList = sql.join(editionIds.map((id) => sql`${id}::uuid`), sql`, `);

  /* 20 Nov (review round 2): which items came from an approved candidate, so the digest's approver can tell them from the agent's finds. */
  const [candidatesTable] = await rows(db, sql`select to_regclass('public.digest_candidates') is not null as ok`);
  const items = await rows(db, sql`
    select id::text as id, edition_id::text as edition_id, position, kind, title, when_text,
           starts_on::text as starts_on, ends_on::text as ends_on, place, age_min, age_max, summary, url
           ${detailColumns(await hasDigestDetails(db))},
           ${approval ? sql`removed_at is not null` : sql`false`} as removed,
           ${candidatesTable?.ok === true ? sql`exists (select 1 from digest_candidates c where c.url = digest_items.url and c.removed_at is null)` : sql`false`} as from_candidate
      from digest_items where edition_id in (${idList})
     order by edition_id, position
  `);
  const sends = await rows(db, picks
    ? sql`
      select s.edition_id::text as edition_id, s.item_count, s.item_ids::text[] as item_ids,
             s.sent_at::text as sent_at, p.id::text as person_id, p.first_name
        from digest_sends s join people p on p.id = s.person_id
       where s.edition_id in (${idList})
       order by s.sent_at`
    : sql`
      select s.edition_id::text as edition_id, s.item_count, null::text[] as item_ids,
             s.sent_at::text as sent_at, p.id::text as person_id, p.first_name
        from digest_sends s join people p on p.id = s.person_id
       where s.edition_id in (${idList})
       order by s.sent_at`);
  const interests = picks
    ? await rows(db, sql`
      select item_id::text as item_id,
             count(*) filter (where status = 'going' and reminded_at is null) as reminders,
             count(*) filter (where status = 'declined' and remind_at is not null) as taken_off,
             count(*) filter (where reminded_at is not null) as reminded,
             count(*) filter (where feedback = 'loved') as loved,
             count(*) filter (where feedback = 'ok') as ok,
             count(*) filter (where feedback = 'didnt_go') as didnt_go
        from digest_interests
       where item_id in (select id from digest_items where edition_id in (${idList}))
       group by item_id`)
    : [];

  /* Every item of the shown weeks by id: a family's text can carry other groups' items (`poolForFamily`). */
  const byId = new Map<string, Row>(items.map((i) => [String(i.id), i]));
  const groupLabel = new Map(editions.map((e) => [String(e.id), e.cohort_label ? String(e.cohort_label) : "Everyone"]));
  const asDigestItem = (i: Row): DigestItem => ({
    id: String(i.id),
    kind: col(String(i.kind)),
    title: String(i.title),
    when_text: String(i.when_text),
    starts_on: i.starts_on ? String(i.starts_on) : null,
    ends_on: i.ends_on ? String(i.ends_on) : null,
    place: i.place ? String(i.place) : null,
    age_min: i.age_min === null ? null : Number(i.age_min),
    age_max: i.age_max === null ? null : Number(i.age_max),
    summary: String(i.summary),
    url: String(i.url),
  });
  const sentTo = new Map<string, number>();
  /* "item id|edition id" → families of that edition whose text carried it. */
  const sentHere = new Map<string, number>();
  for (const s of sends) {
    for (const id of (s.item_ids as string[] | null) ?? []) {
      sentTo.set(id, (sentTo.get(id) ?? 0) + 1);
      const k = `${id}|${String(s.edition_id)}`;
      sentHere.set(k, (sentHere.get(k) ?? 0) + 1);
    }
  }
  const did = new Map(interests.map((r) => [String(r.item_id), r]));
  const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

  const out: AdminResourceRows["digests"]["weeks"] = [];
  for (const e of editions) {
    const date = String(e.edition_date);
    const isTest = e.is_test === true;
    let week = out.find((w) => w.edition_date === date && w.is_test === isTest);
    if (!week) {
      week = { edition_date: date, is_test: isTest, groups: [] };
      out.push(week);
    }
    const mine = sends.filter((s) => String(s.edition_id) === String(e.id));
    const variants = new Map<string, AdminResourceRows["digests"]["weeks"][number]["groups"][number]["variants"][number]>();
    for (const s of mine) {
      const ids = (s.item_ids as string[] | null) ?? [];
      if (n(s.item_count) === 0 || ids.length === 0) continue;
      const key = ids.join(",");
      const who = { id: String(s.person_id), name: s.first_name ? String(s.first_name) : null };
      const known = variants.get(key);
      if (known) {
        known.families++;
        known.people.push(who);
        continue;
      }
      const found = ids.map((id) => byId.get(id)).filter((i): i is Row => !!i).map(asDigestItem);
      /* An item gone since (its edition deleted) cannot be rebuilt honestly: no text rather than a shorter one. */
      const composed = found.length === ids.length ? composeDigest(found) : null;
      variants.set(key, {
        item_ids: ids,
        items: ids.map((id) => {
          const it = byId.get(id);
          const from = it ? String(it.edition_id) : null;
          return { id, title: it ? String(it.title) : "(deleted)", from_group: from && from !== String(e.id) ? (groupLabel.get(from) ?? null) : null };
        }),
        families: 1,
        people: [who],
        /* Rebuilt in today's shape (19 Nov: the list, then the reminder question), also for a week sent before it. */
        text: composed?.body ?? "",
        card: composed?.ask.card ?? "",
        ask_sms: composed?.ask.sms ?? "",
        first_sent_at: String(s.sent_at),
      });
    }
    week.groups.push({
      id: String(e.id),
      label: e.cohort_label ? String(e.cohort_label) : null,
      general: e.cohort_key === "c-general",
      status: col(String(e.status)),
      approval: e.approval_required !== true ? "not_required" : e.approved_at ? "approved" : "awaiting",
      approved_at: e.approved_at ? String(e.approved_at) : null,
      approved_by: e.approved_by ? String(e.approved_by) : null,
      attempts: n(e.attempts),
      created_at: String(e.created_at),
      sent_at: mine.find((s) => n(s.item_count) > 0)?.sent_at ? String(mine.find((s) => n(s.item_count) > 0)!.sent_at) : null,
      families_sent: mine.filter((s) => n(s.item_count) > 0).length,
      families_nothing: mine.filter((s) => n(s.item_count) === 0).length,
      variants: [...variants.values()].sort((a, b) => b.families - a.families),
      items: items
        .filter((i) => String(i.edition_id) === String(e.id))
        .map((i) => {
          const d = did.get(String(i.id));
          return {
            id: String(i.id),
            position: n(i.position) + 1,
            kind: col(String(i.kind)),
            title: String(i.title),
            when_text: String(i.when_text),
            place: i.place ? String(i.place) : null,
            age_min: i.age_min === null ? null : Number(i.age_min),
            age_max: i.age_max === null ? null : Number(i.age_max),
            summary: String(i.summary),
            url: String(i.url),
            removed: i.removed === true,
            from_candidate: i.from_candidate === true,
            price: i.price ? String(i.price) : null,
            about: i.about ? String(i.about) : null,
            popular: i.popular === true,
            popular_why: i.popular_why ? String(i.popular_why) : null,
            sent_to: sentTo.get(String(i.id)) ?? 0,
            sent_here: sentHere.get(`${String(i.id)}|${String(e.id)}`) ?? 0,
            reminders: n(d?.reminders),
            taken_off: n(d?.taken_off),
            reminded: n(d?.reminded),
            loved: n(d?.loved),
            ok: n(d?.ok),
            didnt_go: n(d?.didnt_go),
          };
        }),
    });
  }
  return { configured: true, picks_configured: picks, weeks: out, index };
}

async function impactRows(db: Db): Promise<AdminResourceRows["impact"]> {
  const list = await rows(
    db,
    sql`
      select
        a.id, a.question_text, a.sent_at, a.helped_asked_at, a.helped, a.is_test,
        ask.first_name                                                as asker,
        coalesce(
          (select json_agg(json_build_object('share_id', s.id::text, 'name', s.name))
             from shares s where s.id = any(a.share_ids)),
          '[]'::json
        )                                                             as records,
        coalesce(
          (select json_agg(distinct jsonb_build_object(
                    'person_id', cp.id::text,
                    'name', cp.first_name,
                    'last_thanked_at', (
                      -- A thank-you sent after this answer went out, not any
                      -- thank-you ever: one from last month for something else
                      -- hid exactly the "helped but never thanked" case this
                      -- page exists to show (25 Sep).
                      select max(m.sent_at) from message_log m
                       where m.person_id = cp.id and m.template = 'thanks'
                         and m.sent_at >= coalesce(a.helped_asked_at, a.sent_at)
                    )))
             from share_contributions sc
             join people cp on cp.id = sc.person_id
            where sc.share_id = any(a.share_ids)
              and sc.status = 'approved'),
          '[]'::json
        )                                                             as contributors
      from answers a
      left join people ask on ask.id = a.person_id
      where a.status = 'sent'
      order by a.sent_at desc nulls last
      limit 200`,
  );

  const mapped = list.map((r: Row) => ({
    answer_id: String(r.id),
    question: String(r.question_text ?? ""),
    asker: r.asker ? String(r.asker) : null,
    sent_at: r.sent_at ? String(r.sent_at) : null,
    helped_asked_at: r.helped_asked_at ? String(r.helped_asked_at) : null,
    helped: r.helped === null || r.helped === undefined ? null : r.helped === true,
    records: (r.records as Array<{ share_id: string; name: string }> | null) ?? [],
    contributors:
      (r.contributors as Array<{
        person_id: string;
        name: string | null;
        last_thanked_at: string | null;
      }> | null) ?? [],
    is_test: r.is_test === true,
  }));

  return {
    rows: mapped,
    totals: {
      answered_yes: mapped.filter((r) => r.helped === true).length,
      answered_no: mapped.filter((r) => r.helped === false).length,
      awaiting: mapped.filter((r) => r.helped_asked_at !== null && r.helped === null)
        .length,
      /* Sent and never asked. Not necessarily a fault — 9.1's window may not
         have opened, or may have closed — but it is the one state nobody can
         see from either half of the loop. */
      unasked: mapped.filter((r) => r.helped_asked_at === null).length,
    },
  } satisfies ImpactResult;
}

/**
 * 14.3 — every Network Ask, with its money, its pool and its replies.
 *
 * One statement, and the reason is the 10 Aug measurement recorded in
 * CLAUDE.md: against the pooler a round trip is ~200ms and the query itself
 * costs single digits, so four scalar sub-selects in one statement beat four
 * `Promise.all` reads by an order of magnitude — the parallel version opens four
 * sockets and pays the TLS handshake on three of them.
 *
 * `approved_responses` is here rather than derived on the page because it is
 * what 7.7's guarantee turns on: an Ask with replies but none approved is still
 * owed something, and a page counting `responded` would say the opposite.
 */
async function blastRows(db: Db): Promise<BlastRow[]> {
  const rows = (await db.execute(sql`
    select b.id::text                                        as id,
           b.question_text                                   as question_text,
           b.category                                        as category,
           b.neighborhood                                    as neighborhood,
           b.tier                                            as tier,
           b.status                                          as status,
           b.human_review                                    as human_review,
           b.pool_target                                     as pool_target,
           b.expires_at                                      as expires_at,
           b.fulfilled_at                                    as fulfilled_at,
           b.answers_sent_at                                 as answers_sent_at,
           b.created_at                                      as created_at,
           b.is_test                                         as is_test,
           p.id::text                                        as asker_id,
           p.first_name                                      as asker_first,
           p.last_name                                       as asker_last,
           p.phone                                           as asker_phone,
           (select count(*)::int from blast_recipients r
             where r.blast_id = b.id and r.sent_at is not null)      as recipients,
           (select count(*)::int from blast_recipients r
             where r.blast_id = b.id and r.responded_at is not null) as responded,
           (select count(*)::int from blast_recipients r
             where r.blast_id = b.id and r.passed_at is not null)    as passed,
           (select count(*)::int from blast_recipients r
             where r.blast_id = b.id
               and r.review_status = 'approved')                     as approved_responses
      from blasts b
      left join people p on p.id = b.asker_id
     order by b.created_at desc
     limit 200
  `)) as unknown as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    question_text: String(r.question_text ?? ""),
    category: (r.category as string | null) ?? null,
    neighborhood: (r.neighborhood as string | null) ?? null,
    tier: String(r.tier),
    status: String(r.status),
    human_review: r.human_review === true,
    pool_target: Number(r.pool_target ?? 0),
    expires_at: (r.expires_at as string | null) ?? null,
    fulfilled_at: (r.fulfilled_at as string | null) ?? null,
    answers_sent_at: (r.answers_sent_at as string | null) ?? null,
    created_at: String(r.created_at),
    asker: r.asker_id
      ? {
          id: String(r.asker_id),
          name: fullName(r.asker_first, r.asker_last),
          phone: adminPhone(r.asker_phone as string | null),
        }
      : null,
    recipients: Number(r.recipients ?? 0),
    responded: Number(r.responded ?? 0),
    passed: Number(r.passed ?? 0),
    approved_responses: Number(r.approved_responses ?? 0),
    is_test: r.is_test === true,
  }));
}

/**
 * 14.3's pool preview — who would be asked, and who would be refused.
 *
 * It calls **the same `selectPool` a live send calls**, which is the only thing
 * that makes it a preview rather than a second opinion: matcher first, then the
 * opt-out list in the WHERE clause, then the M8 protection rules per person. A
 * preview that scored differently from the send would be worse than none.
 *
 * Nothing is sent, and there is deliberately no action here that does — the
 * send is `blast.send`, which re-runs all of it anyway.
 */
async function blastPool(
  db: Db,
  params: Record<string, unknown>,
): Promise<BlastPoolResult | null> {
  const blastId = typeof params.id === "string" ? params.id : null;
  if (!blastId) return null;

  const rows = (await db.execute(sql`
    select b.id::text as id, b.tier, b.asker_id::text as asker_id,
           b.market_id, b.pool_target, b.neighborhood, b.released_at
      from blasts b where b.id = ${blastId}::uuid
  `)) as unknown as Array<Record<string, unknown>>;
  const blast = rows[0];
  if (!blast) return null;

  /**
   * ⚠ An Ask that has gone out shows **who was asked**, not a fresh pool
   * (26 Oct). `selectPool` counts the Ask's own texts against the people it
   * sent them to, so re-running it after the send read "0 of 5 wanted", "short
   * pool", "nobody is eligible" and listed the five it asked as "Asked in the
   * last 48 hours". `blast_recipients` is the truth once there is one.
   */
  const recipients = (await db.execute(sql`
    select r.person_id::text as person_id, r.match_score, r.sent_at,
           r.responded_at, r.passed_at, r.review_status,
           p.first_name, p.last_name, p.phone
      from blast_recipients r
      left join people p on p.id = r.person_id
     where r.blast_id = ${blastId}::uuid
     order by r.match_score desc nulls last, r.sent_at asc nulls last
  `)) as unknown as Array<Record<string, unknown>>;
  if (recipients.some((r) => r.sent_at !== null && r.sent_at !== undefined)) {
    return {
      blast_id: String(blast.id),
      wanted: Number(blast.pool_target ?? 0),
      chosen: [],
      held: [],
      cold: false,
      human_review: { required: false, reason: null },
      asked: recipients.map((r) => ({
        person_id: String(r.person_id),
        name: fullName(r.first_name, r.last_name),
        phone: adminPhone((r.phone as string | null) ?? null),
        score: r.match_score === null || r.match_score === undefined ? null : Number(r.match_score),
        sent_at: r.sent_at ? String(r.sent_at) : null,
        state: r.responded_at
          ? "replied"
          : r.passed_at
            ? "passed"
            : r.sent_at
              ? "waiting"
              : "not_sent",
        review_status: String(r.review_status ?? "pending_review"),
      })),
    };
  }
  if (!blast.asker_id) return null;

  const { selectPool } = await import("@/lib/server/repo/blast");
  const { nearbyAreas } = await import("@/lib/server/repo/areas");
  const market = String(blast.market_id ?? DEFAULT_MARKET_ID);
  /* The same near set the send uses, or the preview shows a pool the send
     would not pick. */
  const pool = await selectPool({
    askerId: String(blast.asker_id),
    tier: String(blast.tier) as never,
    marketId: market,
    near: blast.neighborhood ? await nearbyAreas(market, String(blast.neighborhood)) : null,
  });

  /* Names for the ids the pool came back with. One statement, and only for the
     people actually in it — the matcher already bounded that to a few. */
  const ids = [
    ...pool.chosen.map((m) => m.person_id),
    ...pool.held.map((m) => m.person_id),
  ];
  const names = new Map<string, { name: string | null; phone: string | null }>();
  if (ids.length > 0) {
    const people = (await db.execute(sql`
      select id::text as id, first_name, last_name, phone
        from people
       where id = any(${sql.raw(`ARRAY['${ids.join("','")}']::uuid[]`)})
    `)) as unknown as Array<Record<string, unknown>>;
    for (const row of people) {
      names.set(String(row.id), {
        name: fullName(row.first_name, row.last_name),
        phone: (row.phone as string | null) ?? null,
      });
    }
  }

  return {
    blast_id: String(blast.id),
    wanted: Number(blast.pool_target ?? 0),
    chosen: pool.chosen.map((m) => ({
      person_id: m.person_id,
      name: names.get(m.person_id)?.name ?? null,
      phone: adminPhone(names.get(m.person_id)?.phone ?? null),
      score: m.score,
      reasons: m.reasons,
    })),
    held: pool.held.map((m) => ({
      person_id: m.person_id,
      name: names.get(m.person_id)?.name ?? null,
      phone: adminPhone(names.get(m.person_id)?.phone ?? null),
      score: m.score,
      reason: m.reason,
    })),
    cold: pool.cold,
    /* A released Ask has had its person already (0051): the send honours
       `released_at`, so the preview must too, or it goes on saying a person
       has to read a match somebody already read (25 Sep). */
    human_review: {
      required: pool.human_review.required && !blast.released_at,
      reason: blast.released_at ? null : (pool.human_review.reason ?? null),
    },
    asked: null,
  };
}

/**
 * Where people joined from, and where they asked from — one table, by city.
 *
 * ## Why this is SQL rather than a `useMemo`
 *
 * The roll-up. `people.neighborhood` and `demand_signals.neighborhood` both hold
 * the mixed vocabulary — seventeen towns and fourteen Pasadena districts — and
 * only `market_options.area_slug` knows which city a district belongs to. A
 * browser holding a list of rows has no way to ask.
 *
 * ⚠ **The join is per market, never a constant.** One market in the pilot makes
 * `where market_id = 'pasadena'` tempting and wrong the day there are two:
 * `option_value` is unique per (market, category), so a bare join on the value
 * would let one market's districts roll another market's parents up.
 *
 * ⚠ **`demand_signals` has no market of its own**, so it borrows the asker's.
 * That is sound rather than a workaround: its `neighborhood` is written from the
 * profile and never from the request (11 Aug), so a row carrying one always has
 * a person, and a row without one is the anonymous path — counted apart below.
 *
 * ⚠ **The two halves are counted separately and joined on the city**, rather
 * than one query over people with demand attached. A city can have sign-ups and
 * no questions (nobody asked yet) or questions and no sign-ups (they asked and
 * left) — and the second is the more interesting half for an expansion
 * decision, so an inner join would hide exactly the row worth reading.
 */
async function demandPlaces(db: Db): Promise<PlaceDemand> {
  const rows = (await db.execute(sql`
    with roll as (
      select p.id,
             coalesce(mo.area_slug, p.neighborhood) as city,
             /* The value they are actually stored under, kept beside the city
                it rolls up to — area_agg below needs both, and without this
                the roll-up is one-way and the districts stay invisible. */
             p.neighborhood as area,
             p.profile_captured_at,
             p.selected_zip
        from people p
        left join market_options mo
          on mo.market_id = p.market_id
         and mo.category = 'neighborhoods'
         and mo.option_value = p.neighborhood
       where coalesce(p.is_test, false) = false
         and p.neighborhood is not null
    ),
    signs as (
      select city,
             count(*)::int as signups,
             count(*) filter (where selected_zip is null)::int as signups_no_zip
        from roll
       where profile_captured_at is not null
       group by city
    ),
    zips as (
      select city, selected_zip as zip, count(*)::int as n
        from roll
       where profile_captured_at is not null and selected_zip is not null
       group by city, selected_zip
    ),
    zip_agg as (
      select city,
             jsonb_agg(jsonb_build_object('zip', zip, 'signups', n)
                       order by n desc, zip) as zips
        from zips group by city
    ),
    /**
     * One row per question, carrying both the value the parent is stored under
     * and the city it rolls up to — because 21 Sep needs the same question
     * counted twice: once for the city's total, and once for the district
     * inside it.
     *
     * ⚠ It used to aggregate straight to the city, which is why the districts
     * behind a roll-up were invisible on screen: the page said *"a Pasadena
     * district counts towards Pasadena"* and could not say **which**.
     */
    ask_roll as (
      select coalesce(mo.area_slug, d.neighborhood) as city,
             d.neighborhood as area,
             d.category
        from demand_signals d
        /**
         * ⚠⚠ **A left join, because a question can outlive the parent who
         * asked it.** demand_signals.person_id is on delete set null, so a
         * parent who removes their profile leaves the question behind with its
         * neighborhood intact — and an inner join here dropped exactly that
         * row. Measured before this shipped: 14 questions in the table, 13 in
         * the total. One silently missing, from the one population an
         * expansion number most wants to keep — somebody who arrived, asked,
         * and left.
         */
        left join people p on p.id = d.person_id
        /**
         * The roll-up, resolved through the asker's market where there is one.
         *
         * ⚠ With the person gone the market is gone too, so rather than
         * guessing one, the lateral rolls the value up **only when it means the
         * same city in every market that has it** — having count(distinct …)
         * = 1. An ambiguous value falls back to its own name, which reads as a
         * city of its own and is honest, where picking a market would file a
         * parent under a town they never chose.
         */
        left join lateral (
          select max(m.area_slug) as area_slug
            from market_options m
           where m.category = 'neighborhoods'
             and m.option_value = d.neighborhood
             and (p.market_id is null or m.market_id = p.market_id)
          having count(distinct m.area_slug) = 1
        ) mo on true
       where coalesce(d.is_test, false) = false
         and d.neighborhood is not null
    ),
    asks as (
      select city, count(*)::int as questions from ask_roll group by 1
    ),
    /**
     * What each city was asked about, **with the number of times**.
     *
     * A bare list of category names was the driest thing on the card: five
     * topics separated by interpuncts, in one weight, saying nothing about
     * which of them is the reason to open that town next. The count is the
     * whole point of an expansion table.
     */
    cat_agg as (
      select city,
             jsonb_agg(jsonb_build_object('category', category, 'questions', n)
                       order by n desc, category) as categories
        from (
          select city, category, count(*)::int as n
            from ask_roll where category is not null group by 1, 2
        ) c
       group by city
    ),
    /**
     * The roll-up's own members: every stored value that became this city.
     *
     * ⚠ A full outer join for the same reason the city table has one — a
     * district can have sign-ups and no questions, or questions and no
     * sign-ups, and the second is the more interesting half when deciding
     * where to open next.
     */
    area_agg as (
      select city,
             jsonb_agg(jsonb_build_object('area', area, 'signups', s, 'questions', q)
                       order by s desc, q desc, area) as areas
        from (
          select coalesce(sa.city, aa.city) as city,
                 coalesce(sa.area, aa.area) as area,
                 coalesce(sa.n, 0)::int as s,
                 coalesce(aa.n, 0)::int as q
            from (
              select city, area, count(*)::int as n
                from roll where profile_captured_at is not null group by 1, 2
            ) sa
            full outer join (
              select city, area, count(*)::int as n from ask_roll group by 1, 2
            ) aa on aa.city = sa.city and aa.area = sa.area
        ) m
       group by city
    )
    select coalesce(s.city, a.city) as city,
           coalesce(s.signups, 0) as signups,
           coalesce(s.signups_no_zip, 0) as signups_no_zip,
           coalesce(z.zips, '[]'::jsonb) as zips,
           coalesce(a.questions, 0) as questions,
           coalesce(c.categories, '[]'::jsonb) as categories,
           coalesce(ar.areas, '[]'::jsonb) as areas
      from signs s
      full outer join asks a on a.city = s.city
      left join zip_agg z on z.city = coalesce(s.city, a.city)
      left join cat_agg c on c.city = coalesce(s.city, a.city)
      left join area_agg ar on ar.city = coalesce(s.city, a.city)
     order by coalesce(s.signups, 0) desc,
              coalesce(a.questions, 0) desc,
              1
  `)) as unknown as Array<Record<string, unknown>>;

  const orphans = (await db.execute(sql`
    select count(*)::int as n from demand_signals
     where coalesce(is_test, false) = false and neighborhood is null
  `)) as unknown as Array<Record<string, unknown>>;

  return {
    rows: rows.map((r) => ({
      city: String(r.city),
      signups: Number(r.signups),
      signups_no_zip: Number(r.signups_no_zip),
      zips: (r.zips as { zip: string; signups: number }[]) ?? [],
      questions: Number(r.questions),
      categories:
        (r.categories as { category: string; questions: number }[]) ?? [],
      areas:
        (r.areas as { area: string; signups: number; questions: number }[]) ??
        [],
    })),
    questions_no_place: Number(orphans[0]?.n ?? 0),
  };
}
