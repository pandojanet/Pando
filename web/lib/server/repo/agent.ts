import "server-only";
import { sql } from "drizzle-orm";
import { withDb, type Db } from "@/lib/server/db";
import { baseQuestion } from "@/lib/more-options";
import { readAgentState, type AgentState } from "@/lib/agent-voice";
import { agentOnFor, readAgentSwitch, type AgentSwitch } from "@/lib/agent-guard";
import type { AgentCare } from "@/lib/demand";

/**
 * The conversational agent's rows (11 Dec, docs/plans/2026-12-11-pando-agent.md): its switch, the
 * conversation it reads, the state it keeps on an answer, and the dated events it may suggest.
 */

type Row = Record<string, unknown>;
const rows = async (db: Db, query: ReturnType<typeof sql>): Promise<Row[]> => (await db.execute(query)) as unknown as Row[];

/* ── The switch ─────────────────────────────────────────────────────────────── */

const SWITCH_TTL_MS = 30_000;
let switchRead: { value: AgentSwitch; at: number } | null = null;

/**
 * The agent answers only when an admin switched it on (`app_settings.pando_agent`) and the server's
 * override `PANDO_AGENT` is not `off`. The value is `true` (everybody) or `{"numbers": ["+1…", …]}` — only
 * those numbers (12 Dec: Janet and the team try it on their own phones while every other parent keeps
 * the old path; `readAgentSwitch`). Unreadable is off: the old path is the safe one. Read at most every
 * 30 seconds, as `mcpSwitch` is.
 */
export async function agentEnabled(phone: string, now = Date.now()): Promise<boolean> {
  if ((process.env.PANDO_AGENT ?? "").trim().toLowerCase() === "off") return false;
  if (!switchRead || now - switchRead.at >= SWITCH_TTL_MS) {
    const r = await withDb(async (db) => (await rows(db, sql`select value from app_settings where key = 'pando_agent'`))[0] ?? null);
    if (!r.persisted) return false;
    switchRead = { value: readAgentSwitch(r.data?.value ?? null), at: now };
  }
  return agentOnFor(switchRead.value, phone);
}

/* ── The conversation ───────────────────────────────────────────────────────── */

/** How much of the conversation a turn reads (plan, "Контекст"): ten exchanges from the last week. */
export const AGENT_EXCHANGES = 10;
export const AGENT_DAYS = 7;

export interface AgentExchange {
  at: string;
  question: string;
  answer: string | null;
  /** Held for a person or not sent: its text is not shown, so nothing builds on an unsent answer. */
  held: boolean;
  state: AgentState | null;
  /**
   * This reply, sent, offered to ask parents nearby (`next_step = 'offer_blast'`, set by the agent and by
   * the old path alike), so the offer is made once a conversation. A yes sets it back to `none` and starts
   * an Ask, which `recentAsks` reports instead.
   */
  offeredAsk: boolean;
}

/**
 * The last `AGENT_EXCHANGES` exchanges with this number in the last week, oldest first.
 *
 * `to_jsonb(a) -> 'agent_state'` rather than the column by name, so this reads on a database where
 * `drizzle/0083` has not run yet (null there) — the read tolerates the migration's absence.
 */
export async function agentConversation(phone: string): Promise<AgentExchange[]> {
  const r = await withDb(async (db) => {
    const out = await rows(
      db,
      sql`
        select a.question_text, a.answer_text, a.status, a.hold_reason, a.created_at, a.next_step,
               to_jsonb(a) -> 'agent_state' as agent_state
          from answers a
         where a.phone = ${phone} and a.created_at > now() - make_interval(days => ${AGENT_DAYS}::int)
           and a.question_text is not null
           -- Only what went out unheld (12 Dec, security review): a question held as sensitive or about a
           -- caregiver is read by a person, and its words must not ride into later prompts and their traces.
           -- The rule earlierExchangesFor already keeps.
           and a.status = 'sent' and a.hold_reason = 'not_held'
         order by a.created_at desc
         limit ${AGENT_EXCHANGES}
      `,
    );
    return out
      .map((row): AgentExchange => {
        const held = row.hold_reason !== "not_held" || row.status !== "sent";
        return {
          at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ""),
          question: baseQuestion(String(row.question_text ?? "")).trim(),
          answer: !held && row.answer_text ? String(row.answer_text) : null,
          held,
          state: held ? null : readAgentState(row.agent_state),
          offeredAsk: !held && row.next_step === "offer_blast",
        };
      })
      .filter((x) => x.question)
      .reverse();
  });
  return r.persisted ? (r.data ?? []) : [];
}

