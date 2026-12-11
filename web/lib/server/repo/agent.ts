import "server-only";
import { sql } from "drizzle-orm";
import { withDb, type Db } from "@/lib/server/db";
import { baseQuestion } from "@/lib/more-options";
import { readAgentState, type AgentState } from "@/lib/agent-voice";

/**
 * The conversational agent's rows (11 Dec, docs/plans/2026-12-11-pando-agent.md): its switch, the
 * conversation it reads, the state it keeps on an answer, and the dated events it may suggest.
 */

type Row = Record<string, unknown>;
const rows = async (db: Db, query: ReturnType<typeof sql>): Promise<Row[]> => (await db.execute(query)) as unknown as Row[];

/* ── The switch ─────────────────────────────────────────────────────────────── */

const SWITCH_TTL_MS = 30_000;
let switchRead: { on: boolean; at: number } | null = null;

/**
 * The agent answers only when an admin switched it on (`app_settings.pando_agent = true`) and the
 * server's override `PANDO_AGENT` is not `off`. Unreadable is off: the old path is the safe one.
 * Read at most every 30 seconds, as `mcpSwitch` is.
 */
export async function agentEnabled(now = Date.now()): Promise<boolean> {
  if ((process.env.PANDO_AGENT ?? "").trim().toLowerCase() === "off") return false;
  if (switchRead && now - switchRead.at < SWITCH_TTL_MS) return switchRead.on;
  const r = await withDb(async (db) => (await rows(db, sql`select value from app_settings where key = 'pando_agent'`))[0] ?? null);
  const on = r.persisted && r.data?.value === true;
  if (r.persisted) switchRead = { on, at: now };
  return on;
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
    };
    return out.map((row) => ({ question: String(row.question_text ?? "").slice(0, 200), status: said[String(row.status)] ?? String(row.status) }));
  });
  return r.persisted ? (r.data ?? []) : [];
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
