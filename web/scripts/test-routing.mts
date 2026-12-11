import { readFileSync } from "node:fs";
import type { HoldReason, RoutingInput } from "../lib/answer-routing.ts";

/**
 * M5.8 — what holds an answer back.
 *
 * Two layers are tested separately on purpose. The **pilot's blanket rule** holds
 * everything (strategy §19), and it is meant to come off one day; the **specific
 * rules** are what remain when it does. Testing only the blanket one would mean
 * discovering the specific ones are wrong on the day they start being the only
 * thing standing between a parent and an unread answer.
 *
 * So most of what follows checks that a rule fires **for the right reason** and
 * is marked `permanent` correctly — that flag is what says "this would still be
 * held with the pilot rule off".
 */

const r = (await import(`../lib/answer-routing.ts?v=${Date.now()}`)) as typeof import("../lib/answer-routing.ts");
const seg = (await import(`../lib/sms-segments.ts?v=${Date.now()}`)) as typeof import("../lib/sms-segments.ts");
const onb = (await import(`../lib/onboarding.ts?v=${Date.now()}`)) as typeof import("../lib/onboarding.ts");

let pass = 0;
let fail = 0;
const ok = (label: string, cond: boolean, detail = "") => {
  if (cond) {
    pass++;
    console.log(`  ok    ${label}`);
  } else {
    fail++;
    console.log(`  FAIL  ${label}${detail ? `  ${detail}` : ""}`);
  }
};

/** A solid, ordinary answer: two parent-backed records, nothing sensitive. */
const good = (over: Partial<RoutingInput> = {}): RoutingInput => ({
  sensitivity: "ordinary",
  caregiver_related: false,
  public_only: false,
  used: 3,
  next_step: "none",
  ...over,
});
const route = (over: Partial<RoutingInput> = {}) => r.routeAnswer(good(over));

console.log("\n=== only what needs a person waits for one ===");
/* The blanket rule came off on 8 Sep (the client: only sensitive messages go
   to the admin). These are the checks that the automation is exactly as wide
   as it was meant to be and no wider. */
ok(
  "the blanket rule is off",
  r.PILOT_HOLD_EVERYTHING === false,
  "and turning it back on is the response to a bad answer reaching a parent",
);
ok(
  "a solid ordinary answer goes out by itself",
  route().hold === false,
);
/**
 * ⚠ These three asserted the opposite until 14 Sep, and why they were inverted
 * rather than deleted is the finding: the condition they described is **the
 * same expression** that offers a Network Check, so holding on it meant M7's
 * automatic entry could never fire without an admin first releasing the answer
 * that carries the offer.
 */
ok(
  "a thin answer goes out by itself — one parent behind it is still an answer",
  route({ used: 1 }).hold === false && route({ used: 1 }).reason === "not_held",
  "it is an unhelpful answer, and the honest alternative to it was silence",
);
ok(
  "so does one with no parent behind it at all",
  route({ public_only: true }).hold === false,
  "the label says Public/general information, so it cannot pose as a parent",
);
ok(
  "and the two move together, because they are one set",
  route({ public_only: true, used: 0 }).hold === false,
  "composeAnswer offers a blast on publicOnly || parentUsed < 2 — the same test",
);

console.log("\n=== the rules that will still hold when the blanket comes off ===");
for (const sensitivity of ["high_stakes", "peer_support", "named_allegation"] as const) {
  const v = route({ sensitivity });
  ok(`${sensitivity} is held`, v.hold && v.reason === "sensitive");
  ok(`${sensitivity} is held permanently`, v.permanent === true);
}
ok(
  "a caregiver answer is held permanently",
  (() => {
    const v = route({ caregiver_related: true });
    return v.hold && v.reason === "caregiver" && v.permanent;
  })(),
  "§19: everything caregiver-related keeps human eyes permanently",
);
ok(
  "and the generator asking for a person is permanent too",
  (() => {
    const v = route({ next_step: "human_review" });
    return v.hold && v.reason === "generator_asked" && v.permanent;
  })(),
);

