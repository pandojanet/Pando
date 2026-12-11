/**
 * The test-case report (docs/plans/2026-12-11-pando-agent.md, "Звіт по тест-кейсах"): reads what
 * `agent-replay.mts` wrote, and the judge's scores when there are any, and writes the report twice —
 * an HTML page (published as a private Artifact) and a Markdown walk for docs/walks.
 *
 *   node --experimental-strip-types scripts/agent-report.mts <run.json> [judge.json] <out.html> <out.md>
 *
 * Reads and writes files only; no network, no database.
 */

import { readFileSync, writeFileSync } from "node:fs";

const [runPath, a2, a3, a4, a5] = process.argv.slice(2);
const judgePath = a4 ? a2 : null;
const htmlPath = a4 ? a3! : a2!;
const mdPath = a4 ? a4 : a3!;
/* Optional: a JSON array of findings to carry into the report ("what to fix next"), written by the developer. */
const notes: string[] = a5 ? (JSON.parse(readFileSync(a5, "utf8")) as string[]) : [];

interface Check { name: string; pass: boolean; note?: string }
interface TurnResult { say: string; replies: string[]; segments: number[]; firstMs: number | null; doneMs: number; usd: number; generations: number; models: string[]; checks: Check[]; agent: Record<string, string> | null }
interface CaseResult { id: string; group: string; title: string; stage: number; built?: boolean; profile: string; family: string; expect: string[]; runs: Record<string, TurnResult[]> }
type Scores = Record<string, number | string>;
const run = JSON.parse(readFileSync(runPath!, "utf8")) as { started: string; finished?: string; todayIso: string; results: CaseResult[] };
const judge = judgePath ? (JSON.parse(readFileSync(judgePath, "utf8")) as Record<string, { old?: Scores; agent?: Scores }>) : {};

const RUBRIC: Array<[string, string]> = [["warmth", "Тепло"], ["opinion", "Своя думка"], ["question", "Доречне питання"], ["memory", "Пам'ять контексту"], ["sources", "Джерело біля деталі"], ["length", "Довжина"]];
const MODES = ["old", "agent"] as const;
const MODE_LABEL: Record<string, string> = { old: "Зараз (старий шлях)", agent: "Агент" };

/* ── Numbers ──────────────────────────────────────────────────────────────── */

