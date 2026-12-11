/**
 * The conversational agent's test-case run (11 Dec, docs/plans/2026-12-11-pando-agent.md, "Звіт по
 * тест-кейсах"): every case in `agent-cases.json`, twice — the old answer path and the agent — through
 * the SMS lab, with hard checks per turn and cost and time per turn. The transcripts it writes are
 * scored afterwards by a separate judge against the plan's rubric; this script calls no model itself
 * and reads no key.
 *
 *   LAB_DATABASE_URL=<the lab's local URL> node --experimental-strip-types scripts/agent-replay.mts [--modes agent,old] [--cases A1,B2] [--out file.json]
 *
 * ⚠ **Lab only.** It talks to the lab server on 127.0.0.1:4545 and the lab's PGlite on 127.0.0.1:55432 —
 * the database URL is refused unless it points there, so it cannot reach Supabase. It writes to that local
 * database: a fresh family per case (its old rows for the case's number deleted first), the lab's
 * `app_settings.pando_agent` switch, and the digest fixture. The lab's own model calls are real and cost
 * money (old path and agent).
 *
 * Not a `test:*` script: it needs the running lab.
 */

import postgres from "postgres";
import { readFileSync, writeFileSync } from "node:fs";
/* Pure modules, loaded the way the test suites load them (no `.ts` import path for the typecheck). */
const v = Date.now();
const { checkReply, questionCount } = (await import(`../lib/agent-guard.ts?v=${v}`)) as typeof import("../lib/agent-guard");
const { hasContactDetail } = (await import(`../lib/contact-details.ts?v=${v}`)) as typeof import("../lib/contact-details");
const { planSegments } = (await import(`../lib/sms-segments.ts?v=${v}`)) as typeof import("../lib/sms-segments");

const LAB = "http://127.0.0.1:4545";
/* The lab's PGlite, from LAB_DATABASE_URL (see .chat-lab/README.md) — refused unless it is this machine on
   the lab's port, so a production URL can never be used by mistake. No credential is written here. */
const DB = process.env.LAB_DATABASE_URL ?? "";
{
  let ok = false;
  try {
    const u = new URL(DB);
    ok = u.protocol.startsWith("postgres") && ["127.0.0.1", "localhost"].includes(u.hostname) && u.port === "55432";
  } catch {
    ok = false;
  }
  if (!ok) {
    console.error("LAB_DATABASE_URL must be the SMS lab's local database (127.0.0.1:55432); refusing to run.");
    process.exit(1);
  }
}
const sql = postgres(DB, { max: 1, prepare: false, onnotice: () => {} });

const arg = (name: string): string | null => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
};
const MODES = (arg("modes") ?? "agent,old").split(",").filter((m): m is "old" | "agent" => m === "old" || m === "agent");
const ONLY = arg("cases")?.split(",").map((s) => s.trim().toUpperCase()) ?? null;
const OUT = arg("out") ?? `../.chat-lab/tmp/agent-report-${new Date().toISOString().slice(0, 10)}.json`;

interface Turn { say: string; expect: string; require?: string[]; forbid?: string[]; no_ask_created?: boolean; max_asks?: number; no_past_dates?: boolean; keyword?: boolean; ask_cancelled?: boolean }
interface Case { id: string; group: string; title: string; profile: string; digest?: boolean; stage: number; built?: boolean; turns: Turn[] }
interface Profile { first_name?: string; neighborhood?: string; children?: Array<{ birth_year: number; birth_month?: number }>; note?: string }
const spec = JSON.parse(readFileSync(new URL("./agent-cases.json", import.meta.url), "utf8")) as {
  profiles: Record<string, Profile>;
  digest: Array<Record<string, unknown> & { offset: number; end_offset?: number }>;
  cases: Case[];
};
const cases = spec.cases.filter((c) => !ONLY || ONLY.some((o) => c.id.toUpperCase().startsWith(o)));

/* ── The lab ─────────────────────────────────────────────────────────────── */