console.log("\n=== the specific reason beats the blanket one ===");
ok(
  "sensitive is reported as sensitive, not as pilot_review_all",
  route({ sensitivity: "high_stakes" }).reason === "sensitive",
  "the reviewer's first question is why this one is here",
);
ok(
  "caregiver likewise",
  route({ caregiver_related: true }).reason === "caregiver",
);
ok(
  "a thin answer has no reason to report, because it is not held",
  route({ used: 1 }).reason === "not_held",
);

console.log("\n=== order: the costlier mistake is checked first ===");
ok(
  "sensitive beats caregiver when both are true",
  route({ sensitivity: "named_allegation", caregiver_related: true }).reason === "sensitive",
  "a claim about a named person is owed silence, which is stricter than review",
);
ok(
  "a caregiver answer is still held even when it is thin",
  route({ caregiver_related: true, public_only: true, used: 0 }).reason === "caregiver",
  "dropping the thin holds must not drop the permanent one underneath them",
);
ok(
  "and a sensitive one likewise",
  route({ sensitivity: "high_stakes", used: 0 }).reason === "sensitive",
);

console.log("\n=== the two reasons stay readable for the rows that carry them ===");
/**
 * Nothing produces these any more, and they must not be deleted from the union:
 * answers written before 14 Sep carry them and `labels.ts` renders them, so
 * removing the values breaks the admin on its own history.
 */
for (const reason of ["public_only", "low_evidence"] as const) {
  const kept: HoldReason = reason;
  ok(`${reason} is still a hold reason an old row can carry`, kept === reason);
}
ok(
  "and nothing routes to either of them today",
  route({ public_only: true, used: 0 }).reason === "not_held",
);

console.log("\n=== the caregiver word scan is generous on purpose ===");
for (const text of [
  "our nanny loved it",
  "a great babysitter for date nights",
  "we used an au pair that year",
  "night nurse for the first six weeks",
  "the nanny share fell through",
  "ask their childminder",
]) {
  ok(`"${text.slice(0, 28)}…" is caught`, r.mentionsCaregiver(text));
}
ok(
  "an ordinary class answer is not",
  !r.mentionsCaregiver("Toddler Tunes on Lake — the 9am is calmer"),
);
ok(
  "and the asymmetry is the argument",
  r.mentionsCaregiver("NANNY") && !r.mentionsCaregiver("nan bread"),
  "a false positive costs one extra read; a miss costs a caregiver named to a parent unchecked",
);

console.log("\n=== what the parent hears while a person reads it ===");
{
  /* Every answer is held in the pilot, and until 4 Sep nothing said so: a
     parent texted a question and got silence until an admin opened the queue.
     On a stranger's first message that is indistinguishable from a dead
     number, which is the one thing 5.9 exists to prevent. */
  ok("it names a person rather than a system", r.HELD_ACK.includes("Someone at Pando"));
  ok(
    "and promises no time",
    !/shortly|soon|minutes|hour/i.test(r.HELD_ACK),
    "nobody can keep one during a pilot worked by hand",
  );
  ok(
    "the clarifying question rides along when there is one",
    r.heldReply("How old is your child?").endsWith("How old is your child?"),
  );
  ok("and nothing is appended when there is not", r.heldReply(null) === r.HELD_ACK);

  /* One character outside GSM-7 cuts the budget from 160 to 70, so the
     acknowledgement is written inside it deliberately. `sms-segments.ts` is
     the measurement; these two are what keep it true. */
  ok(
    "written in GSM-7, so it costs one segment on its own",
    seg.planSegments(r.HELD_ACK).encoding === "gsm7" &&
      seg.planSegments(r.HELD_ACK).segments === 1,
    JSON.stringify(seg.planSegments(r.HELD_ACK)),
  );
  ok(
    "and two with the age question, not three",
    seg.planSegments(r.heldReply(onb.CLARIFYING_COPY.child_age)).segments === 2,
    "an em dash in that question used to make it three",
  );
}