/** Keep what the reply offered on its answer row (A5). Tolerates a database without the column. */
export async function saveAgentState(answerId: string, state: AgentState): Promise<boolean> {
  const r = await withDb(async (db) => {
    const has = await rows(db, sql`
      select 1 from information_schema.columns where table_name = 'answers' and column_name = 'agent_state' limit 1
    `);
    if (!has[0]) return false;
    await db.execute(sql`update answers set agent_state = ${JSON.stringify(state)}::jsonb where id = ${answerId}::uuid`);
    return true;
  });
  return r.persisted && r.data === true;
}

/**
 * Network Asks this parent started in the last week — their question and where it stands — so the
 * agent knows one is already out and does not offer it again (the lab, 11 Dec: a second "yes" was told
 * "I'll pass the question on" as if nothing had been sent).
 */
export async function recentAsks(personId: string): Promise<Array<{ question: string; status: string }>> {
  const r = await withDb(async (db) => {
    const out = await rows(db, sql`
      select question_text, status from blasts
       where asker_id = ${personId}::uuid and created_at > now() - interval '7 days'
       order by created_at desc limit 3
    `);
    const said: Record<string, string> = {
      draft: "waiting for Pando's team to send it",
      pending_review: "waiting for Pando's team to send it",
      active: "sent to parents, waiting for replies",
      fulfilled: "answered",
      expired: "closed without replies",
      cancelled: "cancelled at their word - nobody will be asked",
    };
    return out.map((row) => ({ question: String(row.question_text ?? "").slice(0, 200), status: said[String(row.status)] ?? String(row.status) }));
  });
  return r.persisted ? (r.data ?? []) : [];
}

/**
 * The care the agent's last reply to this number was given ("logistics" for a clinic question,
 * "sensitive" for a request with a condition in it), when that reply went out in the last two hours —
 * so "just planning ahead" after it is answered with the same care, not sent the medical template.
 */
export async function lastAgentCare(phone: string): Promise<AgentCare | null> {
  const r = await withDb(async (db) => {
    const out = await rows(db, sql`
      select to_jsonb(a) -> 'agent_state' ->> 'care' as care
        from answers a
       where a.phone = ${phone} and a.status = 'sent' and a.created_at > now() - interval '2 hours'
       order by a.created_at desc limit 1
    `);
    const care = out[0]?.care;
    return care === "logistics" || care === "sensitive" ? care : null;
  });
  return r.persisted ? (r.data ?? null) : null;
}

/**
 * The care a message gets when only the classifier's `sensitive` flag reads anything in it, inside a
 * conversation the agent is having (14 Dec, the long conversations: "He puts everything in his mouth" after
 * home craft ideas, and "Are there any nut rules?" about a school's snack days, met 911, 988 and a legal
 * line). The care of the agent's last reply when it had one; else "sensitive" when the last reply in the
 * last two hours was the agent's; else null, and the old path's net stands. The rules and the medical words
 * still decide first (`agentMayAnswer`).
 */
export async function careInConversation(phone: string): Promise<AgentCare | null> {
  const r = await withDb(async (db) => {
    const out = await rows(db, sql`
      select to_jsonb(a) -> 'agent_state' ->> 'care' as care,
             jsonb_typeof(to_jsonb(a) -> 'agent_state') = 'object' as agent
        from answers a
       where a.phone = ${phone} and a.status = 'sent' and a.created_at > now() - interval '2 hours'
       order by a.created_at desc limit 1
    `);
    const care = out[0]?.care;
    if (care === "logistics" || care === "sensitive") return care;
    return out[0]?.agent === true ? "sensitive" : null;
  });
  return r.persisted ? (r.data ?? null) : null;
}

/**
 * "Actually leave it" after a yes to asking parents (stage 4, 12 Dec): the Ask this parent started in the
 * last day is cancelled while Pando's team has not sent it yet. One that already went to parents cannot be
 * taken back, and the reply says so. Counts only in the log.
 */