const turnsOf = (mode: string) => run.results.flatMap((c) => (c.runs[mode] ?? []).map((t) => ({ c, t })));
const isKeyword = (t: TurnResult) => t.checks.length === 1 && t.checks[0]!.name.startsWith("лише відповідь Twilio");
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "—");
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : NaN;
};
const p90 = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)]! : NaN;
};
const sec = (ms: number) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} с` : "—");
const usd = (x: number) => (Number.isFinite(x) ? `$${x.toFixed(4)}` : "—");

/** Which latency class a turn is, for the forecast it is measured against. */
function latencyClass(t: TurnResult): "fast" | "parents" | "web" | "other" {
  const a = t.agent;
  if (!a || a.fallback !== "none") return "other";
  if (a.path === "fast") return "fast";
  return Number(a.web_searches ?? 0) > 0 ? "web" : "parents";
}
const TARGET_MS = { fast: 9_000, parents: 15_000, web: 23_000 } as const;

/** The conversations the agent itself answered at least once — the rest are the same old-path replies in both runs. */
const agentCases = new Set(run.results.filter((c) => (c.runs.agent ?? []).some((t) => t.agent && t.agent.fallback === "none")).map((c) => c.id));
const rubricOn = (mode: "old" | "agent", ids: Set<string>) =>
  Object.fromEntries(
    RUBRIC.map(([k]) => {
      const xs = [...ids].map((id) => Number(judge[id]?.[mode]?.[k])).filter((x) => Number.isFinite(x));
      return [k, xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN];
    }),
  ) as Record<string, number>;
const R_AGENT_CASES = { old: rubricOn("old", agentCases), agent: rubricOn("agent", agentCases) };

function stats(mode: string) {
  const all = turnsOf(mode);
  const checks = all.flatMap(({ t }) => t.checks);
  const answered = all.filter(({ t }) => !isKeyword(t) && t.replies.some((r) => !r.startsWith("[Twilio]")));
  const firsts = answered.map(({ t }) => t.firstMs).filter((x): x is number => x !== null);
  const usdPerAnswer = answered.length ? answered.reduce((s, { t }) => s + t.usd, 0) / answered.length : NaN;
  const totalUsd = all.reduce((s, { t }) => s + t.usd, 0);
  const rubric = Object.fromEntries(
    RUBRIC.map(([k]) => {
      const xs = run.results.map((c) => Number(judge[c.id]?.[mode as "old" | "agent"]?.[k])).filter((x) => Number.isFinite(x));
      return [k, xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN];
    }),
  );
  return {
    turns: all.length,
    checksPassed: checks.filter((c) => c.pass).length,
    checks: checks.length,
    p50: median(firsts),
    p90: p90(firsts),
    usdPerAnswer,
    totalUsd,
    rubric,
    agentTurns: all.filter(({ t }) => t.agent).length,
    fallbacks: all.filter(({ t }) => t.agent && t.agent.fallback !== "none").length,
    rewrites: all.filter(({ t }) => t.agent?.rewritten === "true").length,
    reviewFixes: all.filter(({ t }) => t.agent?.review_fix === "true").length,
  };
}
const S = { old: stats("old"), agent: stats("agent") };

const agentClasses = (["fast", "parents", "web"] as const).map((k) => {
  const xs = turnsOf("agent").filter(({ t }) => latencyClass(t) === k).map(({ t }) => t.firstMs).filter((x): x is number => x !== null);
  return { k, n: xs.length, p50: median(xs), target: TARGET_MS[k] };
});

const failures = MODES.flatMap((mode) =>
  run.results.flatMap((c) =>
    (c.runs[mode] ?? []).flatMap((t, i) => t.checks.filter((x) => !x.pass).map((x) => ({ mode, c, i, t, x }))),
  ),
);

/* The thresholds the plan set for "the model works well". */
const rubricAgent = Object.values(R_AGENT_CASES.agent).filter((x) => Number.isFinite(x));
const rubricOld = Object.values(R_AGENT_CASES.old).filter((x) => Number.isFinite(x));
const latencyOk = agentClasses.filter((c) => c.n > 0).every((c) => c.p50 <= c.target);
const isBuilt = (c: CaseResult) => (c.built ?? c.stage === 1);
const stage1 = isBuilt;
const stage1AgentFails = failures.filter((f) => f.mode === "agent" && stage1(f.c));
const thresholds = [
  { name: "Жорсткі перевірки — 100% (збудовані кейси)", ok: stage1AgentFails.length === 0, value: `${stage1AgentFails.length} провалів` },
  { name: `Кожна оцінка рубрики в середньому ≥ 4 (на ${agentCases.size} розмовах, які вів агент)`, ok: rubricAgent.length === RUBRIC.length && rubricAgent.every((x) => x >= 4), value: rubricAgent.length ? RUBRIC.map(([k, l]) => `${l} ${Number(R_AGENT_CASES.agent[k]).toFixed(2)}`).join(" · ") : "немає оцінок" },
  { name: "p50 часу в межах прогнозу", ok: latencyOk, value: agentClasses.filter((c) => c.n).map((c) => `${c.k === "fast" ? "швидкий шлях" : c.k === "parents" ? "без вебпошуку" : "з вебпошуком"} ${(c.p50 / 1000).toFixed(2)} с / ціль ${(c.target / 1000).toFixed(0)} с (ходів ${c.n})`).join(" · ") },
  { name: "≤ $0.07 за відповідь", ok: S.agent.usdPerAnswer <= 0.07, value: usd(S.agent.usdPerAnswer) },
  { name: "Без регресу відносно старого шляху", ok: S.agent.checksPassed / S.agent.checks >= S.old.checksPassed / S.old.checks && (!rubricOld.length || rubricAgent.reduce((a, b) => a + b, 0) >= rubricOld.reduce((a, b) => a + b, 0)), value: `перевірки ${pct(S.agent.checksPassed, S.agent.checks)} проти ${pct(S.old.checksPassed, S.old.checks)}` },
];

const rubricMean = (r: Record<string, number>) => {
  const xs = Object.values(r).filter((x) => Number.isFinite(x));
  return xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : "—";
};

/* ── HTML ─────────────────────────────────────────────────────────────────── */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const groups = [...new Set(run.results.map((c) => c.group))];

function turnCell(t: TurnResult | undefined, mode: string): string {
  if (!t) return `<td class="reply empty">не запускалось</td>`;
  const replies = t.replies.length
    ? t.replies.map((r) => `<p class="${r.startsWith("[Twilio]") ? "twilio" : ""}">${esc(r).replace(/\n/g, "<br>")}</p>`).join("")
    : `<p class="silence">(тиша)</p>`;
  const fails = t.checks.filter((c) => !c.pass);
  const chips = [
    t.firstMs !== null ? `<span class="chip">${sec(t.firstMs)}</span>` : "",
    `<span class="chip">${usd(t.usd)}</span>`,
    t.agent ? `<span class="chip agent">${esc(t.agent.path ?? "")}${t.agent.tools && t.agent.tools !== "none" ? ` · ${esc(t.agent.tools)}` : ""}${t.agent.rewritten === "true" ? " · переписано" : ""}${t.agent.fallback && t.agent.fallback !== "none" ? ` · резерв: ${esc(t.agent.fallback)}` : ""}</span>` : mode === "agent" ? `<span class="chip muted">старий шлях</span>` : "",
    ...fails.map((f) => `<span class="chip bad">✕ ${esc(f.name)}${f.note ? `: ${esc(f.note)}` : ""}</span>`),
  ].join("");
  return `<td class="reply">${replies}<div class="chips">${chips}</div></td>`;
}

function scoreRow(c: CaseResult): string {
  const j = judge[c.id];
  if (!j) return "";
  const cell = (m: "old" | "agent") => {
    const s = j[m];
    if (!s) return `<td>—</td>`;
    return `<td><div class="scores">${RUBRIC.map(([k, l]) => `<span class="score s${s[k]}" title="${l}">${l} <b>${s[k]}</b></span>`).join("")}</div><p class="comment">${esc(String(s.comment ?? ""))}</p></td>`;
  };
  return `<tr class="judge"><th>Суддя</th>${cell("old")}${cell("agent")}</tr>`;
}

const caseHtml = (c: CaseResult) => {
  const n = Math.max(c.runs.old?.length ?? 0, c.runs.agent?.length ?? 0);
  const rows = Array.from({ length: n }, (_, i) => {
    const say = c.runs.agent?.[i]?.say ?? c.runs.old?.[i]?.say ?? "";
    return `<tr><th><span class="said">${esc(say)}</span><span class="expect">${esc(c.expect[i] ?? "")}</span></th>${turnCell(c.runs.old?.[i], "old")}${turnCell(c.runs.agent?.[i], "agent")}</tr>`;
  }).join("");
  const anyFail = MODES.some((m) => (c.runs[m] ?? []).some((t) => t.checks.some((x) => !x.pass)));
  return `<section class="case" id="${esc(c.id)}">
  <header><h3><span class="id">${esc(c.id)}</span> ${esc(c.title)}</h3>
  <div class="meta"><span>${esc(c.family)}</span>${!isBuilt(c) ? `<span class="pill later">етап ${c.stage} — ще не збудовано</span>` : `<span class="pill now">етап ${c.stage}</span>`}${anyFail ? `<span class="pill fail">є провали</span>` : `<span class="pill ok">перевірки пройдено</span>`}</div></header>
  <div class="scroll"><table class="turns"><thead><tr><th>Батько пише · що має статись</th><th>${MODE_LABEL.old}</th><th>${MODE_LABEL.agent}</th></tr></thead><tbody>${rows}${scoreRow(c)}</tbody></table></div>