console.log("\n=== 9 Sep: a message that is not a question is answered, not ignored ===");
{
  /**
   * The 7 Sep review's first gap. `unclear` and a mid-exchange `chitchat` were
   * closed on 8 Sep; a **cold** `chitchat` and **any** free-form `contribute`
   * still fell off the end of `handleInboundMessage` in silence — verified live
   * against the built app on 9 Sep, with *"we loved Little Gym"* producing no
   * reply, no queued answer and no pending question.
   */
  const r = (await import(
    `../lib/replies.ts?v=${Date.now()}`
  )) as typeof import("../lib/replies.ts");
  const s = (await import(
    `../lib/sms-segments.ts?v=${Date.now()}`
  )) as typeof import("../lib/sms-segments.ts");

  /* The small-talk reply is the automatic reply to a text opt-in, so it carries
     "Msg & data rates may apply" for the carriers (10 Nov) and is two segments. */
  for (const [name, text, segments] of [
    ["the share invite", r.SHARE_INVITE, 1],
    ["the small-talk reply", r.SMALL_TALK, 2],
    ["the opener reply", r.OPENER_REPLY, 1],
    ["the Ask acknowledgement", r.ASK_STARTED, 1],
    ["the Ask failure reply", r.ASK_NOT_STARTED, 1],
    ["the still-good acknowledgement", r.PING_STILL_GOOD, 1],
    ["the withdrawal acknowledgement", r.PING_NO_LONGER, 1],
    ["the helped-yes acknowledgement", r.HELPED_YES, 1],
    ["the helped-no acknowledgement", r.HELPED_NO, 1],
    ["the Ask-reply acknowledgement", r.BLAST_REPLY_THANKS, 1],
  ] as const) {
    const plan = s.planSegments(text);
    ok(
      `${name} is GSM-7`,
      plan.encoding === "gsm7",
      plan.offenders?.join("") ?? "",
    );
    ok(
      `${name} is ${segments === 1 ? "one segment" : `${segments} segments`}`,
      plan.segments === segments,
      `${text.length} chars, ${plan.segments} segments`,
    );
    ok(
      `${name} ends with the compliance line, like every other reply`,
      /Reply STOP to opt out, HELP for help\.$/.test(text),
    );
  }
  /* 22 Oct: it pointed at pando.is/share, which the seed gate bounces to the
     home page for a parent who never held an invite link — so it now names the
     SMS capture's own start word, checked against the reader that accepts it. */
  const cap = (await import(`../lib/capture.ts?v=${Date.now()}`)) as typeof import("../lib/capture.ts");
  const startWord = /\btext ([A-Z]+)\b/.exec(r.SHARE_INVITE)?.[1] ?? "";
  ok(
    "the share invite names a word that really starts the SMS capture",
    startWord !== "" && cap.isCaptureStart(startWord),
    r.SHARE_INVITE,
  );
  ok(
    "and sends a texting parent to no gated page, and never to /caregiver",
    !/pando\.is\/(share|profile|done)\b/.test(r.SHARE_INVITE) && !r.SHARE_INVITE.includes("/caregiver"),
    "sending a nominating parent to the caregiver's own sign-up is the wrong flow",
  );
  ok(
    "the Ask acknowledgement does not promise to pass on what parents say",
    !/what they say/i.test(r.ASK_STARTED),
    "an Ask nobody answers expires without a text, and a person reads every reply first",
  );
  /**
   * M7's automatic entry, wired 14 Sep. The reply a parent gets for saying yes
   * to *"Want me to ask a few nearby parents for more?"*.
   *
   * It **promises no time**, for the same reason `heldReply` does not: an Ask
   * runs on a window the parent cannot see and an admin still presses Send, so
   * any number here is one nobody can keep.
   */
  ok(
    "the Ask acknowledgement says what will happen and promises no time",
    !/\b(minute|hour|today|shortly|soon)\b/i.test(r.ASK_STARTED),
    r.ASK_STARTED,
  );
  ok(
    "and it never says what an Ask costs",
    !r.ASK_STARTED.includes("$"),
    "payment is off for the pilot, and the price is not this message's to state",
  );
  ok(
    "the four yes/no acknowledgements ask nothing back",
    [r.PING_STILL_GOOD, r.PING_NO_LONGER, r.HELPED_YES, r.HELPED_NO, r.BLAST_REPLY_THANKS].every((t) => !t.includes("?")),
  );
  ok(
    "and the helped one does not promise the contributors a thank-you a job has to send",
    !/thank (them|the parents|everyone)|let (them|the parents) know/i.test(r.HELPED_YES),
    r.HELPED_YES,
  );
  ok(
    "and the opener reply asks no question either",
    !r.OPENER_REPLY.includes("?"),
    "a question here would make the next message ambiguous",
  );
  ok(
    "and small talk asks no question of its own",
    !r.SMALL_TALK.includes("?"),
    "5.4 owns onboarding; a second question here makes the next reply ambiguous",
  );
}

