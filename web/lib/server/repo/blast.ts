import { DEFAULT_MARKET_ID } from "@/lib/markets";
import { sql } from "drizzle-orm";
import {
  expiryFor,
  needsHumanReview,
  tierSpec,
  type BlastTier,
} from "@/lib/blast-tiers";
import { SMS_BUDGET } from "@/lib/answer";
import { composeBlastAnswer } from "@/lib/blast-answer";
import { ALLOWANCE_WINDOW_DAYS, OPEN_WEEKLY_WINDOW_DAYS, RESPONSE_WINDOW_DAYS, decideOutreach, type OutreachHistory } from "@/lib/outreach-policy";
import { marketZoneOf, MESSAGING_CONSENTED } from "@/lib/server/repo/outreach";
import { SMS_TEMPLATE_VERSION, askReason, blastRequestCard, blastRequestSms } from "@/lib/sms-templates";
import { withDb, type Db } from "@/lib/server/db";
import { sendSms } from "@/lib/server/sms";
import { matchesFor } from "@/lib/server/repo/matching";
import { familyInterestsFor } from "@/lib/server/repo/conversation-memory";
import { topicsIn } from "@/lib/conversation-memory";
import { classifyIntent } from "@/lib/server/intent";
import { nearbyAreas } from "@/lib/server/repo/areas";

/**
 * M7.3 — pool selection.
 *
 * The estimate's own order, and it is the right one: **run the matcher, then
 * apply the contributor-protection filters, then choose.** Not the other way
 * round — filtering first would mean scoring people Pando is not allowed to
 * contact, and the ranking would be built out of candidates who then vanish.
 *
 * Three layers, each already built and each doing its own job:
 *
 *  1. `matchesFor` (M6) ranks who has relevant experience.
 *  2. `sms_opt_outs` excludes anyone who asked Pando to stop — **at the query
 *     level**, which is 12.3's own requirement and the same enforcement pattern
 *     as caregiver consent.
 *  3. `decideOutreach` (M8) applies the 48-hour gap, the monthly ceiling and the
 *     response-rate governor, per person.
 *
 * ## Nothing here sends
 *
 * `selectPool` returns who *would* be asked, with the reasons. Sending is 7.8 and
 * goes through `sendSms` like everything else — which re-runs the opt-out check
 * and the protection rules anyway, so this layer being wrong cannot become a text
 * somebody should not have received. Belt and braces, deliberately.
 */

export interface PoolMember {
  person_id: string;
  score: number;
  reasons: Array<{ kind: string; value: string; points: number }>;
}

export interface PoolResult {
  /** Who to ask, best first, already trimmed to the tier's target. */
  chosen: PoolMember[];
  /** Ranked but not asked, with the rule that stopped each one. */
  held: Array<{ person_id: string; score: number; reason: string }>;
  /** What the tier wanted. */
  target: number;
  /** 6.6 — fewer than the tier promised. */
  cold: boolean;
  human_review: { required: boolean; reason?: string };
  configured: boolean;
}