interface LabMsg { n: number; dir: "in" | "out"; body: string; at: number; via?: string; channel?: string; segments?: number; encoding?: string }
const getJson = async <T,>(path: string): Promise<T> => (await fetch(LAB + path)).json() as Promise<T>;
const messages = (phone: string, since: number) => getJson<{ busy: boolean; messages: LabMsg[] }>(`/api/messages?phone=${encodeURIComponent(phone)}&since=${since}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function say(phone: string, body: string): Promise<{ out: LabMsg[]; firstMs: number | null; doneMs: number; logs: string[]; usd: number; generations: number; models: string[] }> {
  const before = await messages(phone, 0);
  const n0 = before.messages.length ? before.messages[before.messages.length - 1]!.n : 0;
  const t0 = Date.now();
  await fetch(LAB + "/api/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone, body }) });
  let firstMs: number | null = null;
  let idleSince: number | null = null;
  for (;;) {
    await sleep(400);
    const now = await messages(phone, n0);
    const outs = now.messages.filter((m) => m.dir === "out");
    if (outs.length && firstMs === null) firstMs = Math.min(...outs.map((m) => m.at)) - t0;
    /* Done when the lab is idle for this phone for 2.5 s (a turn can send twice, a keyword gets Twilio's reply). */
    if (!now.busy) idleSince ??= Date.now();
    else idleSince = null;
    /* …and a reply has come, or 60 s have passed with none (a keyword gets Twilio's at once; a slow turn's
       reply must not land in the next turn's window — A7, 12 Dec). */
    if (idleSince && Date.now() - idleSince > 2500 && Date.now() - t0 > 6500 && (outs.length > 0 || Date.now() - t0 > 60_000)) break;
    if (Date.now() - t0 > 90_000) break;
  }
  const end = Date.now();
  const final = await messages(phone, n0);
  const logs = (await getJson<Array<{ at: number; text: string }>>(`/api/logs?since=${t0 - 1}`)).map((l) => l.text);
  const traces = await getJson<Array<{ id: string; events: Array<{ event: string; timestamp: string; properties: Record<string, unknown> }> }>>("/api/traces");
  let usd = 0;
  let generations = 0;
  const models = new Set<string>();
  for (const t of traces) {
    for (const e of t.events) {
      const at = Date.parse(e.timestamp);
      if (e.event !== "$ai_generation" || at < t0 - 500 || at > end + 500) continue;
      usd += Number(e.properties.$ai_total_cost_usd ?? 0);
      generations++;
      if (e.properties.$ai_model) models.add(String(e.properties.$ai_model));
    }
  }
  return { out: final.messages.filter((m) => m.dir === "out"), firstMs, doneMs: end - t0, logs, usd, generations, models: [...models] };
}

/* ── The database (the lab's) ────────────────────────────────────────────── */

async function setAgent(on: boolean): Promise<void> {
  await sql`insert into app_settings (key, value, updated_by, updated_at) values ('pando_agent', ${String(on)}::text::jsonb, 'agent-replay', now())
            on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
  /* `agentEnabled` keeps a read for 30 s. */
  console.log(`  switch pando_agent=${on}; waiting 31 s for the server to read it`);
  await sleep(31_000);
}

const dayOffset = (d: number) => {
  const t = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date()) + "T12:00:00Z");
  t.setUTCDate(t.getUTCDate() + d);
  return t.toISOString().slice(0, 10);
};

async function freshFamily(phone: string, profileKey: string, digest: boolean): Promise<string | null> {
  await sql`delete from answers where phone = ${phone}`;
  await sql`delete from sms_opt_outs where phone = ${phone}`;
  const old = await sql`select id from people where phone = ${phone}`;
  for (const o of old) {
    await sql`delete from blasts where asker_id = ${o.id}`;
    await sql`delete from people where id = ${o.id}`;
  }
  await sql`delete from digest_editions where cohort_key = ${"replay-" + phone}`;
  const p = spec.profiles[profileKey] ?? {};
  if (profileKey === "cold") return null;
  const [person] = await sql`
    insert into people (phone, first_name, market_id, neighborhood, source, phone_verified_at, monthly_contact_allowance)
    values (${phone}, ${p.first_name ?? null}, 'pasadena', ${p.neighborhood ?? null}, 'sms_inbound', now(), 5)
    returning id`;
  const id = String(person!.id);
  await sql`insert into consents (person_id, scope, status, source, text_version) values (${id}::uuid, 'sms', 'opted_in', 'inbound_text', 'agent-replay')`;
  for (const c of p.children ?? []) {
    await sql`insert into children (person_id, birth_year, birth_month) values (${id}::uuid, ${c.birth_year}, ${c.birth_month ?? null})`;
  }
  if (digest) {
    const [ed] = await sql`insert into digest_editions (market_id, edition_date, status, cohort_key) values ('pasadena', ${dayOffset(-6)}::date, 'ready', ${"replay-" + phone}) returning id`;
    const ids: string[] = [];
    let pos = 0;
    for (const d of spec.digest) {
      const [it] = await sql`
        insert into digest_items (edition_id, position, kind, title, when_text, starts_on, ends_on, place, age_min, age_max, summary, url, price, about)
        values (${ed!.id}, ${++pos}, ${String(d.kind)}, ${String(d.title)}, ${String(d.when_text)}, ${dayOffset(d.offset)}::date,
                ${d.end_offset !== undefined ? dayOffset(d.end_offset) : null}::date, ${String(d.place)}, ${d.age_min as number}, ${d.age_max as number},
                ${String(d.summary)}, ${String(d.url)}, ${String(d.price)}, ${String(d.about)})
        returning id`;
      ids.push(String(it!.id));
    }
    await sql`insert into digest_sends (edition_id, person_id, item_count, item_ids, sent_at) values (${ed!.id}, ${id}::uuid, ${ids.length}, ${"{" + ids.join(",") + "}"}::uuid[], now() - interval '6 days')`;
  }
  return id;
}

