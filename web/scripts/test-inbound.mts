import { createHmac } from "node:crypto";

/**
 * M13.2 + M12.3/12.4 — the inbound webhook's two guards.
 *
 * The webhook URL is public, and everything behind it acts on what the request
 * says: a forged POST could opt somebody out, opt somebody back in after they
 * asked to stop, or write a fake reply that raises a contributor's response rate
 * and keeps Pando texting them. So **most of what follows asserts a refusal**.
 *
 * The keyword half is the other guard, and its failure mode is quieter: a
 * substring match would silence a parent who wrote "I'll stop asking", and a
 * classifier that saw STOP at all would eventually read it as conversation. Both
 * are tested here rather than left to the route.
 */

const sig = (await import(`../lib/twilio-signature.ts?v=${Date.now()}`)) as typeof import("../lib/twilio-signature.ts");
const tpl = (await import(`../lib/sms-templates.ts?v=${Date.now()}`)) as typeof import("../lib/sms-templates.ts");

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

const TOKEN = "test-auth-token-not-a-real-one";
const BASE = "https://pando.is";
const PATH = "/api/sms/inbound";


const params = { From: "+16265550143", To: "+13105551234", Body: "STOP", MessageSid: "SM123" };
const signFor = (p: Record<string, string>, url = BASE + PATH, token = TOKEN) =>
  createHmac("sha1", token).update(sig.signaturePayload(url, p), "utf8").digest("base64");

console.log("\n=== the payload Twilio signs ===");
ok(
  "URL first, then keys sorted, then key and value run together",
  sig.signaturePayload("https://x/y", { b: "2", a: "1" }) === "https://x/ya1b2",
  `got ${sig.signaturePayload("https://x/y", { b: "2", a: "1" })}`,
);
ok(
  "the order of the object does not change the payload",
  sig.signaturePayload("https://x/y", { a: "1", b: "2" }) ===
    sig.signaturePayload("https://x/y", { b: "2", a: "1" }),
);
ok(
  "an empty value still contributes its key",
  sig.signaturePayload("https://x/y", { a: "" }) === "https://x/ya",
);

console.log("\n=== a genuine request is accepted ===");
ok(
  "a correct signature verifies",
  sig.verifySignature(BASE + PATH, params, signFor(params), TOKEN).ok,
);

console.log("\n=== and every forgery is refused ===");
ok(
  "no signature at all",
  (() => {
    const r = sig.verifySignature(BASE + PATH, params, null, TOKEN);
    return !r.ok && r.reason === "missing_signature";
  })(),
);
ok("an empty signature", !sig.verifySignature(BASE + PATH, params, "", TOKEN).ok);
ok("a signature for different params", !sig.verifySignature(BASE + PATH, { ...params, Body: "START" }, signFor(params), TOKEN).ok,
   "this is the attack that matters: re-signing somebody else's STOP as a START");
ok(
  "a signature made with the wrong token",
  !sig.verifySignature(BASE + PATH, params, signFor(params, BASE + PATH, "wrong-token"), TOKEN).ok,
);
ok(
  "a signature for a different URL",
  !sig.verifySignature(BASE + PATH, params, signFor(params, "https://evil.example" + PATH), TOKEN).ok,
  "the URL comes from configuration, never from a header an attacker sets",
);
ok(
  "a signature for a different path on the same host",
  !sig.verifySignature(BASE + PATH, params, signFor(params, BASE + "/api/sms/status"), TOKEN).ok,
);
ok("truncated", !sig.verifySignature(BASE + PATH, params, signFor(params).slice(0, 20), TOKEN).ok);
ok("padded", !sig.verifySignature(BASE + PATH, params, signFor(params) + "A", TOKEN).ok);
ok(
  "an added parameter invalidates it",
  !sig.verifySignature(BASE + PATH, { ...params, Extra: "x" }, signFor(params), TOKEN).ok,
);
ok(
  "a removed parameter invalidates it",
  !sig.verifySignature(BASE + PATH, { From: params.From }, signFor(params), TOKEN).ok,
);

console.log("\n=== an unconfigured deployment refuses rather than allows ===");
ok(
  "no token means not_configured, never a free pass",
  (() => {
    const r = sig.verifySignature(BASE + PATH, params, signFor(params), null);
    return !r.ok && r.reason === "not_configured";
  })(),
  "an endpoint that skips verification when a secret is missing is unauthenticated the moment somebody mis-deploys",
);
ok(
  "an empty token is treated as no token, never as a key",
  (() => {
    const r = sig.verifySignature(BASE + PATH, params, signFor(params), "");
    return !r.ok && r.reason === "not_configured";
  })(),
);

