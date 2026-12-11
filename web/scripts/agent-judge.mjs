/**
 * The blind judge's two file steps (docs/plans/2026-12-11-pando-agent.md, "Прогін звіту"). The judge itself
 * is a separate model run given `agent-judge-prompt.md`; these scripts call no model and read no key.
 *
 *   node scripts/agent-judge.mjs blind   <run.json> <transcripts.md> <map.json>
 *     each case's two conversations as X and Y, in a random order per case, so the judge cannot tell old from new;
 *   node scripts/agent-judge.mjs unblind <judge-blind.json> <map.json> <judge.json>
 *     the judge's X/Y scores back under "old" and "agent", for `agent-report.mts`.
 */
import { readFileSync, writeFileSync } from "node:fs";

const [cmd, a, b, c] = process.argv.slice(2);

if (cmd === "blind") {
  const run = JSON.parse(readFileSync(a, "utf8"));
  const map = {};
  const out = ["# Conversations to judge", "", "Each case has two conversations, X and Y, from two versions of the same SMS service. The order is random per case.", ""];
  for (const k of run.results) {
    map[k.id] = Math.random() < 0.5 ? { X: "agent", Y: "old" } : { X: "old", Y: "agent" };
    out.push(`## ${k.id} — ${k.title}`, `Family: ${k.family}`, "What good replies do, turn by turn:");
    k.expect.forEach((e, i) => out.push(`${i + 1}. "${(k.runs.agent ?? k.runs.old)[i]?.say ?? ""}" -> ${e}`));
    for (const label of ["X", "Y"]) {
      out.push("", `### Conversation ${label}`);
      for (const t of k.runs[map[k.id][label]] ?? []) {
        out.push(`Parent: ${t.say}`);
        if (!t.replies.length) out.push("Pando: (no reply)");
        for (const r of t.replies) out.push(`Pando: ${r.replace(/\n+/g, " / ")}`);
      }
    }
    out.push("", "---", "");
  }
  writeFileSync(b, out.join("\n"));
  writeFileSync(c, JSON.stringify(map, null, 2));
  console.log(`blinded ${Object.keys(map).length} cases`);
} else if (cmd === "unblind") {
  const judged = JSON.parse(readFileSync(a, "utf8"));
  const map = JSON.parse(readFileSync(b, "utf8"));
  const out = {};
  const missing = [];
  for (const id of Object.keys(map)) {
    if (!judged[id]) {
      missing.push(id);
      continue;
    }
    out[id] = {};
    for (const label of ["X", "Y"]) out[id][map[id][label]] = judged[id][label];
  }
  writeFileSync(c, JSON.stringify(out, null, 2));
  console.log(`unblinded ${Object.keys(out).length} cases${missing.length ? `, missing ${missing.join(" ")}` : ""}`);
} else {
  console.log("usage: agent-judge.mjs blind <run.json> <transcripts.md> <map.json> | unblind <judge-blind.json> <map.json> <judge.json>");
  process.exit(1);
}