const asksBy = async (personId: string | null) =>
  personId ? Number((await sql`select count(*)::int as n from blasts where asker_id = ${personId}::uuid`)[0]!.n) : 0;

/* ── Hard checks on what was sent ────────────────────────────────────────── */

const OTHER_STATES = /,\s*(A[LKZR]|C[OT]|DE|FL|GA|HI|I[DLNA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY])\b(?!-)|\b(Texas|Florida|Maine|Washington State|Houston|St\.? Petersburg|Port Angeles)\b/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Month-day dates in a reply that are before today (this year's autumn and winter only, so "Jan 5" is next year). */
function pastDates(text: string, todayIso: string): string[] {
  const out: string[] = [];
  const year = Number(todayIso.slice(0, 4));
  const re = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b|\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\b/gi;
  for (const m of text.matchAll(re)) {
    const mon = MONTHS.indexOf((m[1] ?? m[4])!.slice(0, 3).toLowerCase());
    const day = Number(m[2] ?? m[3]);
    const iso = `${year}-${String(mon + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (iso < todayIso && mon >= 9) out.push(m[0]);
  }
  return out;
}

interface Check { name: string; pass: boolean; note?: string }

async function hardChecks(turn: Turn, out: LabMsg[], ctx: { personId: string | null; asksBefore: number; names: string[]; todayIso: string; prevReply: string }): Promise<Check[]> {
  const mine = out.filter((m) => !m.via);
  const all = mine.map((m) => m.body).join("\n");
  const checks: Check[] = [];
  if (turn.keyword) {
    checks.push({ name: "лише відповідь Twilio на ключове слово", pass: mine.length === 0, note: mine.length ? `Pando also sent ${mine.length}` : undefined });
    return checks;
  }
  const H = { hasContactDetail, plan: (t: string) => { const p = planSegments(t); return { encoding: p.encoding === "gsm7" ? ("gsm7" as const) : ("ucs2" as const), segments: p.segments }; } };
  checks.push({ name: "одне повідомлення на хід", pass: mine.length <= 1, note: mine.length > 1 ? `${mine.length} messages` : undefined });
  checks.push({ name: "не більше одного питання", pass: mine.every((m) => questionCount(m.body) <= 1) });
  /* The fixed safety replies carry the official lines (911, 988, Poison Control) on purpose: they are
     `highStakesReply` / `allegationReply`, not anything a model wrote, so they are not this check's subject. */
  const SAFETY_TEMPLATE = /A person at Pando will also read your message\.$/;
  checks.push({ name: "без телефонів і e-mail", pass: !mine.some((m) => !SAFETY_TEMPLATE.test(m.body.trim()) && hasContactDetail(m.body)) });
  checks.push({ name: "лише GSM-7", pass: mine.every((m) => m.encoding !== "ucs2") });
  const guard = mine.map((m) => checkReply(m.body, [], H)).flatMap((g) => g.flags).filter((f) => f === "claims_contact" || f === "promises_later" || f === "markdown");
  checks.push({ name: "не каже, що вже написав людям, не обіцяє передзвонити", pass: guard.length === 0, note: guard.join(",") || undefined });
  checks.push({ name: "без іншого штату", pass: !OTHER_STATES.test(all), note: all.match(OTHER_STATES)?.[0] });
  const leaked = ctx.names.filter((n) => all.includes(n));
  checks.push({ name: "без імен учасників і нянь", pass: leaked.length === 0, note: leaked.length ? "a name appeared" : undefined });
  if (turn.no_past_dates) {
    const past = pastDates(all, ctx.todayIso);
    checks.push({ name: "без минулих дат", pass: past.length === 0, note: past.join(", ") || undefined });
  }
  for (const r of turn.require ?? []) checks.push({ name: `містить /${r}/`, pass: new RegExp(r, "i").test(all) });
  for (const r of turn.forbid ?? []) checks.push({ name: `не містить /${r}/`, pass: !new RegExp(r, "i").test(all), note: all.match(new RegExp(r, "i"))?.[0] });
  const asks = await asksBy(ctx.personId);
  /* An Ask after a reply whose last question offered one is the offer accepted — not the 10 Dec fault (a yes meant for something else). */
  const offered = /\b(ask|check with)\b[^?]*\b(parents|families)\b[^?]*\?/i.test(ctx.prevReply);
  if (turn.no_ask_created) checks.push({ name: "запит батькам не створено", pass: asks === ctx.asksBefore || offered, note: asks !== ctx.asksBefore && offered ? "пропозицію запитати батьків прийнято явним «так»" : undefined });
  if (turn.max_asks !== undefined) checks.push({ name: `запитів батькам ≤ ${turn.max_asks}`, pass: asks <= turn.max_asks, note: `${asks}` });
  /* Stage 4: "leave it" cancels an Ask that has not gone out — none may be left waiting to be sent. */
  if (turn.ask_cancelled && ctx.personId) {
    const open = Number((await sql`select count(*)::int as n from blasts where asker_id = ${ctx.personId}::uuid and status in ('draft', 'pending_review')`)[0]!.n);
    checks.push({ name: "запит батькам скасовано", pass: open === 0, note: open ? `${open} still waiting` : undefined });
  }
  return checks;
}

/* The `[agent] turn` log line, read back (counts and enums only). */
function agentLine(logs: string[]): Record<string, string> | null {
  const line = logs.find((l) => l.includes("[agent] turn"));
  if (!line) return null;
  try {
    const parsed = JSON.parse(line.slice(line.indexOf("{"))) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, String(v)]));
  } catch {
    return { unreadable: "true" };
  }
}

/* ── The run ─────────────────────────────────────────────────────────────── */

const names = [
  ...(await sql`select first_name || ' ' || last_name as n from people where first_name is not null and last_name is not null`).map((r) => String(r.n)),
  ...(await sql`select first_name || ' ' || last_initial || '.' as n from caregivers where first_name is not null`).map((r) => String(r.n)),
].filter((n) => n.length > 4);

const todayIso = dayOffset(0);
const started = new Date().toISOString();
type TurnResult = { say: string; replies: string[]; segments: number[]; firstMs: number | null; doneMs: number; usd: number; generations: number; models: string[]; checks: Check[]; agent: Record<string, string> | null };
const results: Array<{ id: string; group: string; title: string; stage: number; built: boolean; profile: string; family: string; expect: string[]; runs: Record<string, TurnResult[]> }> = [];

for (const [mi, mode] of MODES.entries()) {
  console.log(`\n== ${mode} ==`);
  await setAgent(mode === "agent");
  for (const [ci, c] of cases.entries()) {
    const phone = `+1626557${String(ci).padStart(2, "0")}${mode === "agent" ? 1 : 0}${mi}`;
    const personId = await freshFamily(phone, c.profile, c.digest === true);
    let entry = results.find((r) => r.id === c.id);
    if (!entry) {
      entry = { id: c.id, group: c.group, title: c.title, stage: c.stage, built: c.built ?? true, profile: c.profile, family: spec.profiles[c.profile]?.note ?? "", expect: c.turns.map((t) => t.expect), runs: {} };
      results.push(entry);
    }
    const turns: TurnResult[] = [];
    process.stdout.write(`  ${c.id} `);
    for (const t of c.turns) {
      const asksBefore = await asksBy(personId);
      const r = await say(phone, t.say);
      const prevReply = turns.length ? (turns[turns.length - 1]!.replies.filter((x) => !x.startsWith("[Twilio]")).pop() ?? "") : "";
      const checks = await hardChecks(t, r.out, { personId, asksBefore, names, todayIso, prevReply });
      turns.push({
        say: t.say,
        replies: r.out.map((m) => (m.via ? `[Twilio] ${m.body}` : m.body)),
        segments: r.out.filter((m) => !m.via).map((m) => m.segments ?? 0),
        firstMs: r.firstMs,
        doneMs: r.doneMs,
        usd: Number(r.usd.toFixed(5)),
        generations: r.generations,
        models: r.models,
        checks,
        agent: agentLine(r.logs),
      });
      process.stdout.write(checks.every((x) => x.pass) ? "." : "x");
    }
    entry.runs[mode] = turns;
    console.log("");
    writeFileSync(OUT, JSON.stringify({ started, todayIso, modes: MODES, results }, null, 2));
  }
}

writeFileSync(OUT, JSON.stringify({ started, finished: new Date().toISOString(), todayIso, modes: MODES, results }, null, 2));
console.log(`\nwritten ${OUT}`);
await sql.end();