console.log("\n=== 12.3  keywords, matched exactly ===");
for (const word of tpl.OPT_OUT_KEYWORDS) {
  ok(`${word} opts out`, tpl.keywordOf(word) === "opt_out");
  ok(`${word.toLowerCase()} does too`, tpl.keywordOf(word.toLowerCase()) === "opt_out");
}
ok("surrounding whitespace is ignored", tpl.keywordOf("  stop  ") === "opt_out");
ok("a trailing full stop is ignored", tpl.keywordOf("Stop.") === "opt_out");
/* 28 Oct — the FCC's words, and whole messages that say the same. */
ok("REVOKE opts out", tpl.keywordOf("revoke") === "opt_out");
ok("opt-out, hyphenated, opts out", tpl.keywordOf("Opt-out") === "opt_out");
ok("opt out, two words, opts out", tpl.keywordOf("opt  out!") === "opt_out");
ok("'Stop texting me' opts out", tpl.keywordOf("Stop texting me.") === "opt_out");
ok("'please stop' opts out", tpl.keywordOf("please stop") === "opt_out");
ok("a sentence that only contains stop does not", tpl.keywordOf("stop by the park at 3") === null);
ok("'I'll stop asking' does not", tpl.keywordOf("I'll stop asking") === null);
ok(
  '"stop by the park at 3" is NOT an opt-out',
  tpl.keywordOf("stop by the park at 3") === null,
  "a substring test would silence people who never asked to be silenced",
);
ok('"I\'ll stop asking" is not either', tpl.keywordOf("I'll stop asking") === null);
ok('"please cancel my class" is not', tpl.keywordOf("please cancel my class") === null);

console.log("\n=== START and UNSTOP only ===");
ok("START opts in", tpl.keywordOf("START") === "opt_in");
ok("UNSTOP opts in", tpl.keywordOf("unstop") === "opt_in");
ok(
  "YES is NOT an opt-in",
  tpl.keywordOf("YES") === null,
  'a parent answering "yes" to a Network Ask must never read as a re-subscribe',
);
ok("and neither is a bare Y", tpl.keywordOf("Y") === null);

console.log("\n=== 12.4  HELP ===");
ok("HELP is recognised", tpl.keywordOf("HELP") === "help");
ok("INFO too", tpl.keywordOf("info") === "help");
const help = tpl.helpSms();
ok("the reply names the service", /Pando/.test(help));
ok("gives a contact address", /hello@pando\.is/.test(help));
ok("says how to opt out", /STOP/.test(help));
ok("carries the rates disclosure", /Msg & data rates may apply/.test(help));
ok(
  "and fits one segment",
  help.length <= 160,
  `${help.length} characters — a HELP reply that spans two messages reads as a company that cannot answer a simple question about itself`,
);