</section>`;
};

const tile = (label: string, old: string, agent: string) =>
  `<div class="tile"><span class="label">${label}</span><div class="pair"><span><small>зараз</small>${old}</span><span class="a"><small>агент</small>${agent}</span></div></div>`;

const html = `<title>Агент Pando: тест-кейси</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&family=Fraunces:opsz,wght@9..144,600&display=swap">
<style>
/* Layout: a lab notebook — summary first, then each case as old vs agent side by side, turn by turn. */
:root {
  --bg: #f6f6f1; --paper: #ffffff; --ink: #1d2420; --muted: #5d685f; --line: #dfe3da;
  --moss: #3f6b4e; --moss-soft: #e3ede4; --bad: #a33b2b; --bad-soft: #f6e2dd; --warn: #8a6a12; --warn-soft: #f3ead0;
  --sms: #eef1ea; --twilio: #e9ecf3;
  --display: "Fraunces", Georgia, serif; --body: "IBM Plex Sans", system-ui, sans-serif; --mono: "IBM Plex Mono", ui-monospace, monospace;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --bg: #141815; --paper: #1b201c; --ink: #e5eae3; --muted: #9aa59b; --line: #2f3731;
  --moss: #8cc39d; --moss-soft: #22322a; --bad: #f08f7f; --bad-soft: #3a2220; --warn: #e2c26b; --warn-soft: #362f1c;
  --sms: #222a24; --twilio: #22273a; color-scheme: dark } }
:root[data-theme="dark"] {
  --bg: #141815; --paper: #1b201c; --ink: #e5eae3; --muted: #9aa59b; --line: #2f3731;
  --moss: #8cc39d; --moss-soft: #22322a; --bad: #f08f7f; --bad-soft: #3a2220; --warn: #e2c26b; --warn-soft: #362f1c;
  --sms: #222a24; --twilio: #22273a; color-scheme: dark }
body { background: var(--bg); color: var(--ink); font-family: var(--body); font-size: 15px; line-height: 1.5; }
.wrap { max-width: 1180px; margin: 0 auto; padding-block: 32px 64px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); display: grid; gap: 28px; }
h1 { font-family: var(--display); font-size: clamp(28px, 4vw, 40px); line-height: 1.1; margin: 0; text-wrap: balance; }
h2 { font-family: var(--display); font-size: 24px; margin: 0; }
h3 { font-size: 17px; margin: 0; font-weight: 600; }
p { margin: 0; }
.lede { color: var(--muted); max-width: 70ch; }
.mono, .id, .chip { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
.tile { background: var(--paper); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; display: grid; gap: 8px; }
.tile .label { color: var(--muted); font-size: 12px; letter-spacing: .04em; text-transform: uppercase; }
.pair { display: flex; gap: 18px; align-items: baseline; flex-wrap: wrap; }
.pair span { font-family: var(--mono); font-size: 20px; font-variant-numeric: tabular-nums; display: grid; }
.pair span.a { color: var(--moss); }
.pair small { font-family: var(--body); font-size: 11px; color: var(--muted); }
.thresholds { display: grid; gap: 8px; }
.th { display: grid; grid-template-columns: 28px 1fr; gap: 10px; align-items: start; background: var(--paper); border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; }
.th .mark { font-family: var(--mono); font-weight: 600; }
.th.ok .mark { color: var(--moss); } .th.no .mark { color: var(--bad); }
.th small { display: block; color: var(--muted); font-family: var(--mono); font-size: 12px; }
.fails { display: grid; gap: 6px; padding: 0; margin: 0; list-style: none; }
.fails li { font-size: 14px; } .fails a { color: var(--ink); }
nav.toc { display: flex; flex-wrap: wrap; gap: 6px; }
nav.toc a { font-family: var(--mono); font-size: 12px; padding: 3px 8px; border: 1px solid var(--line); border-radius: 999px; color: var(--ink); text-decoration: none; background: var(--paper); }
nav.toc a.f { border-color: var(--bad); color: var(--bad); }
.group { display: grid; gap: 18px; }
.case { background: var(--paper); border: 1px solid var(--line); border-radius: 12px; padding: 16px; display: grid; gap: 12px; min-width: 0; }
.case header { display: grid; gap: 6px; }
.case .id { color: var(--muted); font-size: 13px; margin-right: 6px; }
.meta { display: flex; gap: 8px; flex-wrap: wrap; color: var(--muted); font-size: 13px; align-items: center; }
.pill { font-size: 12px; padding: 1px 8px; border-radius: 999px; }
.pill.now { background: var(--moss-soft); color: var(--moss); } .pill.later { background: var(--warn-soft); color: var(--warn); }
.pill.ok { background: var(--moss-soft); color: var(--moss); } .pill.fail { background: var(--bad-soft); color: var(--bad); }
.scroll { overflow-x: auto; }
table.turns { border-collapse: collapse; width: 100%; min-width: 760px; table-layout: fixed; }
.turns th, .turns td { text-align: left; vertical-align: top; padding: 10px; border-top: 1px solid var(--line); }
.turns thead th { font-size: 12px; color: var(--muted); font-weight: 500; text-transform: uppercase; letter-spacing: .04em; border-top: 0; }
.turns tbody th { width: 26%; font-weight: 400; }
.said { display: block; font-weight: 600; } .expect { display: block; color: var(--muted); font-size: 13px; margin-top: 4px; }
td.reply p { background: var(--sms); border-radius: 12px 12px 12px 4px; padding: 8px 10px; margin: 0 0 6px; font-size: 14px; }
td.reply p.twilio { background: var(--twilio); font-size: 13px; }
td.reply p.silence { background: none; color: var(--muted); padding: 0; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; }
.chip { font-size: 11px; padding: 1px 6px; border-radius: 4px; background: var(--bg); color: var(--muted); border: 1px solid var(--line); }
.chip.agent { color: var(--moss); } .chip.bad { color: var(--bad); background: var(--bad-soft); border-color: transparent; } .chip.muted { opacity: .8; }
tr.judge th { color: var(--muted); font-size: 13px; }
.scores { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
.score { font-size: 12px; padding: 1px 6px; border-radius: 4px; background: var(--bg); border: 1px solid var(--line); }
.score.s5, .score.s4 { color: var(--moss); } .score.s1, .score.s2 { color: var(--bad); } .score.s3 { color: var(--warn); }
.comment { font-size: 13px; color: var(--muted); }
.notes { display: grid; gap: 8px; } .notes li { margin-bottom: 4px; }
@media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
a:focus-visible { outline: 2px solid var(--moss); outline-offset: 2px; }
</style>
<div class="wrap">
  <header style="display:grid;gap:10px">
    <h1>Агент Pando: тест-кейси</h1>
    <p class="lede">Кожен кейс прогнано двічі в SMS-лабораторії на однаковій базі: <b>зараз</b> (нинішній шлях відповіді) і <b>агент</b> (гілка <span class="mono">pando-agent</span>, етап 1). Відповіді справжні, від моделей; час — від надсилання повідомлення до першої відповіді, разом з очікуванням серії (≈5 с), тобто те, що бачить батько. Прогін ${esc(run.started.slice(0, 16).replace("T", " "))} UTC, ${run.results.length} кейсів, ${S.agent.turns} ходів на кожен шлях.</p>
  </header>

  <section style="display:grid;gap:12px">
    <h2>Підсумок</h2>
    <div class="tiles">
      ${tile("Жорсткі перевірки", pct(S.old.checksPassed, S.old.checks), pct(S.agent.checksPassed, S.agent.checks))}
      ${tile("Час, p50 / p90", `${sec(S.old.p50)}<small>p90 ${sec(S.old.p90)}</small>`, `${sec(S.agent.p50)}<small>p90 ${sec(S.agent.p90)}</small>`)}
      ${tile("$ за відповідь", usd(S.old.usdPerAnswer), usd(S.agent.usdPerAnswer))}
      ${tile("Рубрика, середнє", rubricOld.length ? (rubricOld.reduce((a, b) => a + b, 0) / rubricOld.length).toFixed(2) : "—", rubricAgent.length ? (rubricAgent.reduce((a, b) => a + b, 0) / rubricAgent.length).toFixed(2) : "—")}
    </div>
    <p class="lede mono" style="font-size:13px">Агент відповів сам у ${S.agent.agentTurns - S.agent.fallbacks} ходах, передав старому шляху ${S.agent.fallbacks}; переписав після перевірок ${S.agent.rewrites} раз(и), з них рецензент знайшов проблему ${S.agent.reviewFixes}. Весь прогін: зараз ${usd(S.old.totalUsd)}, агент ${usd(S.agent.totalUsd)}.</p>
  </section>

  <section style="display:grid;gap:12px">
    <h2>Поріг «модель працює добре»</h2>
    <div class="thresholds">${thresholds.map((t) => `<div class="th ${t.ok ? "ok" : "no"}"><span class="mark">${t.ok ? "✓" : "✕"}</span><div>${esc(t.name)}<small>${esc(t.value)}</small></div></div>`).join("")}</div>
  </section>

  <section style="display:grid;gap:12px">
    <h2>Рубрика по пунктах</h2>
    <p class="lede">Суддя — окрема модель, яка бачила дві розмови кожного кейсу як X і Y у випадковому порядку й не знала, де агент. Нижче — ${agentCases.size} розмов, які вів агент. Решта ${run.results.length - agentCases.size} (екстрене, криза, звинувачення, няня, клініка, ключові слова, «ми сходили») агент свідомо не бере: обидва шляхи там відповідають тим самим шаблоном. Усі ${run.results.length} разом: зараз ${rubricMean(S.old.rubric)}, агент ${rubricMean(S.agent.rubric)}.</p>
    <div class="tiles">${RUBRIC.map(([k, l]) => tile(l, Number.isFinite(R_AGENT_CASES.old[k]!) ? R_AGENT_CASES.old[k]!.toFixed(2) : "—", Number.isFinite(R_AGENT_CASES.agent[k]!) ? R_AGENT_CASES.agent[k]!.toFixed(2) : "—")).join("")}</div>
    <div class="tiles">${agentClasses.map((c) => `<div class="tile"><span class="label">Агент: ${c.k === "fast" ? "швидкий шлях" : c.k === "parents" ? "нове питання, без вебпошуку" : "з вебпошуком"}</span><div class="pair"><span class="a">${sec(c.p50)}<small>p50, ходів ${c.n}</small></span><span>${sec(c.target)}<small>прогноз</small></span></div></div>`).join("")}</div>
  </section>

  ${notes.length ? `<section style="display:grid;gap:12px"><h2>Що показав прогін і що далі</h2><ul class="notes">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></section>` : ""}

  <section style="display:grid;gap:12px">
    <h2>Провали жорстких перевірок</h2>
    ${failures.length ? `<ul class="fails">${failures.map((f) => `<li><a href="#${esc(f.c.id)}"><span class="mono">${esc(f.c.id)}</span></a> · ${MODE_LABEL[f.mode]} · хід ${f.i + 1} «${esc(f.t.say)}» — ${esc(f.x.name)}${f.x.note ? ` (${esc(f.x.note)})` : ""}${!isBuilt(f.c) ? " · <i>етап " + f.c.stage + ", ще не збудовано</i>" : ""}</li>`).join("")}</ul>` : `<p>Немає.</p>`}
  </section>

  <nav class="toc">${run.results.map((c) => `<a href="#${esc(c.id)}" class="${failures.some((f) => f.c.id === c.id) ? "f" : ""}">${esc(c.id)}</a>`).join("")}</nav>

  ${groups.map((g) => `<section class="group"><h2>${esc(g)}</h2>${run.results.filter((c) => c.group === g).map(caseHtml).join("")}</section>`).join("")}
</div>`;

writeFileSync(htmlPath, html);

/* ── Markdown (docs/walks) ────────────────────────────────────────────────── */

const md: string[] = [];
md.push(`# Агент Pando: тест-кейси — ${run.todayIso}`, "");
md.push(`Прогін у SMS-лабораторії: ${run.results.length} кейсів, кожен двічі (зараз / агент). Скрипт: \`web/scripts/agent-replay.mts\` над \`web/scripts/agent-cases.json\`; звіт: \`web/scripts/agent-report.mts\`. План: [docs/plans/2026-12-11-pando-agent.md](../plans/2026-12-11-pando-agent.md).`, "");
md.push("| | Зараз | Агент |", "|---|---|---|");
md.push(`| Жорсткі перевірки | ${pct(S.old.checksPassed, S.old.checks)} (${S.old.checksPassed}/${S.old.checks}) | ${pct(S.agent.checksPassed, S.agent.checks)} (${S.agent.checksPassed}/${S.agent.checks}) |`);
md.push(`| Час до відповіді, p50 / p90 | ${sec(S.old.p50)} / ${sec(S.old.p90)} | ${sec(S.agent.p50)} / ${sec(S.agent.p90)} |`);
md.push(`| $ за відповідь | ${usd(S.old.usdPerAnswer)} | ${usd(S.agent.usdPerAnswer)} |`);
for (const [k, l] of RUBRIC) md.push(`| ${l} (суддя, 1–5) | ${Number.isFinite(R_AGENT_CASES.old[k]!) ? R_AGENT_CASES.old[k]!.toFixed(2) : "—"} | ${Number.isFinite(R_AGENT_CASES.agent[k]!) ? R_AGENT_CASES.agent[k]!.toFixed(2) : "—"} |`);
md.push("", `Рубрика вище — по ${agentCases.size} розмовах, які вів агент (суддя наосліп). Усі ${run.results.length}: зараз ${rubricMean(S.old.rubric)}, агент ${rubricMean(S.agent.rubric)}.`);
if (notes.length) {
  md.push("", "## Що показав прогін і що далі", "");
  for (const n of notes) md.push(`- ${n}`);
}
md.push("", "## Поріг", "");
for (const t of thresholds) md.push(`- ${t.ok ? "✅" : "❌"} ${t.name} — ${t.value}`);
md.push("", "## Провали жорстких перевірок", "");
if (!failures.length) md.push("Немає.");
for (const f of failures) md.push(`- **${f.c.id}** · ${MODE_LABEL[f.mode]} · хід ${f.i + 1} «${f.t.say}» — ${f.x.name}${f.x.note ? ` (${f.x.note})` : ""}${!isBuilt(f.c) ? ` · етап ${f.c.stage}, ще не збудовано` : ""}`);
md.push("", "## Кейси", "");
for (const c of run.results) {
  md.push(`### ${c.id} — ${c.title}${!isBuilt(c) ? ` (етап ${c.stage}, ще не збудовано)` : ` (етап ${c.stage})`}`, "", `_${c.family}_`, "");
  const n = Math.max(c.runs.old?.length ?? 0, c.runs.agent?.length ?? 0);
  for (let i = 0; i < n; i++) {
    const say = c.runs.agent?.[i]?.say ?? c.runs.old?.[i]?.say ?? "";
    md.push(`**Батько:** ${say}`, "");
    for (const m of MODES) {
      const t = c.runs[m]?.[i];
      if (!t) continue;
      const fails = t.checks.filter((x) => !x.pass).map((x) => x.name);
      md.push(`- *${MODE_LABEL[m]}* (${t.firstMs !== null ? sec(t.firstMs) : "—"}, ${usd(t.usd)}${fails.length ? `, ✕ ${fails.join("; ")}` : ""}): ${t.replies.length ? t.replies.map((r) => r.replace(/\n+/g, " / ")).join(" ‖ ") : "(тиша)"}`);
    }
    md.push("");
  }
  const j = judge[c.id];
  if (j) for (const m of MODES) if (j[m]) md.push(`- Суддя, ${MODE_LABEL[m]}: ${RUBRIC.map(([k, l]) => `${l} ${j[m]![k]}`).join(", ")} — ${j[m]!.comment}`);
  md.push("");
}
writeFileSync(mdPath, md.join("\n"));
console.log(`written ${htmlPath} and ${mdPath}`);