const EMPTY: PoolResult = {
  chosen: [],
  held: [],
  target: 0,
  cold: true,
  human_review: { required: true, reason: "short_pool" },
  configured: false,
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function selectPool(input: {
  askerId: string;
  tier: BlastTier;
  marketId?: string;
  /** Hard requirements the question demanded (6.5). Rare, and never inferred. */
  mustHave?: Array<{ affinity_type: string; affinity_value: string }>;
  /**
   * The Ask's place and what counts as near it (24 Sep, `nearbyAreas`) —
   * the same answer the parents' half of an answer and the offer read. When
   * set, only parents who live near are asked: ranked ones first in the
   * matcher's order, then anybody else near at no score, because the matcher
   * ranks by the *asker's* connections and a question about another town has
   * to reach that town's parents whatever the asker has in common with them.
   */
  near?: readonly string[] | null;
  /** The Ask's topics (`topicsIn`): who asked about one of them goes first (25 Nov). */
  topics?: readonly string[];
  /** The Ask is for the adult asking (25 Nov, `for_whom`): the asker's children do not rank the pool. */
  forSelf?: boolean;
}): Promise<PoolResult> {
  const target = tierSpec(input.tier).pool_target;

  /**
   * Ask the matcher for more than the tier needs.
   *
   * The protection filters remove people — sometimes most of them, early in a
   * pilot — so a pool sized to the target would arrive short every time somebody
   * had been asked four days ago. Four times the target, capped, is enough
   * headroom without loading the whole graph.
   */
  const ranked = await matchesFor({
    askerId: input.askerId,
    marketId: input.marketId,
    wanted: Math.min(40, target * 4),
    requirements: input.mustHave ? { mustHave: input.mustHave } : undefined,
  });
  if (!ranked.asker) return EMPTY;

  let candidates: PoolMember[] = ranked.ranked;
  if (input.near) {
    const nearLiteral = `{${input.near.map((a) => `"${a}"`).join(",")}}`;
    const local = await withDb(async (db: Db) =>
      (await db.execute(sql`
        select id::text as id from people
         where market_id = ${input.marketId ?? DEFAULT_MARKET_ID}
           and not is_test
           -- A seat in the pool is for somebody Pando can text (25 Sep): a
           -- phoneless row took one of five and the send then skipped it.
           and phone is not null
           and id <> ${input.askerId}::uuid
           and neighborhood = any(${nearLiteral}::text[])
         limit 200
      `)) as unknown as Array<Record<string, unknown>>,
    );
    const nearIds = new Set(local.persisted ? (local.data ?? []).map((r) => String(r.id)) : []);
    /* For the adult asking (25 Nov): the matcher ranks by the asker's children, which says nothing about who
       knows dressage — so everyone near, in the order the interests below give. */
    const rankedNear = input.forSelf ? [] : ranked.ranked.filter((r) => nearIds.has(r.person_id));
    const seen = new Set(rankedNear.map((r) => r.person_id));
    candidates = [
      ...rankedNear,
      ...[...nearIds].filter((id) => !seen.has(id)).map((id) => ({ person_id: id, score: 0, reasons: [] })),
    ];
  }

  /**
   * Who asked about the same thing goes first (25 Nov — the developer: choose
   * the people by neighbourhood and shared interests). A person's interests are
   * the topics of their own questions and memory (`familyInterestsFor`), never
   * their words; one who shares the Ask's topic is put ahead, the order is
   * otherwise kept, and nobody is added or dropped by it.
   */
  if (input.topics && input.topics.length > 0 && candidates.length > 0) {
    const interestsOf = await familyInterestsFor(candidates.slice(0, 200).map((c) => c.person_id));
    const shares = (id: string) => (interestsOf.get(id) ?? []).some((t) => input.topics!.includes(t));
    candidates = [...candidates.filter((c) => shares(c.person_id)), ...candidates.filter((c) => !shares(c.person_id))];
  }

  if (candidates.length === 0) {
    return {
      chosen: [],
      held: [],
      target,
      cold: true,
      human_review: needsHumanReview({
        tier: input.tier,
        matched: 0,
        requirement_count: input.mustHave?.length ?? 0,
      }),
      configured: true,
    };
  }

  const ids = candidates.map((r) => r.person_id);

  /**
   * One statement for the whole eligibility picture.
   *
   * Opt-out is a `not exists` in the WHERE — excluded at the query level rather
   * than filtered afterwards — while the per-person counters come back as columns
   * for `decideOutreach` to judge. That split is deliberate: suppression is a
   * hard exclusion and belongs in SQL; the protection rules are a policy and
   * belong in the pure module that is exhaustively tested.
   *
   * ## Every outbound branch carries `m.retry_of is null`, and it must
   *
   * 13.4's whole point is that a retry is **one message the parent received
   * once**, so it may not spend a second slot of the allowance they agreed to,
   * and may not restart their 48-hour gap. `repo/outreach.ts` — the counters
   * the *send* layer reads — has said so since `drizzle/0029`; this copy of
   * the same arithmetic was written earlier and did not, so the two disagreed.
   * Measured on one real send plus one retry of it: this query counted **2**
   * where the send layer counted **1**.
   *
   * It failed in the safe direction — the pool held somebody the send layer
   * would have allowed, so nobody was over-messaged — but it is exactly the
   * cost `drizzle/0029` exists to prevent, arriving one module along: a carrier
   * hiccup quietly costing a contributor a slot, and making them read as less
   * responsive than they are.
   *
   * ⚠ **Two copies of one counter is the real fault here**, and it is not fixed
   * — only made to agree. They cannot be merged today, because this one reads a
   * *set* of people in one statement while `outreachAllowed` reads one, and
   * against the pooler that difference is the whole reason this is a single
   * query (10 Aug). So the rule is: **a change to either counter is a change to
   * both.** `test:outreach` reads both files and fails on any outbound counter
   * in either that does not carry the clause — a source check, because the
   * modules import `server-only` and no plain-node suite can load them.
   *
   * The inbound branch deliberately has no such clause: a retry is outbound by
   * construction (`message_log_retry_is_outbound`), so there is nothing there
   * to exclude, and `repo/outreach.ts` leaves it alone for the same reason.
   */
  const result = await withDb(async (db: Db) => {
    /* An array literal, not a bound JS array: drizzle expands one into a record
       and `any` then fails — the trap documented in `repo/caregiver.ts`. */
    const literal = `{${ids.map((id) => `"${id}"`).join(",")}}`;
    const rows = (await db.execute(sql`
      select
        p.id,
        p.monthly_contact_allowance,
        p.allowance_mode,
        -- Same arithmetic as repo/outreach.ts, clause for clause: requests only
        -- (a thank-you asks nothing), and answered = distinct requests replied to.
        coalesce(sum(case when m.direction = 'out' and m.category = 'outreach'
                           and m.retry_of is null
                           and m.template is distinct from 'thanks'
                           and m.sent_at > now() - make_interval(days => ${ALLOWANCE_WINDOW_DAYS})
                      then 1 else 0 end), 0)::int                      as sent_30,
        -- The open level's weekly ceiling (OPEN_WEEKLY_LIMIT), same clauses.
        coalesce(sum(case when m.direction = 'out' and m.category = 'outreach'
                           and m.retry_of is null
                           and m.template is distinct from 'thanks'
                           and m.sent_at > now() - make_interval(days => ${OPEN_WEEKLY_WINDOW_DAYS})
                      then 1 else 0 end), 0)::int                      as sent_7,
        count(distinct case when m.direction = 'in' and m.responded_to is not null
                             and m.sent_at > now() - make_interval(days => ${RESPONSE_WINDOW_DAYS})
                        then m.responded_to end)::int                  as answered_30,
        max(case when m.direction = 'out' and m.category = 'outreach'
                  and m.retry_of is null
                  and m.template is distinct from 'thanks'
                 then m.sent_at end)                                   as last_outreach,
        coalesce(sum(case when m.direction = 'out' and m.template = 'freshness_ping'
                           and m.retry_of is null
                           and date_trunc('month', m.sent_at at time zone z.tz)
                             = date_trunc('month', now() at time zone z.tz)
                      then 1 else 0 end), 0)::int                      as pings_month,
        coalesce(bool_or(m.direction = 'out' and m.category = 'outreach'
                     and m.retry_of is null
                     and m.template is distinct from 'freshness_ping'
                     and m.template is distinct from 'thanks'
                     and (m.sent_at at time zone z.tz)::date
                         = (now() at time zone z.tz)::date), false)   as blast_today
      from people p
      cross join lateral (select ${marketZoneOf(sql`p.market_id`)} as tz) z
      left join message_log m on m.person_id = p.id
      where p.id = any(${literal}::uuid[])
        and not p.is_test
        -- 12.3, at the query level. Somebody who asked Pando to stop is not a
        -- candidate who gets filtered out later; they are never selected.
        and not exists (
          select 1 from sms_opt_outs o
           where o.phone = p.phone
             and o.opted_out_at is not null
             and (o.opted_in_at is null or o.opted_in_at < o.opted_out_at))
        -- And only somebody who agreed to recurring messages (17 Dec: the /join box is optional now).
        and ${MESSAGING_CONSENTED(sql`p.id`)}
      group by p.id, p.monthly_contact_allowance, p.allowance_mode, z.tz
    `)) as unknown as Array<Record<string, unknown>>;
    return rows;
  });

  if (!result.persisted || !result.data) return EMPTY;

  const eligible = new Map<string, Record<string, unknown>>();
  for (const row of result.data) eligible.set(String(row.id), row);

  const chosen: PoolMember[] = [];
  const held: PoolResult["held"] = [];

  /* In ranked order, so the best match that clears the rules is asked first. */
  for (const candidate of candidates) {
    if (chosen.length >= target) break;
    const row = eligible.get(candidate.person_id);
    if (!row) {
      held.push({ person_id: candidate.person_id, score: candidate.score, reason: "opted_out_or_test" });
      continue;
    }
    const history: OutreachHistory = {
      sent_last_30_days: Number(row.sent_30 ?? 0),
      sent_last_7_days: Number(row.sent_7 ?? 0),
      responded_last_30_days: Number(row.answered_30 ?? 0),
      last_outreach_at: (row.last_outreach as string | null) ?? null,
      pings_this_month: Number(row.pings_month ?? 0),
      blast_today: row.blast_today === true,
    };
    const verdict = decideOutreach(
      "blast",
      {
        monthly_contact_allowance:
          row.monthly_contact_allowance === null ? null : Number(row.monthly_contact_allowance),
        allowance_mode: row.allowance_mode === "as_relevant" ? "as_relevant" : "fixed",
      },
      history,
    );
    if (verdict.ok) {
      chosen.push({
        person_id: candidate.person_id,
        score: candidate.score,
        reasons: candidate.reasons,
      });
    } else {
      held.push({ person_id: candidate.person_id, score: candidate.score, reason: verdict.reason });
    }
  }

  return {
    chosen,
    held,
    target,
    cold: chosen.length < target,
    human_review: needsHumanReview({
      tier: input.tier,
      matched: chosen.length,
      requirement_count: input.mustHave?.length ?? 0,
    }),
    configured: true,
  };
}

/**
 * M7.1 — create a blast. Every Network Ask is free (22 Oct): there is no credit
 * to redeem and nothing to pay.
 *
 * ## What it decides, and what it deliberately leaves alone
 *
 * It records the question and sets the expiry from the tier. It does not select
 * the pool and it does not send. A blast is created the moment a parent asks;
 * who to ask is a separate decision that may need a human first. Folding them
 * together would mean a question could not be recorded until Pando had worked
 * out whom to bother with it.
 *
 * The neighborhood is read from the asker's own profile, never from the caller —
 * the same rule as the demand signal (11 Aug), and for the same reason: §9 makes
 * that number the market-expansion signal, so a request body does not get a vote.
 */
export async function createBlast(input: {
  askerId: string;
  question: string;
  tier: BlastTier;
  category?: string | null;
  marketId?: string;
  isTest?: boolean;
  /**
   * The place the question is about, when the server worked it out from the
   * question itself (24 Sep, `placeForQuestion`) — never a request body.
   * Without it the Ask is about the asker's own neighborhood, as before.
   */
  neighborhood?: string | null;
}): Promise<
  | { ok: true; blast_id: string; expires_at: string | null }
  | { ok: false; reason: "unconfigured" | "unknown_asker" }
> {
  const result = await withDb(async (db: Db) =>
    db.transaction(async (tx) => createBlastIn(tx, input)),
  );

  if (!result.persisted) return { ok: false, reason: "unconfigured" };
  if (!result.data) return { ok: false, reason: "unknown_asker" };
  return { ok: true, ...result.data };
}

/** What 7.1 hands back once the Ask exists. */
export interface CreatedBlast {
  blast_id: string;
  expires_at: string | null;
}

/**
 * The body of 7.1, inside a caller's transaction.
 *
 * Extracted so the admin's "record an Ask" action can write the blast and its
 * own audit row in **one** transaction, which is the rule every admin write
 * follows (6 Aug). Copying the insert into `admin-write.ts` was the
 * alternative and is the drift this repo has paid for before: two writers of
 * one fact.
 *
 * Returns null when the asker does not exist, which the caller reports. It does
 * not throw — a bad id is an ordinary answer, not a fault.
 */
export async function createBlastIn(
  tx: Tx,
  input: {
    askerId: string;
    question: string;
    tier: BlastTier;
    category?: string | null;
    marketId?: string;
    isTest?: boolean;
    neighborhood?: string | null;
  },
): Promise<CreatedBlast | null> {
  const spec = tierSpec(input.tier);
  const marketId = input.marketId ?? DEFAULT_MARKET_ID;
  const expires = expiryFor(input.tier, new Date());

  const asker = (await tx.execute(
    sql`select id from people where id = ${input.askerId}::uuid`,
  )) as unknown as Array<Record<string, unknown>>;
  if (asker.length === 0) return null;

  /* `payment_status` is left to its column default, `not_required`: nothing is
     charged anywhere in the app (22 Oct). */
  const rows = (await tx.execute(sql`
    insert into blasts
      (market_id, asker_id, question_text, category, neighborhood, tier,
       status, pool_target, expires_at, human_review, is_test)
    values
      (${marketId}, ${input.askerId}::uuid, ${input.question},
       ${input.category ?? null},
       coalesce(${input.neighborhood ?? null},
                (select neighborhood from people where id = ${input.askerId}::uuid)),
       ${input.tier},
       'draft',
       ${spec.pool_target},
       ${expires.toISOString()},
       /* A test asker's Ask is a test Ask, whoever called (28 Oct audit: no
          caller passed it, so a test person's "yes" made a real Ask). */
       false, ${input.isTest === true}
              or coalesce((select is_test from people where id = ${input.askerId}::uuid), false))
    returning id, expires_at
  `)) as unknown as Array<Record<string, unknown>>;

  return {
    blast_id: String(rows[0]?.id ?? ""),
    expires_at: (rows[0]?.expires_at as string | null) ?? null,
  };
}

export interface SendBlastResult {
  ok: boolean;
  sent: number;
  /** Refused by the protection rules or the opt-out list. Not a failure. */
  skipped: number;
  reason?:
    | "not_found"
    /** Everybody in the pool was refused, or the provider is not configured. */
    | "nobody_reachable"
    /** The window Pando promised has already closed. */
    | "expired"
    | "not_ready"
    | "needs_human_review"
    | "already_sent"
    | "unconfigured";
}

/**
 * M7.8 — send the blast.
 *
 * The estimate's own framing is the interesting part: "including the
 * asynchronous reality of reaching people who aren't in a session". Nobody is
 * waiting on a screen. Each text goes out, the recipient row records that it
 * went, and whatever comes back arrives minutes or days later through the inbound
 * webhook — which already links a reply to the blast (7.5) and a PASS to the seat
 * it frees (§6).
 *
 * ## Four rules
 *
 * **A blast that needs a human does not send.** `human_review` is set at creation
 * for Last-Minute Care and by `needsHumanReview` for a short pool or stacked
 * requirements; sending past it would defeat the one check standing between a
 * scorer's mistake and five strangers' phones.
 *
 * **Only successful sends become recipients.** Somebody the protection rules
 * refused was never asked, so a row saying they were would misrepresent the pool
 * — and `attachResponse` keys on `sent_at`, so a phantom recipient could absorb
 * a reply meant for a real one.
 *
 * **A refusal is a skip, not a failure.** A contributor inside their 48-hour gap
 * is the system working. The count is returned so a short delivery is visible.
 *
 * **Nothing here re-implements a rule.** `sendSms` runs opt-out, quiet hours and
 * the whole of invariant 5 again, on top of `selectPool` having already applied
 * them — deliberate belt and braces, because this is the one code path that
 * reaches a stranger's phone unprompted.
 */
/**
 * ⚠ One send per Ask at a time (22 Oct audit). The checks below read
 * `already` without a lock, and the Twilio path records each send
 * fire-and-forget, so two presses (two tabs, a retried request) could both pass
 * and text the same parents twice. The app runs as one container
 * (`deploy/docker-compose.yml`), so an in-process guard closes it; a second
 * instance would need a database claim instead.
 */
const SENDING = new Set<string>();

export async function sendBlast(blastId: string): Promise<SendBlastResult> {
  if (SENDING.has(blastId)) return { ok: false, sent: 0, skipped: 0, reason: "already_sent" };
  SENDING.add(blastId);
  try {
    return await sendBlastOnce(blastId);
  } finally {
    SENDING.delete(blastId);
  }
}

async function sendBlastOnce(blastId: string): Promise<SendBlastResult> {
  const loaded = await withDb(async (db: Db) => {
    const rows = (await db.execute(sql`
      select b.id, b.tier, b.status, b.human_review, b.question_text,
             b.asker_id, b.market_id, b.expires_at,
             b.neighborhood, b.released_at,
             (select count(*)::int from blast_recipients r
               where r.blast_id = b.id and r.sent_at is not null) as already
        from blasts b where b.id = ${blastId}::uuid
    `)) as unknown as Array<Record<string, unknown>>;
    return rows[0] ?? null;
  });

  if (!loaded.persisted) return { ok: false, sent: 0, skipped: 0, reason: "unconfigured" };
  if (!loaded.data) return { ok: false, sent: 0, skipped: 0, reason: "not_found" };

  const blast = loaded.data;
  if (Number(blast.already ?? 0) > 0) {
    return { ok: false, sent: 0, skipped: 0, reason: "already_sent" };
  }
  if (blast.human_review === true) {
    return { ok: false, sent: 0, skipped: 0, reason: "needs_human_review" };
  }
  if (blast.status !== "draft" && blast.status !== "active") {
    return { ok: false, sent: 0, skipped: 0, reason: "not_ready" };
  }

  /**
   * 7.7 — the window Pando promised, checked at the moment of sending.
   *
   * The status check above is not this check, and assuming it was is what left
   * the hole: `expire_blasts` is what moves a blast to `expired`, and until a
   * host cron runs it the status stays `active` for ever. So an Ask created with
   * a four-hour window sent a week later, to five parents, against a guarantee
   * whose clock had run out before any of them could answer — and the
   * `refundOwed` half would then have reported it owed on the same page.
   *
   * The **date** rather than the status, for exactly that reason: this has to be
   * right on a deployment where the job has never run, which is every deployment
   * today.
   */
  const closesAt = blast.expires_at ? new Date(String(blast.expires_at)) : null;
  if (closesAt && !Number.isNaN(closesAt.getTime()) && closesAt.getTime() <= Date.now()) {
    return { ok: false, sent: 0, skipped: 0, reason: "expired" };
  }

  if (!blast.asker_id) return { ok: false, sent: 0, skipped: 0, reason: "not_ready" };

  const tier = String(blast.tier) as BlastTier;
  const market = String(blast.market_id ?? DEFAULT_MARKET_ID);
  /* What it is about and who it is for (25 Nov): read from the question when the Ask is sent — one fast-model
     reading, the same classifier that read it as a question; an unreadable one is for a child, as before. */
  const asked = String(blast.question_text ?? "");
  const forSelf = asked ? (await classifyIntent({ text: asked, context: { awaiting_blast_reply: false, known_person: true } })).for_whom === "self" : false;
  const pool = await selectPool({
    askerId: String(blast.asker_id),
    tier,
    marketId: market,
    near: blast.neighborhood ? await nearbyAreas(market, String(blast.neighborhood)) : null,
    topics: topicsIn(asked),
    forSelf,
  });
  console.info("[blast] pool read", { topics: topicsIn(asked).length, for_self: forSelf });

  /* A pool that came back needing review is the cold-start case, and 6.6's answer
     is to say so rather than send to two people while promising five.

     ⚠ **Unless a person already said yes to exactly that** (25 Sep, drizzle/0051).
     `blast.release` is that yes, and without `released_at` this check undid it:
     Last-Minute Care is flagged by its tier on every call, so it could never be
     sent, and a released short pool was flagged again on the spot. After a
     release the Ask goes to whoever the pool chose; an empty pool still refuses
     below, as `nobody_reachable`. */
  if (pool.human_review.required && !blast.released_at) {
    await withDb(async (db: Db) => {
      await db.execute(sql`
        update blasts set status = 'pending_review', human_review = true
         where id = ${blastId}::uuid
      `);
      return true;
    });
    return { ok: false, sent: 0, skipped: 0, reason: "needs_human_review" };
  }

  const question = String(blast.question_text ?? "").trim();
  let sent = 0;
  let skipped = 0;

  for (const member of pool.chosen) {
    const phone = await phoneFor(member.person_id);
    if (!phone) {
      skipped += 1;
      continue;
    }

    /**
     * The recipient is claimed **before** the text goes (28 Oct, architecture
     * review §4.6).
     *
     * `already` above is a read, and the send is many awaits later: a double
     * click, or two admins pressing Send together, both read nought and both
     * walked the pool — every parent asked twice. The row's primary key
     * (blast_id, person_id) makes the claim atomic: whichever call inserts it
     * sends, the other skips her. `sent_at` stays null until the provider
     * accepted the text, so `already` and every count still mean "went"; a
     * refused send gives the claim back.
     */
    const claimed = await withDb(async (db: Db) => {
      const rows = (await db.execute(sql`
        insert into blast_recipients (blast_id, person_id, match_score, match_reasons)
        values (${blastId}::uuid, ${member.person_id}::uuid, ${member.score},
                ${JSON.stringify(member.reasons)}::jsonb)
        on conflict do nothing
        returning person_id
      `)) as unknown as Array<Record<string, unknown>>;
      return rows.length > 0;
    });
    if (!claimed.persisted || !claimed.data) {
      skipped += 1;
      continue;
    }

    const result = await sendSms({
      to: phone,
      body: blastRequestSms({
        question,
        because: askReason(member.reasons.map((r) => r.kind)),
      }),
      /* A Pass button on RCS (29 Oct): the answer is typed, leaving is one tap. */
      rich: {
        kind: "pass",
        card: blastRequestCard({ question, because: askReason(member.reasons.map((r) => r.kind)) }),
      },
      category: "outreach",
      personId: member.person_id,
      outreachKind: "blast",
      template: "blast_request",
      templateVersion: SMS_TEMPLATE_VERSION,
    });

    /* Recorded as sent only because it went; a refused send leaves no row. The
       score and reasons travel with it so the pool can be argued with
       afterwards, exactly as the 6.7 harness shows it. */
    await withDb(async (db: Db) => {
      await db.execute(
        result.sent
          ? sql`update blast_recipients set sent_at = now()
                 where blast_id = ${blastId}::uuid and person_id = ${member.person_id}::uuid`
          : sql`delete from blast_recipients
                 where blast_id = ${blastId}::uuid and person_id = ${member.person_id}::uuid
                   and sent_at is null`,
      );
      return true;
    });
    if (!result.sent) {
      skipped += 1;
      continue;
    }
    sent += 1;
  }

  await withDb(async (db: Db) => {
    await db.execute(sql`
      update blasts
         set status = ${sent > 0 ? "active" : "pending_review"},
             human_review = ${sent > 0 ? false : true}
       where id = ${blastId}::uuid
    `);
    return true;
  });

  console.info("[blast] sent", { tier, sent, skipped, wanted: pool.target });
  /* A send that reached nobody is a refusal with a name, not a bare `ok: false`.
     Without one the admin was told the row had changed, when what happened is
     that every parent was inside a protection rule — or, far more often on a
     fresh deployment, that no messaging provider is configured at all. The row
     is still marked for review above: nought sent is something a person should
     look at. */
  if (sent === 0) return { ok: false, sent, skipped, reason: "nobody_reachable" };
  return { ok: true, sent, skipped };
}

/* ── M7's exit ─────────────────────────────────────────────────────────── */

export type DeliverReason =
  | "not_found"
  | "already_sent"
  | "nothing_approved"
  | "no_phone"
  | "not_sent";

export interface DeliverResult {
  ok: boolean;
  /** How many approved replies the message carried. */
  used?: number;
  /** Approved replies that did not fit the budget. */
  dropped?: number;
  reason?: DeliverReason;
}

/**
 * Send the approved replies back to the parent who asked.
 *
 * ⚠ **This is the end of the chain M7 did not have.** Reviewed end to end on
 * 7 Sep: `blast.create` starts an Ask, `sendBlast` asks the pool,
 * `attachResponse` catches the replies, `blast_response.approve` writes them
 * into the graph — and **nothing addressed the asker**. A parent could pay $15,
 * five parents could answer, an admin could approve every one, and the person
 * who asked would hear nothing. The only outbound path to a parent was
 * `answer.send`, whose rows come from the *inbound* pipeline and know nothing
 * about blasts.
 *
 * ## Five refusals, each with its own name
 *
 * `sendBlast` already learned this lesson the expensive way: it distinguished
 * six outcomes and the action collapsed them all to `not_found`, so an admin
 * pressing a button was told the row had changed. Each of these means something
 * different and something different should be done about it.
 *
 * `already_sent` is the one that earns the column (`drizzle/0037`). Without it a
 * second press would text the asker their answers twice, and there would be
 * nothing on the page to say the first press had worked — 14.2's gold card for
 * "approved but not sent", one surface along.
 *
 * ## What it will not do
 *
 * **It does not approve anything.** Only replies an admin has already marked
 * `approved` are read, which is what makes forwarding free text safe at all
 * (invariant 8: never published verbatim *without human review*). A blast whose
 * replies are all unread refuses with `nothing_approved` rather than sending the
 * best of them.
 *
 * **It does not mark the Ask fulfilled.** That is `blast.fulfil`, a judgement
 * with a note, and this is a carrier round trip that can fail and be retried —
 * the same split as `answer.approve` and `answer.send` (14.2), for the same
 * reason: one button would make a failed send look like an un-made decision.
 *
 * **The row is stamped only when the send actually went.** A row saying
 * delivered for a message the carrier refused is `persisted: true` on a failed
 * write, and here it would also hide the commonest refusal, which is an asker
 * who has since texted STOP.
 *
 * ⚠ **`transactional`, not `outreach`, and that is deliberate rather than
 * convenient.** Quiet hours exist so a phone does not buzz at midnight with
 * something nobody asked for; this is the answer to a question the asker paid
 * for and is waiting on, which is what the exemption is for (12.1: "direct
 * replies in a live conversation are exempt"). It also means the asker's own
 * monthly allowance is not spent on it — that ceiling is about how often Pando
 * *asks* them things, and this is them being answered.
 */
/* One delivery per Ask at a time (28 Oct audit): two presses both read
   `answers_sent_at` empty and texted the asker twice — `SENDING` above, for
   the answers. */
const DELIVERING = new Set<string>();

export async function deliverBlastAnswers(blastId: string): Promise<DeliverResult> {
  if (DELIVERING.has(blastId)) return { ok: false, reason: "already_sent" };
  DELIVERING.add(blastId);
  try {
    return await deliverBlastAnswersOnce(blastId);
  } finally {
    DELIVERING.delete(blastId);
  }
}

async function deliverBlastAnswersOnce(blastId: string): Promise<DeliverResult> {
  const loaded = await withDb(async (db: Db) => {
    const rows = (await db.execute(sql`
      select b.answers_sent_at, p.phone, p.id::text as asker_id
        from blasts b
        left join people p on p.id = b.asker_id
       where b.id = ${blastId}::uuid
    `)) as unknown as Array<Record<string, unknown>>;
    if (rows.length === 0) return null;
    const replies = (await db.execute(sql`
      select br.response_text, br.quality
        from blast_recipients br
       where br.blast_id = ${blastId}::uuid
         and br.review_status = 'approved'
         and br.response_text is not null
       order by br.responded_at asc
    `)) as unknown as Array<Record<string, unknown>>;
    return { blast: rows[0], replies };
  });

  /* An unreachable database is not "no such blast": refusing to send is the
     safe direction here, and the admin can press it again. */
  if (!loaded.persisted || !loaded.data) return { ok: false, reason: "not_found" };
  const { blast, replies } = loaded.data;

  if (blast.answers_sent_at) return { ok: false, reason: "already_sent" };
  const phone = blast.phone ? String(blast.phone) : null;
  const askerId = blast.asker_id ? String(blast.asker_id) : null;
  if (!phone || !askerId) return { ok: false, reason: "no_phone" };

  const composed = composeBlastAnswer({
    /* One budget for everything Pando sends. Passed rather than imported by the
       composer — see its own note on why that keeps it node-testable. */
    budget: SMS_BUDGET,
    replies: replies.map((r) => ({
      text: String(r.response_text ?? ""),
      quality:
        r.quality === null || r.quality === undefined ? null : Number(r.quality),
    })),
  });
  if (!composed) return { ok: false, reason: "nothing_approved" };

  const result = await sendSms({
    to: phone,
    body: composed.text,
    category: "transactional",
    personId: askerId,
    template: "blast_answers",
    templateVersion: SMS_TEMPLATE_VERSION,
  });
  if (!result.sent) return { ok: false, reason: "not_sent" };

  await withDb(async (db: Db) => {
    await db.execute(sql`
      update blasts set answers_sent_at = now() where id = ${blastId}::uuid
    `);
    return true;
  });

  /* Counts only (invariant 7): never the question, never a reply. `dropped`
     is the one worth watching — approved answers a parent paid for and did not
     receive, which is a budget decision somebody may want to revisit. */
  console.info("[blast] answers delivered", {
    used: composed.used,
    dropped: composed.dropped,
  });
  return { ok: true, used: composed.used, dropped: composed.dropped };
}

async function phoneFor(personId: string): Promise<string | null> {
  const result = await withDb(async (db: Db) => {
    const rows = (await db.execute(sql`
      select phone from people where id = ${personId}::uuid
    `)) as unknown as Array<Record<string, unknown>>;
    return rows[0]?.phone ? String(rows[0].phone) : null;
  });
  return result.persisted ? (result.data ?? null) : null;
}

/**
 * The blast a reply belongs to: the most recent one this person was asked and has
 * neither answered nor passed.
 *
 * SMS carries no thread id, so this is the only honest attribution — and it is
 * the same approximation `recordInbound` makes for the governor, kept identical
 * on purpose so the two cannot disagree about which question was answered.
 */
/**
 * How long after the window closes a reply still counts as one.
 *
 * A parent texted at 9am with a 24-hour window who answers the next evening is
 * plainly answering, and dropping their words to treat it as a fresh question
 * would lose what they wrote. Two days, because the 48-hour gap means no second
 * Ask can have reached them inside it — so there is nothing else the message
 * could be an answer to.
 */
const REPLY_GRACE_HOURS = 48;

/**
 * ⚠ The grace's reason above holds for a second **Ask** only: a ping, "did it
 * help?" or an offer can reach the parent inside it (28 Oct audit), so a bare
 * reply is not claimed when anything was sent after the Ask — see
 * `attachResponse`.
 */
const BARE_REPLY =
  /^(?:yes|y|yep|yeah|yup|sure|ok|okay|no|n|nope|nah|not really|pass)(?:\s+(?:please|thanks|thank you))?[\s.!]*$/i;

/**
 * The Ask a reply from this number belongs to — **while one is genuinely open**.
 *
 * ⚠⚠ **This had no time bound at all until 14 Sep, and that is a bigger fault
 * than it looks.** `attachResponse` is a blind UPDATE: it checks nothing about
 * the text, because any text is a valid answer to an open question. Without a
 * bound, a parent who was sent an Ask three months ago and never replied had
 * their **next message of any kind** — a brand new question — silently filed as
 * the answer to it. And it does not stop there: `attached` sets
 * `awaiting_blast_reply`, which makes `classifyIntent` skip the model, and the
 * pipeline then returns before composing anything. So the parent got no reply
 * at all, and the only record was somebody else's Ask quietly marked answered.
 *
 * Measured on the live database the day this was written: one recipient open
 * since 2 September, twelve days, on a blast whose status was still `active`.
 *
 * The **date** rather than the status, for the reason the send guard uses it:
 * `expire_blasts` is what writes `expired`, and no deployment has ever run it.
 */
const OPEN_FOR_SENDER = sql`
  select b.blast_id from blast_recipients b
    join blasts bl on bl.id = b.blast_id
   where b.person_id = p.id
     and b.sent_at is not null
     and b.responded_at is null
     and b.passed_at is null
     -- An Ask cancelled (its asker erased, or an admin's) takes no more replies:
     -- one sent to it could never be passed on (review, 5 Nov).
     and bl.status <> 'cancelled'
     and (bl.expires_at is null
          or bl.expires_at > now() - (${REPLY_GRACE_HOURS} || ' hours')::interval)
   order by b.sent_at desc
   limit 1`;

/**
 * The question of the Network Ask this number was sent and has not yet
 * answered or passed — what Pando is waiting on from them — or null (4 Nov:
 * a picture sent in reply is read as their answer to it).
 */
export async function openAskQuestion(phone: string): Promise<string | null> {
  const result = await withDb(async (db: Db) => {
    const rows = (await db.execute(sql`
      select bl.question_text from people p
        join blasts bl on bl.id = (${OPEN_FOR_SENDER})
       where p.phone = ${phone}
       limit 1`)) as unknown as Array<{ question_text: string | null }>;
    return rows[0]?.question_text ?? null;
  });
  return result.persisted ? (result.data ?? null) : null;
}

/**
 * M7.5 — attach an inbound reply to the blast it answers.
 *
 * The webhook already links a reply to the outbound message it responds to, which
 * is what the response-rate governor counts. This is the other half: putting the
 * words somewhere a human can read them.
 *
 * It touches only a recipient who has **not already answered**. A second message
 * is a follow-up, not a second answer, and overwriting would lose what they said
 * first. The text lands as `pending_review` because it is free text that may name
 * a person (invariant 8) — nothing publishes it until an admin has read it.
 */
export async function attachResponse(input: {
  phone: string;
  text: string;
  /**
   * Is this text plainly a request of the sender's own rather than an answer
   * to the Ask it would attach to (`ownRequestNotAnAnswer`, 26 Oct)? Given the
   * Ask's question; true leaves the message to the ordinary pipeline.
   */
  ownRequest?: (askQuestion: string) => boolean | Promise<boolean>;
}): Promise<{ attached: boolean; followUp: boolean }> {
  const result = await withDb(async (db: Db) => {
    if (input.ownRequest) {
      /* The Ask it would be filed under: the open one, else the one just answered. */
      const ask = (await db.execute(sql`
        select bl.question_text from people p
          join blasts bl on bl.id = coalesce((${OPEN_FOR_SENDER}), (
            select r.blast_id from blast_recipients r
             where r.person_id = p.id and r.responded_at is not null
               and r.responded_at > now() - (${REPLY_FOLLOW_UP_MINUTES} || ' minutes')::interval
             order by r.responded_at desc limit 1))
         where p.phone = ${input.phone}
         limit 1`)) as unknown as Array<{ question_text: string | null }>;
      const question = ask[0]?.question_text;
      if (question && (await input.ownRequest(question))) return null;
    }

    /**
     * A bare yes / no / pass answers the newest question, and that may not be
     * the Ask (28 Oct audit). The grace below keeps an Ask claimable for 72
     * hours from its creation, while a freshness ping, "did it help?" or the
     * offer of a Network Ask can reach the same parent inside it: Sarah's YES
     * to a ping was filed as her answer to another parent and the record was
     * never refreshed; Rachel's "yes" to the offer filed the same way, and her
     * Ask was never created. With anything sent to them after the Ask, a bare
     * reply is left to the pipeline, which resolves it by time (1 Sep, 21 Oct).
     * Words of their own still attach — they answer the question they name.
     */
    if (BARE_REPLY.test(input.text.trim())) {
      const newer = (await db.execute(sql`
        select 1 from people p
          join blast_recipients b on b.person_id = p.id and b.blast_id = (${OPEN_FOR_SENDER})
          join message_log m on m.person_id = p.id
         where p.phone = ${input.phone}
           and m.direction = 'out'
           and m.sent_at > b.sent_at
           and m.template is distinct from 'blast_request'
         limit 1`)) as unknown as unknown[];
      if (newer.length > 0) return null;
    }
    const rows = (await db.execute(sql`
      update blast_recipients br
         set responded_at = now(),
             response_text = ${input.text.slice(0, 2000)}
        from people p
       where p.phone = ${input.phone}
         and br.person_id = p.id
         and br.sent_at is not null
         and br.responded_at is null
         and br.passed_at is null
         and br.blast_id = (${OPEN_FOR_SENDER})
      returning br.blast_id
    `)) as unknown as Array<Record<string, unknown>>;
    if (rows.length > 0) return "attached" as const;

    /**
     * A second text a few minutes after the answer is the rest of the answer
     * (25 Sep). Walked over the relay: *"also they have a free trial lesson"*
     * sent a minute after the reply fell through to the ordinary pipeline, was
     * read as an offer, and the parent was sent the /share link in the middle
     * of answering somebody. So it is **appended** to the reply while nobody
     * has read it yet — never overwriting, which is the rule above.
     *
     * Bounded twice, on the 14 Sep lesson that a message must not be claimed
     * for ever: only within `REPLY_FOLLOW_UP_MINUTES` of the reply, and never a
     * message shaped like a question, which is somebody asking Pando something
     * of their own and must reach the pipeline.
     */
    if (/\?\s*$/.test(input.text.trim())) return null;
    const appended = (await db.execute(sql`
      update blast_recipients br
         set response_text = left(br.response_text || E'\n' || ${input.text}, 2000)
        from people p
       where p.phone = ${input.phone}
         and br.person_id = p.id
         and br.response_text is not null
         and br.review_status = 'pending_review'
         and br.responded_at > now() - (${REPLY_FOLLOW_UP_MINUTES} || ' minutes')::interval
         and br.blast_id = (
           select r.blast_id from blast_recipients r
            where r.person_id = p.id and r.responded_at is not null
            order by r.responded_at desc limit 1)
      returning br.blast_id
    `)) as unknown as Array<Record<string, unknown>>;
    return appended.length > 0 ? ("follow_up" as const) : null;
  });
  const outcome = result.persisted ? result.data : null;
  return { attached: outcome !== null && outcome !== undefined, followUp: outcome === "follow_up" };
}

/** How long a second text still counts as the rest of an Ask reply. */
const REPLY_FOLLOW_UP_MINUTES = 30;

/**
 * Was this number sent a Network Ask lately (26 Oct, the chat lab)? A reading
 * of `answer_blast` with nothing attached is treated as a contribution because
 * the Ask it answers has closed (22 Oct audit) — but the model also reads a bare
 * "3" or "yes" from a parent who was never asked anything as `answer_blast`,
 * and they were told to text ADD. Fourteen days: the longest window plus grace.
 */
const ASKED_RECENTLY_DAYS = 14;

export async function askedRecently(phone: string): Promise<boolean> {
  const result = await withDb(async (db: Db) => {
    const rows = (await db.execute(sql`
      select 1 from blast_recipients br
        join people p on p.id = br.person_id
       where p.phone = ${phone}
         and br.sent_at > now() - make_interval(days => ${ASKED_RECENTLY_DAYS})
       limit 1`)) as unknown as Array<unknown>;
    return rows.length > 0;
  });
  return result.persisted ? Boolean(result.data) : false;
}

/**
 * M7.5 / strategy §6 — PASS.
 *
 * "The question moves to someone else immediately, with no follow-up, no penalty,
 * and nothing recorded against you."
 *
 * So this marks the seat free and does nothing else: no note, no counter, no
 * flag. The **immediately** half is what `passed_at` buys — a pool top-up can see
 * the seat is open without waiting for the window to expire. And the *no penalty*
 * half lives in `recordInbound`, which links a PASS to the outreach it answers so
 * the governor counts it as a response rather than as silence.
 */
export async function recordPass(input: { phone: string }): Promise<{ passed: boolean }> {
  const result = await withDb(async (db: Db) => {
    const rows = (await db.execute(sql`
      update blast_recipients br
         set passed_at = now()
        from people p
       where p.phone = ${input.phone}
         and br.person_id = p.id
         and br.sent_at is not null
         and br.responded_at is null
         and br.passed_at is null
         and br.blast_id = (${OPEN_FOR_SENDER})
      returning br.blast_id
    `)) as unknown as Array<Record<string, unknown>>;
    return rows.length > 0;
  });
  return { passed: result.persisted === true && result.data === true };
}