console.log("\n=== the START confirmation ===");
const back = tpl.optInConfirmationSms();
/* 2 Dec: every way in says the same welcome (the client) — START included. */
ok("START is answered with the welcome", back === tpl.welcomeSms());
ok("and still says how to leave again", /Reply HELP for help, STOP to cancel/.test(back));
{
  const seg = (await import(`../lib/sms-segments.ts?v=${Date.now()}`)) as typeof import("../lib/sms-segments.ts");
  const w = seg.planSegments(tpl.welcomeSms());
  ok("the welcome is GSM-7, three segments (a curly apostrophe would make it five)", w.encoding === "gsm7" && w.segments === 3, JSON.stringify(w));
  /* 17 Dec, the carriers' review: What's On is offered (Text DIGEST), never promised. */
  ok("the welcome offers What's On rather than promising it", /Text DIGEST/.test(tpl.welcomeSms()) && !/You'll also receive/.test(tpl.welcomeSms()));
  ok("HELP is the client's words, one GSM-7 segment", tpl.helpSms().startsWith("Pando: Need help? Contact hello@pando.is or visit pando.is.") && seg.planSegments(tpl.helpSms()).segments === 1);
  ok("the welcome is the resubmission's words", tpl.welcomeSms().startsWith("Welcome to Pando! Ask about local classes, camps, childcare, schools and services, and we'll reply with what local parents recommend.") && tpl.welcomeSms().endsWith("Contact: hello@pando.is."));
  const fs2 = await import("node:fs");
  const inb = fs2.readFileSync("lib/server/inbound.ts", "utf8");
  const prof = fs2.readFileSync("app/api/seed/profile/route.ts", "utf8");
  const wel = fs2.readFileSync("lib/server/welcome.ts", "utf8");
  ok("a number never seen is welcomed after the keyword step, never for a keyword", inb.indexOf('welcomeOnce({ personId: person.person_id, phone: from, via: "text" })') > inb.indexOf("await keywordStep({ from, body, keyword })"));
  ok("a web join with the SMS box ticked and a verified number is welcomed", /result\.data\.created && payload\.sms_consent\?\.status === "opted_in" && payload\.phone && payload\.phone_verified[\s\S]{0,300}welcomeOnce\(/.test(prof));
  ok("once per person, through sendSms, transactional", /template = 'welcome'/.test(wel) && /sendSms\(\{[\s\S]*category: "transactional"[\s\S]*template: "welcome"/.test(wel));
  ok("a new number gets no introduction on top of the welcome", (inb.match(/if \(person\?\.created\) return HANDLED;/g) ?? []).length === 2 && /if \(!sharing && person\?\.created\) return;/.test(inb));
}

console.log("\n=== Twilio's reading of a keyword is the authority (4 Dec, the 3 Dec 21610s) ===");
{
  const tw = (body: string, optOutType?: string) => tpl.keywordThroughTwilio(body, { optOutType, viaTwilio: true });
  const off = (body: string) => tpl.keywordThroughTwilio(body, { viaTwilio: false });
  ok("Twilio's STOP opts out, whatever the words", tw("stop please", "STOP") === "opt_out" && tw("ok bye", "STOP") === "opt_out");
  ok("Twilio's START opts in, and its HELP is help", tw("Start!", "START") === "opt_in" && tw("help me", "HELP") === "help");
  ok("a return Twilio did not read as one is not a return here ('Start!' with no OptOutType)", tw("Start!") === null && tw("START") === null);
  ok("Pando's own opt-out words still count without Twilio's word (silence is the safe side)", tw("please stop") === "opt_out" && tw("STOP") === "opt_out");
  ok("off Twilio (relay, lab) Pando's reading stands whole", off("Start!") === "opt_in" && off("STOP") === "opt_out" && off("help") === "help");
  ok("PASS is untouched", tw("PASS") === "pass");
  const fs3 = await import("node:fs");
  const route = fs3.readFileSync("app/api/sms/inbound/route.ts", "utf8");
  const sms = fs3.readFileSync("lib/server/sms.ts", "utf8");
  const inb = fs3.readFileSync("lib/server/inbound.ts", "utf8");
  ok("the Twilio route hands OptOutType over, and says it came through Twilio", /optOutType: params\.OptOutType \|\| undefined, viaTwilio: true/.test(route));
  ok("both places the handler reads a keyword read it through Twilio", (inb.match(/keywordThroughTwilio\(/g) ?? []).length === 2 && !/const keyword = (input\.confirmedMedia \? null : )?keywordOf\(/.test(inb));
  ok("a 21610 puts the number on Pando's own opt-out list", /code === TWILIO_OPTED_OUT\)[\s\S]{0,900}await setOptOut\(to, "out", "TWILIO_21610"\)/.test(sms));
}

console.log("\n=== HELP and START are Twilio's to answer (24 Sep) ===");
{
  /* A source check: inbound.ts imports `server-only`. With Advanced Opt-Out,
     Twilio replies to the keyword and forwards it here, so a send from these
     branches is a second reply — unless the relay is on, where there is no
     Twilio to answer. */
  const fs = await import("node:fs");
  const src = fs.readFileSync("lib/server/inbound.ts", "utf8");
  const branch = (kw: string) => {
    const from = src.indexOf(`if (keyword === "${kw}")`);
    /* The branch ends at its exit — `return HANDLED;` since the handler was split into steps (27 Oct). */
    return src.slice(from, src.indexOf("return HANDLED;", from));
  };
  for (const kw of ["opt_in", "help"]) {
    const b = branch(kw);
    const send = b.indexOf("sendSms(");
    ok(
      `${kw}: the app replies only on the relay`,
      send > 0 && b.lastIndexOf("if (repliesOnTwilioBehalf)", send) > 0,
      "two answers to one word is what the carriers would see",
    );
  }
  ok("and the switch is the relay's own", /const repliesOnTwilioBehalf = isSlackRelayEnabled\(\);/.test(src));
  ok("STOP still sends nothing at all", !branch("opt_out").includes("sendSms("));
}

console.log("\n=== ordinary text reaches the classifier, and only ordinary text ===");
ok("a real question is not a keyword", tpl.keywordOf("any good swim lessons near Altadena?") === null);
ok("an empty message is not a keyword", tpl.keywordOf("") === null);
ok("whitespace alone is not", tpl.keywordOf("   ") === null);

console.log(`\n  ${pass} checks passed${fail > 0 ? `, ${fail} FAILED` : ""}.\n`);
process.exit(fail > 0 ? 1 : 0);