export async function cancelOpenAsk(personId: string): Promise<"cancelled" | "already_sent" | "none"> {
  const r = await withDb(async (db) => {
    const done = await rows(db, sql`
      update blasts set status = 'cancelled'
       where asker_id = ${personId}::uuid and status in ('draft', 'pending_review') and created_at > now() - interval '1 day'
      returning id
    `);
    if (done.length > 0) return "cancelled" as const;
    const sent = await rows(db, sql`
      select 1 from blasts where asker_id = ${personId}::uuid and status = 'active' and created_at > now() - interval '1 day' limit 1
    `);
    return sent.length > 0 ? ("already_sent" as const) : ("none" as const);
  });
  return r.persisted ? (r.data ?? "none") : "none";
}

/** The children on a profile with the birth month when the web profile gave one (F4, 12 Dec). Never a name. */
export async function childrenOf(personId: string): Promise<Array<{ birth_year: number | null; birth_month: number | null }>> {
  const r = await withDb(async (db) => {
    const out = await rows(db, sql`
      select birth_year, birth_month from children where person_id = ${personId}::uuid and birth_year is not null order by birth_year desc
    `);
    return out.map((row) => ({ birth_year: row.birth_year === null ? null : Number(row.birth_year), birth_month: row.birth_month === null || row.birth_month === undefined ? null : Number(row.birth_month) }));
  });
  return r.persisted ? (r.data ?? []) : [];
}

/**
 * Whether this number's last week holds a question that was held as sensitive or about a caregiver, or that
 * the agent answered with care (a clinic, a condition) — 12 Dec, security review. Such words reach later
 * turns' prompts (the classifier's last question, the agent's conversation), so the whole turn is traced
 * as sensitive (`traceSensitive`: steps and costs kept, words withheld). Unreadable is "yes": withholding
 * words costs a debugging view, sending them costs a parent's privacy.
 */
export async function historyIsSensitive(phone: string): Promise<boolean> {
  const r = await withDb(async (db) => {
    const out = await rows(db, sql`
      select 1 from answers a
       where a.phone = ${phone} and a.created_at > now() - make_interval(days => ${AGENT_DAYS}::int)
         and (a.hold_reason in ('sensitive', 'caregiver') or (to_jsonb(a) -> 'agent_state' ->> 'care') is not null)
       limit 1
    `);
    return out.length > 0;
  });
  return r.persisted ? r.data === true : true;
}

/** Whether this number already wrote to Pando today, in the market's own day (12 Dec: the greeting). */
export async function textedToday(phone: string, timeZone: string, personId?: string): Promise<boolean> {
  const r = await withDb(async (db) => {
    /* Or Pando already said hello today: the welcome to a new number, or a question it asked them (14 Dec). */
    const out = await rows(db, sql`
      select 1 from answers a
       where a.phone = ${phone}
         and (a.created_at at time zone ${timeZone})::date = (now() at time zone ${timeZone})::date
      union all
      select 1 from message_log l
       where ${personId ?? null}::uuid is not null and l.person_id = ${personId ?? null}::uuid and l.direction = 'out'
         and (l.template = 'welcome' or l.template like 'clarify\_%' or l.template like 'ask\_%')
         and (l.sent_at at time zone ${timeZone})::date = (now() at time zone ${timeZone})::date
       limit 1
    `);
    return out.length > 0;
  });
  return r.persisted ? r.data === true : true;
}

/* ── Dated events Pando already checked (B3) ────────────────────────────────── */

export interface AgentEvent {
  title: string;
  when_text: string;
  starts_on: string | null;
  ends_on: string | null;
  place: string | null;
  age_min: number | null;
  age_max: number | null;
  summary: string;
  price: string | null;
  about: string | null;
  url: string;
}

/**
 * Events and openings from the digest's checked items and the admin's candidates, still on or ahead
 * between `from` and `to` (yyyy-mm-dd, the market's own dates), for a child of `age` when given.
 * Nothing removed, nothing from a test edition, one row per page.
 */