console.log("\n=== a sensitive question over SMS gets what the web D1 flow gives (25 Sep) ===");
{
  /* Walked over the relay: a fever of 104 was told Pando was putting together
     an answer "from local parents". These are the replies that replace it. */
  /* The local lines are the market's since 27 Oct (lib/markets.ts); the pilot's are checked here. */
  const mk = (await import(`../lib/markets.ts?v=${Date.now()}`)) as typeof import("../lib/markets.ts");
  const crisis = mk.marketConfig().crisis;
  const HIGH = r.highStakesReply(crisis);
  const ALLEGATION = r.allegationReply(crisis);
  /* 3 Nov: two more, picked from the parent's words. */
  const dm = (await import(`../lib/demand.ts?v=${Date.now()}`)) as typeof import("../lib/demand.ts");
  const reply = (said: string) => r.highStakesReply(crisis, dm.highStakesKind(said));
  const URGENT = reply("my 2 year old swallowed a battery and is drooling");
  const MONEY = reply("should we put the money in college savings or pay off debt?");
  for (const [name, text] of [
    ["the health, legal or safety reply", HIGH],
    ["the urgent reply", URGENT],
    ["the money reply", MONEY],
    ["the claim-about-a-person reply", ALLEGATION],
  ] as const) {
    const plan = seg.planSegments(text);
    ok(`${name} is GSM-7`, plan.encoding === "gsm7", plan.offenders?.join("") ?? "");
    ok(`${name} never promises parents' experience`, !/local parents|from parents/i.test(text), text);
    ok(`${name} asks nothing back`, !text.includes("?"), text);
  }
  ok(
    "the high-stakes reply carries the same four resources as the web panel",
    ["911", "211", "988", "1-800-433-6251"].every((n) => HIGH.includes(n)),
  );
  ok(
    "what cannot wait says now and gives Poison Control",
    URGENT.includes("911") && URGENT.includes("1-800-222-1222") && /right now/.test(URGENT) && !URGENT.includes("today"),
    URGENT,
  );
  ok(
    "a money decision gets a licensed professional, not 988 or a pediatrician",
    /financial or tax advisor/.test(MONEY) && !/988|211|pediatrician/.test(MONEY),
    MONEY,
  );
  ok(
    "a gas smell is urgent; a seizure history and a money worry about medication are not",
    reply("I think I smell gas in the kitchen") === URGENT &&
      reply("he has had seizures before, is swimming safe?") !== URGENT &&
      reply("we can't afford his asthma medication, any loans?") !== MONEY,
  );
  /* 13 Nov, a parent-eyes review: a fever was sent 988 and a legal aid number. */
  const MEDICAL = reply("my son has had a fever for 3 days, what should I do?");
  const LEGAL = reply("how do I get a custody lawyer?");
  ok("a child's health gets the pediatrician and 911, never 988 or the legal line",
    /pediatrician/.test(MEDICAL) && MEDICAL.includes("911") && !/988|1-800-433-6251|211/.test(MEDICAL) && /can't give medical advice/.test(MEDICAL), MEDICAL);
  ok("a legal question gets the legal line and 911, never 988 or a pediatrician",
    LEGAL.includes("1-800-433-6251") && LEGAL.includes("911") && !/988|pediatrician/.test(LEGAL), LEGAL);
  ok("words of risk keep the general reply, 988 in it",
    reply("my partner hit me, is it safe to stay?") === HIGH && reply("my kid is sick and I'm scared he will hurt himself") === HIGH);
  for (const [name, text] of [["the health reply", MEDICAL], ["the legal reply", LEGAL]] as const) {
    ok(`${name} is GSM-7 and asks nothing back`, seg.planSegments(text).encoding === "gsm7" && !text.includes("?"), text);
  }
  ok(
    "another market's lines replace the pilot's, word for word otherwise",
    r.highStakesReply({ ...crisis, legalHelp: { name: "X", phone: "1-800-000-0000" } }) === HIGH.replace("1-800-433-6251", "1-800-000-0000")
      && r.allegationReply({ ...crisis, childProtection: { name: "Cook County DCFS", phone: "1-800-252-2873" } }).includes("Cook County DCFS at 1-800-252-2873."),
  );
  ok(
    "the allegation reply carries no resource list, only the number for a child at risk",
    !/988|211|433-6251/.test(ALLEGATION) && ALLEGATION.includes("LA County child protection at 1-800-540-4000."),
  );
  const src = readFileSync(new URL("../lib/server/inbound.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  /* 26 Oct, the chat lab: a never-asked parent's bare "3" was read as answer_blast and told to text ADD. */
  ok(
    "an answer_blast reading is a contribution only for somebody sent an Ask lately",
    /reading\.intent === "answer_blast" && \(await askedRecently\(from\)\)/.test(src),
  );
  ok(
    "inbound sends them instead of the held reply, and flags the answer",
    src.includes("highStakesReply(marketConfig(marketOf(person)).crisis, highStakesKind(body))") && src.includes("allegationReply(marketConfig(marketOf(person)).crisis)") && /reason: urgent === "high_stakes" \? "high_stakes_demand" : "named_allegation"/.test(src),
  );
  ok(
    "and asks no clarifying question under one",
    /const clarifier =\s+asking && !urgent/.test(src),
  );
  /* 26 Oct, the SMS lab: "I want to make a deep research against these top 5
     schools", sent while "How old are your kids?" was open, was stored as a
     child aged 5 and the request dropped. A longer reply is read first, told
     what Pando asked; a new request is not an answer. */
  ok(
    "a longer reply to a clarifying question is read before it is stored, and a new request is not an answer",
    /const longReply = body\.trim\(\)\.split\(\/\\s\+\/\)\.length > 3;/.test(src) &&
      /askedThem: open && pending \? CLARIFYING_COPY\[pending\] : null/.test(src) &&
      /if \(question && !newRequest && isClarifyingAnswer\(body\) && ageReads\)/.test(src),
  );
  ok(
    "ages or an area said without being asked are offered to that question's parser, never a first name",
    /unasked === "neighborhood" \|\| \(unasked === "child_age" && saysAChild\) \? unasked : null;/.test(src) &&
      /const question = open && pending \? \(aQuestion \? null : pending\) : volunteered;/.test(src),
  );
  ok(
    "and that reading is reused, so the message costs one model call",
    /const reading = early && early\.intent !== "answer_blast" && !attached\.attached \? early : await classifyIntent/.test(src),
  );
  ok(
    "the clarifier never asks what the question itself just said (an age, a place)",
    /nextAsked === "child_age" && bandsInQuestion\(body\)\.length > 0/.test(src) &&
      /nextAsked === "neighborhood" && placePhraseIn\(body\) !== null/.test(src) &&
      /pendingAsked !== nextAsked && !saidHere/.test(src),
  );
  /* 26 Oct, the SMS lab: "any good fencing classes…?" from a parent holding a swim Ask was filed as her answer. */
  ok(
    "a question-shaped message inside an Ask window is read by the classifier, told the other parent's question",
    src.includes("othersQuestion: question,") &&
      /if \(ownRequestNotAnAnswer\(text, question, \(t\) => focusInQuestion\(t, list\)\)\) return true;/.test(src) &&
      /* 6 Nov: no model is an answer; a model under its floor is the unsure case, the parent's own. */
      src.includes("if (!isIntentConfigured()) return false;") &&
      src.includes('return !(reading.source === "model" && reading.intent === "answer_blast" && reading.confidence >= 0.8);'),
  );
  /* 28 Oct audit: "any good toddler gymnastics classes?" from a swim-Ask recipient came back answer_blast at 0.6. */
  ok(
    "a question-shaped message is the parent's own unless the model reads answer_blast at 0.8 or more",
    /return !\(reading\.source === "model" && reading\.intent === "answer_blast" && reading\.confidence >= 0\.8\);/.test(src),
  );
  /* 27 Oct: the handler is a list of steps, and their order is the product's precedence (the comment above handleInboundMessageUntraced explains each place). */
  {
    const main = src.slice(src.indexOf("async function handleInboundMessageUntraced("), src.indexOf("const HANDLED = Symbol("));
    const order = ["await keywordStep(", "await ensureInboundPerson(", "await mediaNoteStep(", "await mediaReplyStep(", "await digestStep(", "await settingsStep(", "await captureStep(", "await attachStep(", "await repliesStep(", "await clarifyStep(", "await openQuestionStep(", "await routeStep("];
    const at = order.map((call) => main.indexOf(call));
    ok("the steps run in their fixed order: keywords, who it is, a voice note or picture and its read-back (3 Nov), settings, capture, an Ask, a ping, a clarification, an open exchange, the answer",
      at.every((i) => i > 0) && at.every((i, n) => n === 0 || i > at[n - 1]), order.filter((_, n) => at[n] <= 0).join(", "));
    /* The keyword step ends it in a block since 4 Nov: media sent with a keyword is deleted first.
       Seven since 6 Nov: an Ask declined in words ends it at the attach step.
       Eight since 11 Nov: a reply to the digest (a pick, a reminder yes/no, a feedback button). */
    ok("a step that answered ends the turn",
      (main.match(/=== HANDLED\) return;/g) ?? []).length === 8 &&
        /keywordStep\(\{ from, body, keyword \}\)\) === HANDLED\) \{[\s\S]{0,200}?return;\s+\}/.test(main));
  }
  /* 26 Oct, the SMS lab: a question after STOP went through the whole pipeline. */
  {
    /* Since 27 Oct the check lives in `keywordStep`, which the handler runs before it looks the sender up. */
    const step = src.slice(src.indexOf("async function keywordStep("), src.indexOf("async function settingsStep("));
    const gate = step.indexOf("if (await isOptedOut(from)) {");
    const main = src.slice(src.indexOf("async function handleInboundMessageUntraced("), src.indexOf("const HANDLED = Symbol("));
    ok(
      "an opted-out sender is recorded and not answered, after the keywords and DELETE, before anything is built",
      gate > 0 && gate > step.indexOf("if (isDeleteRequest(body)) {") &&
        main.indexOf("await keywordStep(") > 0 && main.indexOf("await keywordStep(") < main.indexOf("const person = await ensureInboundPerson({ phone: from });"),
    );
  }
  /* 26 Oct, the SMS lab: a ping's YES or a saved age was still classified, then discarded. */
  ok(
    "a message a step above already answered is not sent to the model",
    src.indexOf("if (answeredSomething || clarified) return;") > 0 &&
      src.indexOf("if (answeredSomething || clarified) return;") < src.indexOf("const reading = early && "),
  );
  /* 26 Oct review: the verdict, next step and offers were read off the headroom
     draft while the full-budget draft was sent — `offer_blast` stored beside a
     text with no offer. Each draft is planned on its own; the sent one's plan is used. */
  ok(
    "an answer's verdict, next step and offers come from the draft that is sent",
    src.includes("await planFor(composedFull)") &&
      /const \{ draft: sent, verdict, offerDeepEligible, nextStep, lead, introOthers, offerIntroEligible \} = plan;/.test(src) &&
      /answerText = voiced \?\? \(heardLine \? `\$\{heardLine\}\\n\$\{plan\.draftText\}` : plan\.draftText\)/.test(src) &&
      /labels: sent\.labels,\s+publicOnly: sent\.public_only,[\s\S]{0,80}shareIds: sent\.used_ids/.test(src) &&
      !/next_step: composed\.next_step,\s+\}\);/.test(src),
  );
  /* The second recording: the model read an allegation as an offer, and the
     parent was asked for "ages, cost, whether you'd recommend it". */
  const nonQuestion = src.indexOf("const unreadable =");
  /* 28 Oct audit: an offer the rules find ordinary is not escalated on the model's flag alone. 12 Dec: nor a
     reply inside a conversation the agent answered with care (`carried`) — the rules still decide first. */
  const guard = src.lastIndexOf(
    '(reading.intent === "contribute" || carried) && ruled === "ordinary" ? ruled : escalateSensitivity(ruled, reading.sensitive)',
    nonQuestion,
  );
  ok(
    "the words are read before a non-question is answered as an offer or small talk",
    guard > 0 && guard < nonQuestion && src.indexOf("SHARE_INVITE : thanks ? THANKS_REPLY : SMALL_TALK") > nonQuestion,
  );
}