export async function upcomingEvents(input: { marketId: string; from: string; to: string; age: number | null; limit?: number }): Promise<AgentEvent[]> {
  const age = input.age;
  const r = await withDb(async (db) => {
    const ageOk = (t: string) =>
      age === null ? sql`true` : sql`(${sql.raw(t)}.age_min is null or ${sql.raw(t)}.age_min <= ${age}) and (${sql.raw(t)}.age_max is null or ${sql.raw(t)}.age_max >= ${age})`;
    const out = await rows(
      db,
      sql`
        select distinct on (url) * from (
          select i.title, i.when_text, i.starts_on::text as starts_on, i.ends_on::text as ends_on, i.place,
                 i.age_min, i.age_max, i.summary, to_jsonb(i) ->> 'price' as price, to_jsonb(i) ->> 'about' as about, i.url
            from digest_items i join digest_editions e on e.id = i.edition_id
           where e.market_id = ${input.marketId} and e.is_test = false and i.removed_at is null
             and coalesce(i.ends_on, i.starts_on) >= ${input.from}::date and i.starts_on <= ${input.to}::date
             and ${ageOk("i")}
          union all
          select c.title, c.when_text, c.starts_on::text, c.ends_on::text, c.place,
                 c.age_min, c.age_max, c.summary, to_jsonb(c) ->> 'price', to_jsonb(c) ->> 'about', c.url
            from digest_candidates c
           where c.market_id = ${input.marketId} and c.removed_at is null
             and coalesce(c.ends_on, c.starts_on) >= ${input.from}::date and c.starts_on <= ${input.to}::date
             and ${ageOk("c")}
        ) found
        order by url, starts_on
      `,
    );
    return out
      .map((row) => ({
        title: String(row.title),
        when_text: String(row.when_text),
        starts_on: row.starts_on ? String(row.starts_on) : null,
        ends_on: row.ends_on ? String(row.ends_on) : null,
        place: row.place ? String(row.place) : null,
        age_min: row.age_min === null || row.age_min === undefined ? null : Number(row.age_min),
        age_max: row.age_max === null || row.age_max === undefined ? null : Number(row.age_max),
        summary: String(row.summary ?? ""),
        price: row.price ? String(row.price) : null,
        about: row.about ? String(row.about) : null,
        url: String(row.url),
      }))
      .sort((a, b) => String(a.starts_on).localeCompare(String(b.starts_on)))
      .slice(0, input.limit ?? 8);
  });
  return r.persisted ? (r.data ?? []) : [];
}

/* ── Getting to know them (14 Dec) ──────────────────────────────────────────── */

/** The questions they would rather not answer (`raw_answers.skipped`: "child_ages", "neighborhood", "first_name"). */
export async function profileSkips(personId: string): Promise<string[]> {
  const r = await withDb(async (db) => {
    const out = await rows(db, sql`select coalesce(raw_answers -> 'skipped', '[]'::jsonb) as skipped from people where id = ${personId}::uuid`);
    const v = out[0]?.skipped;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  });
  return r.persisted ? (r.data ?? []) : [];
}

/** They would rather not say: kept the way the web profile keeps a skipped screen, so it is never asked again. */
export async function markSkipped(personId: string, key: "child_ages" | "neighborhood" | "first_name"): Promise<boolean> {
  const r = await withDb(async (db) => {
    await db.execute(sql`
      update people
         set raw_answers = jsonb_set(coalesce(raw_answers, '{}'::jsonb), '{skipped}',
                                     coalesce(raw_answers -> 'skipped', '[]'::jsonb) || jsonb_build_array(${key}::text))
       where id = ${personId}::uuid
         and not coalesce(raw_answers -> 'skipped' @> jsonb_build_array(${key}::text), false)
    `);
    return true;
  });
  return r.persisted === true;
}

/**
 * Their children, with the month when it was said (14 Dec: "18 months" was kept as a one-year-old) —
 * only into an empty profile, as `rememberChildAges`: a family on record, or one that said "none", is left
 * as it is, in the same transaction. True when something was stored.
 */
export async function saveChildrenOnce(personId: string, born: ReadonlyArray<{ year: number; month: number | null }>): Promise<boolean> {
  if (born.length === 0) return false;
  const r = await withDb(async (db) =>
    db.transaction(async (tx) => {
      const state = await rows(tx as unknown as Db, sql`
        select exists (select 1 from children where person_id = ${personId}::uuid) as has_children,
               coalesce(raw_answers -> 'skipped' @> '["child_ages"]'::jsonb, false) as declined
          from people where id = ${personId}::uuid
           for update
      `);
      if (!state[0] || state[0].has_children === true || state[0].declined === true) return false;
      for (const b of born.slice(0, 8)) {
        await tx.execute(sql`insert into children (person_id, birth_year, birth_month) values (${personId}::uuid, ${b.year}, ${b.month})`);
      }
      return true;
    }),
  );
  return r.persisted === true && r.data === true;
}