console.log("\n=== a place asked about by name, and a follow-up (5 Nov, the SMS lab) ===");
{
  const src = readFileSync(new URL("../lib/server/inbound.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  ok("a named record is found anywhere in the market, unless the place is one the market does not hold",
    src.includes("namedAnywhere: place.near === null || place.near.length > 0,"));
  ok("the web's verdict never drops the place the question names",
    src.includes(`publicVerdicts[i] !== "mismatch" || mentionsName(body, f.name)`));
  ok("and the named place is the first public line", src.includes("publicSlots(retrieved.shares.length + retrieved.caregivers.length, publicInfo, body, retrieved.shares[0]?.name ?? null)"));
  /* 19 Nov: the parents' lead is looked up on its own page, and its line comes right after the named place. */
  ok("the ordinary search looks up the record the answer leads on, never a tip",
    src.includes('retrieved.shares[0] && retrieved.shares[0].kind !== "tip"') && src.includes("{ enrich: [retrieved.shares[0].name] }"));
  ok("and its own page goes first among the web's lines when it said something",
    src.includes("(lead !== null && Boolean(f.detail) && sameName(f.name, lead))"));
  const ws = readFileSync(new URL("../lib/server/web-search.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  ok("one page read, only when there is a parents' place to look up", /\.\.\.\(lookingUp\s*\?\s*\[\{ type: FETCH_TOOL, name: "web_fetch" as const, max_uses: 1/.test(ws) && ws.includes('const FETCH_TOOL = "web_fetch_20250910"'));
  ok("a record the last answer gave is ranked after new ones and not quoted again",
    src.includes("rank: mentionsName(body, share.name) ? -1 : sentJustNow(share.name) ? 1000 + i : i,") &&
      src.includes("notes: sentJustNow(share.name) ? undefined : {"));
  ok("beside a question about one place, it is left out", src.includes("!(namesAPlace && sentJustNow(share.name))"));
  ok("'already sent' is judged by what the parent wrote, not the rewrite that names the record (13 Nov)",
    src.includes("!mentionsName(input.said ?? body, name)"));
  ok("no deep dive offered after a question about one place", src.includes("!namesAPlace &&\n      deepDiveWorthOffering"));
  ok("a follow-up carries the last answer, what they said and the heard line",
    src.includes("lastAnswer: rewritten && exchange && !exchange.held ? exchange.answer : null,") &&
      src.includes("said: rewritten ? body : null,") && src.includes("heard: rewritten ? reading.heard ?? null : null,"));
  ok("a deep dive's records are judged as an answer's are: no mismatch is compared (6 Nov)",
    src.includes("const judged = !wantsCare\n    ? applyFit(") && !src.includes("const judged = !wantsCare && !input.deep"));
  ok("words with no age or place left open are not glued onto a question of its own (6 Nov)",
    src.includes("(text) => bandsInQuestion(text).length > 0 || placePhraseIn(text) !== null,"));
  ok("a decline in words to an open Ask is a PASS: the seat freed, a short thanks, nothing to review (6 Nov)",
    src.includes("if (person && declinesToAnswer(body) && (await openAskQuestion(from))) {") &&
      src.includes("const passed = await recordPass({ phone: from });") && src.includes("body: BLAST_DECLINE_THANKS,") &&
      src.includes("if (afterAttach === HANDLED) return;"));
  ok("an Ask reply is split sentence by sentence as well as line by line (6 Nov)",
    src.includes(".flatMap((l) => l.split(/(?<=[?!.])\\s+(?=[A-Za-z])/))"));
  ok("a recommendation offered in words starts the questions at once, by the same helper ADD uses (6 Nov)",
    src.includes(`if (reading.intent === "contribute" && person && !person.created && (await beginCapture(from, person.person_id, body))) {`) &&
      src.includes("if (isCaptureStart(body) && (await beginCapture(from, person.person_id))) return HANDLED;") &&
      src.indexOf("await beginCapture(from, person.person_id, body))) {") < src.indexOf("const sharing ="));
  /* 13 Nov, a parent-eyes review: the piano teacher. */
  ok("after a held health question, a request whose own rewrite carries nothing sensitive is its own question (13 Nov)",
    src.includes('(exchange.held === "sensitive" && !!reading.standalone && classifyDemand(reading.standalone, null) === "ordinary")'));
  ok("a capture question unanswered after being asked twice lets go, and the message is handled as itself (13 Nov)",
    src.includes("if ((await repeatsOfLastOutbound(person.person_id, `capture_${capture.step}`)) >= 2) {") && src.includes('console.info("[sms:inbound] capture let go"'));
  ok("on the kind and name questions a sentence's leading name is read for a person (13 Nov)",
    src.includes('(capture?.step === "name" && capture.answers.kind !== "doctor") || capture?.step === "kind"') && src.includes("? leading(body)") && src.includes("looksLikePerson(text.split("));
  ok("a held follow-up's reply is the kind of the question it follows (13 Nov)", src.includes("highStakesKind(input.heldAbout ? `${input.heldAbout} ${body}` : body)") && src.includes("...(exchange?.held === \"sensitive\" ? { heldAbout: exchange.question } : {}),"));
  ok("the kind a sentence says is not asked again, and a person's name on the kind question goes to the careful form",
    src.includes("const kind = kindIn(said);") && src.includes('|| capture?.step === "kind"'));
  ok("the heard line goes first only when the warm rewrite did not run, and only within the budget",
    src.includes("const heardLine = !voiced && input.heard && plan.draftText.length + input.heard.length + 1 <= SMS_BUDGET ? input.heard : null;"));
}

console.log(`\n  ${pass} checks passed${fail > 0 ? `, ${fail} FAILED` : ""}.\n`);
process.exit(fail > 0 ? 1 : 0);
