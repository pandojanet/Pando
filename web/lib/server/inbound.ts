import "server-only";
import { DEFAULT_MARKET_ID, marketConfig } from "@/lib/markets";
/* RCS quick replies (29 Oct): the card wording of each message that carries buttons. */
import { askOfferRich, captureStepRich, editionOfTap, type RichKind } from "@/lib/sms-rich";
import { introOfferCard } from "@/lib/introductions";
import { childAgeCard, declinesChildren, ownChildAges, participationCard, type ClarifyingQuestion, type KnownProfile } from "@/lib/onboarding";
import { settingsPromptCard } from "@/lib/outreach-policy";
import { deepDiveOfferCard } from "@/lib/deep-dive";

import {
  SMS_TEMPLATE_VERSION,
  keywordOf,
  keywordThroughTwilio,
  helpSms,
  optInConfirmationSms,
  profileDeletedSms,
  deleteFailedSms,
  nothingToDeleteSms,
} from "@/lib/sms-templates";
import { classifyIntent, isIntentConfigured } from "@/lib/server/intent";
import { asksWhoPandoIs, declinesToAnswer, familyLine, isBareOpener, otherLanguageLine, ownRequestNotAnAnswer } from "@/lib/intent";
import { composeAnswer, SMS_BUDGET, subcategoryWord, VOICE_HEADROOM, type AnswerCandidate } from "@/lib/answer";
import {
  acceptsDeepDive,
  asksForDeepDive,
  DEEP_DIVE_FAILED,
  deepDiveOffer,
  deepDiveOfferVersion,
  DEEP_DIVE_OFFER_HOURS,
  DEEP_DIVE_UNSUPPORTED,
  deepDiveWorthOffering,
} from "@/lib/deep-dive";
import { openDeepDiveOffer } from "@/lib/server/repo/deep-dives";
import { GENERAL_TIER } from "@/lib/blast-tiers";
import { openIntroOfferAt } from "@/lib/server/repo/introductions";
import { areaName, deepDiveConfigured, deepDiveStep, deliverDeepDive, requestDeepDive, type DeepDiveStep } from "@/lib/server/deep-dive";
import { familyInterestsFor, forgetMemory, foldMemory, memoryFor } from "@/lib/server/repo/conversation-memory";
import { FEEDBACK_THANKS, PICK_WHILE_OFF_SMS, detailsSms, outOfRangeSms, pickReplySms, picksOutOfRange, readFeedback, readFeedbackPhrase, readPicks, reminderDeclinedSms, type PickOutcome } from "@/lib/digest-followup";
import { clearPick, digestIsOn, lastDetailsItem, lastDigestSent, lastOutboundTemplates, markDetailsShown, recordFeedback, repeatsOfLastOutbound, togglePick } from "@/lib/server/repo/digest-followup";
import { privateIn, touchesInterest } from "@/lib/conversation-memory";
import { agentAnswer } from "@/lib/server/agent/agent";
import { takesItBack } from "@/lib/agent-guard";
import { agentEnabled, cancelOpenAsk, careInConversation, historyIsSensitive, lastAgentCare } from "@/lib/server/repo/agent";

import { deepDiveFamily, earlierExchangesFor, finishDeepDive, lastExchangeFor, lastQuestionFor, mayOfferDeepDive, recordDeepDiveOffer } from "@/lib/server/repo/deep-dives";
import { voiceAnswer, voiceConfigured } from "@/lib/server/answer-voice";
import { judgeFindings, judgeFit } from "@/lib/server/answer-fit";
import { applyFit, unmetLine, wantIsARecord } from "@/lib/answer-fit";
import { acceptsIntro, introOffer, introTarget } from "@/lib/introductions";
import { introStep } from "@/lib/server/introductions";
import { introCandidateCount, mayOfferIntro, recordIntroOffer } from "@/lib/server/repo/introductions";
import { careFacts, careFit } from "@/lib/care-answer";
import { publicNamesIn, alreadyGiven, asksForMore, withMoreSuffix } from "@/lib/more-options";
import { placePhraseIn } from "@/lib/place-in-question";
import { priorAnswersFor } from "@/lib/server/repo/answers-followup";
import { CAREGIVER_TYPES } from "@/lib/caregiver-options";
import { PRICE_BAND, PRICE_UNIT, WORTH_IT } from "@/lib/seed-chat/scripts";
import { planSegments, toGsm7 } from "@/lib/sms-segments";
import {
  ASK_STARTED,
  ASK_NOT_STARTED,
  BLAST_DECLINE_THANKS,
  BLAST_REPLY_THANKS,
  HELPED_NO,
  HELPED_YES,
  OPENER_REPLY,
  WHO_REPLY,
  PING_NO_LONGER,
  PING_NOT_SURE,
  PING_STILL_GOOD,
  SHARE_INVITE,
  SMALL_TALK,
  THANKS_REPLY,
} from "@/lib/replies";
import {
  allegationReply,
  highStakesReply,
  heldReply,
  routeAnswer,
  mentionsCaregiver as answerMentionsCaregiver,
} from "@/lib/answer-routing";
import { TRUST_LABEL } from "@/lib/trust-labels";
import { agentMayAnswer, classifyDemand, escalateSensitivity, highStakesKind } from "@/lib/demand";
import { maskContactDetails } from "@/lib/contact-details";
import { bandsForBirthYears, bandsInQuestion, firstNamesIn, focusInQuestion, isOpenQuestion } from "@/lib/matching";
import {
  ageFirstCard,
  ageFirstQuestion,
  areaFirstQuestion,
  forWhomQuestion,
  homeAreaPhrase,
  profileFirst,
  CLARIFYING_COPY,
  clarifyReply,
  clarifyTemplate,
  isClarifyingAnswer,
  nextQuestion,
  stillMissing,
  whereQuestion,
  parseAges,
  withAgeSaid,
  withAnswer,
} from "@/lib/onboarding";
import { focusOptions, retrieveFor } from "@/lib/server/repo/retrieval";
import {
  MIN_ASKABLE_NEAR,
  askablePeopleNear,
  placeForQuestion,
  searchLocationFor,
} from "@/lib/server/place-for-question";
import {
  searchPublicInformation,
  type PublicFinding,
  type PublicSearchResult,
} from "@/lib/server/web-search";
import {
  hasAskedBefore,
  markAnswerSent,
  pendingBlastOffer,
  queueAnswer,
  spendBlastOffer,
} from "@/lib/server/repo/answers";
import {
  askForDetail,
  changedSubject,
  combined,
  contextFor,
  handingOver,
  shouldGiveUp,
} from "@/lib/pending-question";
import {
  closeQuestion,
  flagUnreadable,
  openQuestion,
  rememberTurn,
} from "@/lib/server/repo/pending-question";
import {
  isSettingsCommand,
  parseAllowanceChoice,
  settingsConfirmation,
  settingsPrompt,
} from "@/lib/outreach-policy";
import { askedRecently, attachResponse, createBlast, openAskQuestion, recordPass } from "@/lib/server/repo/blast";
import { isDeleteRequest } from "@/lib/consent";
import { looksLikePerson } from "@/lib/named-person";
import { keyFactsFirst, keyFactsIn, mentionsName, sameName } from "@/lib/public-info";
import { deleteParentByPhone } from "@/lib/server/repo/parent-delete";
import { leadingYesOrNo, yesOrNo } from "@/lib/thanks";
import { MEDIA_REJECTED, mediaConfirmCard, mediaConfirmSms, mediaFailureReason, mediaFailureSms, mediaUrls, type InboundMedia } from "@/lib/media-note";
import { deleteTwilioMedia, readInboundMedia, reviseReadBack } from "@/lib/server/media-note";
import { ACKNOWLEDGEMENT, BURST_MAX_MS, BURST_QUIET_FOLLOWUP_MS, burstOpen, combineBurst, endTurns, gatherBurst, oneAtATime, quickFollowUp, splitBurst } from "@/lib/inbound-burst";
import { createMediaNote, endMediaNote, endMediaNotesWhere, pendingMediaNote, reviseMediaNote } from "@/lib/server/repo/media-notes";
import { DIGEST_OFF_REPLY, DIGEST_ON_REPLY, digestCommand, localParts } from "@/lib/digest";
import { setDigestConsent } from "@/lib/server/repo/digest";
import { readPingReply } from "@/lib/vouch";
import { applyPingReply, pendingPing } from "@/lib/server/repo/vouch";
import { readPingReplyByModel } from "@/lib/server/ping-read";
import {
  CAPTURE_QUESTIONS,
  captureCancelledSms,
  captureSavedSms,
  caregiverRedirectSms,
  namedPersonRedirectSms,
  isCaptureCancel,
  isCaptureStart,
  isSkipWord,
  kindIn,
  offersSomething,
  readsAsSkip,
  mentionsCaregiver,
  readAnswer,
} from "@/lib/capture";
import {
  cancelCapture,
  openCapture,
  openCaptureStep,
  saveAnswer,
  saveCapturedCard,
  startCapture,
} from "@/lib/server/repo/capture";
import { pendingHelpedAnswer, recordHelped } from "@/lib/server/repo/thanks";
import {
  SETTINGS_TEMPLATE,
  awaitingSettingsChoice,
  currentAllowance,
  ensureInboundPerson,
  marketAreas,
  pendingClarification,
  pendingClarificationAt,
  rememberChildAges,
  rememberHomeArea,
  sentTemplateWithin,
  saveClarification,
  setAllowance,
  type ColdPerson,
} from "@/lib/server/repo/onboarding";
import { isOptedOut, recordInbound, setOptOut } from "@/lib/server/repo/outreach";
import { resumeTyping, sendSms, startTyping } from "@/lib/server/sms";
import { welcomeOnce } from "@/lib/server/welcome";
import { TYPING_DEEP_MAX_MS } from "@/lib/rcs-typing";
import { withDb, type Db } from "@/lib/server/db";
import { writeFlagIfNew } from "@/lib/server/repo/flags";
import { isSlackRelayEnabled } from "@/lib/server/slack";
import { withTrace, traceContent, traceIdentify, traceSensitive, traceState } from "@/lib/server/trace";

/**
 * What Pando does with an inbound message, whatever carried it.
 *
 * ## Why this is its own module
 *
 * It was the body of `/api/sms/inbound`, and it stopped being able to live there
 * on 2 Sep, when the Slack relay gave inbound messages a second door
 * (`/api/slack/events`). Two routes running two copies of this would be the
 * worst possible duplication in this codebase: it is the path that opts people
 * out, writes contributions, spends a contributor's monthly allowance and
 * decides whether a bare "yes" refreshed a record or graded an answer. A copy
 * that drifted would drift in exactly those places.
 *
 * So the transports keep only what is genuinely theirs — proving the request is
 * real, and working out which phone number it came from — and hand over
 * `(from, body)`. Everything below is transport-blind, which it always was in
 * shape: it works in phone numbers and calls `sendSms`, and `sendSms` is what
 * decides whether that means Twilio or the channel.
 *
 * ## The order, and why each step is where it is
 *
 * 1. **Keyword.** STOP and friends, then START, then HELP — before anything else
 *    reads the message, and never reaching the AI (12.3, and 5.3's own words:
 *    "opt-out keywords are handled before this step and never reach the AI").
 *    A classifier is probabilistic and will one day read STOP as an aside, which
 *    is a compliance failure rather than a bad answer.
 * 2. **The sender exists** (5.9) — an inbound text proves possession of the
 *    number the way an OTP does.
 * 3. **The inbound row**, with `responded_to` when it answers an outreach, which
 *    is what the response-rate governor counts.
 * 4. **Settings** (8.3), then **a capture** (10.1), then **a Network Ask reply**
 *    (7.5), then **freshness / did-it-help** (10.2, 9.1), then **a clarifying
 *    answer** (5.4). Each of those comments explains its own position.
 *
 * Ordinary answers go out from here since 8 Sep (5.8 holds only what needs a
 * person: care, sensitive, a named person); everything held is read on
 * /admin/answers (14.2) before it goes. Every message gets exactly one reply.
 */
async function handleInboundMessageUntraced(input: {
  /** E.164, already parsed by whichever transport received it. */
  from: string;
  body: string;
  /** How it arrived, when the transport knows (Twilio's `ChannelMetadata`, 29 Oct). */
  channel?: "rcs" | "sms";
  /** A voice note or a picture Twilio delivered with it (3 Nov, `lib/media-note.ts`). */
  media?: InboundMedia;
  /** These are the words of a voice note or picture the person just confirmed: already counted as an inbound. */
  confirmedMedia?: boolean;
  /**
   * The words were read from a voice note or picture, not typed (25 Nov) —
   * unlike `confirmedMedia`, which also marks a typed remainder as counted. No
   * child's age is kept from them: a flyer's "for your 5 year old" is not the
   * parent's child (the security review of the interests change).
   */
  fromMedia?: boolean;
  /** A tapped RCS button's id (`ButtonPayload`) — a digest number's carries its edition (11 Nov, `editionOfTap`). */
  tapPayload?: string;
  /** Twilio's own reading of the keyword (`OptOutType`: STOP, START, HELP) — the authority (4 Dec). */
  optOutType?: string;
  /** It came through Twilio's webhook, not the Slack relay or the lab. */
  viaTwilio?: boolean;
}): Promise<void> {
  const { from, body } = input;

  /* The confirmed words of a voice note or picture are never a keyword or
     DELETE (review, 4 Nov): a screenshot reading "STOP", or a flyer's "text
     DELETE", read back and tapped Yes, opted the parent out or erased them. */
  const keyword = input.confirmedMedia ? null : keywordThroughTwilio(body, { optOutType: input.optOutType, viaTwilio: input.viaTwilio === true });
  console.info("[sms:inbound]", { keyword: keyword ?? "text", length: body.length, channel: input.channel ?? null });
  if (!input.confirmedMedia && (await keywordStep({ from, body, keyword })) === HANDLED) {
    /* Media sent with a keyword, or to an opted-out number, is not read: it goes at once. */
    if (input.media) await deleteTwilioMedia(input.media.url);
    return;
  }
  void sweepStaleMediaNotes();


  /**
   * Ordinary text, in the steps below (split into functions, 27 Oct).
   *
   * They are separate because they answer separate questions: who is this (5.9),
   * does this count as a response (8.4), is it a settings command (8.3), is it an
   * answer to a Network Ask (7.5), and is it an answer to something Pando asked
   * them (5.4).
   */

  /**
   * 5.9 — the cold inbound.
   *
   * Before anything is logged against them, they have to exist. An inbound text
   * proves possession of the number in the same way an OTP does, so this creates
   * a **nameless** person with `phone_verified_at` set and records their first
   * text as the opt-in it is — under a consent version that says *that*, not the
   * seed wording they never saw.
   *
   * It runs for everybody, not only strangers: an existing contributor simply
   * comes back with their id, which is what the next two steps need anyway.
   */
  const person = await ensureInboundPerson({ phone: from });
  traceIdentify(person?.person_id);
  /* A held sensitive or caregiver question, or a careful agent turn, in this number's last week reaches this
     turn's prompts as context: the whole turn's words stay out of the trace (12 Dec, security review). */
  if (person && !person.created && (await historyIsSensitive(from))) traceSensitive();

  if (!input.confirmedMedia) await recordInbound({ phone: from, category: "outreach", keyword: null });

  /**
   * The welcome (2 Dec): a number Pando had never seen has just opted in by texting, so it hears the
   * same welcome a parent joining on the web does — before anything else is answered. Once per person
   * (`welcomeOnce`); the introductions below (`WHO_REPLY`, `OPENER_REPLY`, `SMALL_TALK`) are not sent
   * on top of it, since it already says what to ask about.
   */
  if (person?.created && !input.confirmedMedia) await welcomeOnce({ personId: person.person_id, phone: from, via: "text" });

  /**
   * A voice note or a picture (3 Nov): read, read back, and **nothing else until
   * the person says it was read right**. The next message answers the read-back
   * first — a YES runs the whole pipeline on the words, as if they had typed
   * them; a NO asks them to type; a correction ("no, Altadena") is read back
   * again, corrected (4 Nov); anything else is taken as that typed message.
   * The media is deleted at Twilio as the read-back ends, whichever way.
   */
  if (input.media) {
    await mediaNoteStep({ from, body, media: input.media, person });
    return;
  }
  if (!input.confirmedMedia) {
    const read = await mediaReplyStep({ from, body, person });
    if (read === HANDLED) return;
    if (typeof read === "string") {
      /* The words they confirmed are what the rest of the turn answers: on the trace too. */
      traceContent({ said: read });
      return handleInboundMessageUntraced({ from, body: read, channel: input.channel, confirmedMedia: true, fromMedia: true });
    }
  }

  if ((await digestStep({ from, body, person })) === HANDLED) return;
  if ((await digestReplyStep({ from, body, person, tapPayload: input.tapPayload })) === HANDLED) return;
  if ((await settingsStep({ from, body, person })) === HANDLED) return;
  if ((await captureStep({ from, body, person })) === HANDLED) return;

  const afterAttach = await attachStep({ from, body, person });
  if (afterAttach === HANDLED) return;
  const { attached, remainder } = afterAttach;
  /* Their answer was filed; what else they said is a message of its own, already counted. */
  if (remainder) return handleInboundMessageUntraced({ from, body: remainder, channel: input.channel, confirmedMedia: true, fromMedia: input.fromMedia });

  const afterReplies = await repliesStep({ from, body, person, attached });
  if (afterReplies === HANDLED) return;
  const { answeredSomething } = afterReplies;

  const { clarified, early } = await clarifyStep({ from, body, person, attached, answeredSomething });

  const afterOpen = await openQuestionStep({ from, body, person, attached, answeredSomething, clarified });
  if (afterOpen === HANDLED) return;
  const { pending } = afterOpen;


  /* Already answered by a step above — a ping's YES, a yes to an offer, an
     age saved: nothing below reads the message, so it is not sent to the model
     (26 Oct, the SMS lab: each of those cost a classification that was then
     discarded at the return below). A reply to an Ask still goes on: its
     reading comes from the records, not the model. */
  if (answeredSomething || clarified) return;

  await routeStep({ from, body, person, attached, answeredSomething, clarified, early, pending, fromMedia: input.fromMedia === true });
}

/**
 * Read-backs nobody answered, past their day, for everyone (review, 4 Nov) —
 * at most once an hour, off the path of the reply. Their words were kept, and
 * their media at Twilio, until that one person texted again.
 */
let lastMediaSweep = 0;
async function sweepStaleMediaNotes(): Promise<void> {
  if (Date.now() - lastMediaSweep < 60 * 60 * 1000) return;
  lastMediaSweep = Date.now();
  try {
    for (const url of await endMediaNotesWhere({ stale: true })) await deleteTwilioMedia(url);
  } catch {
    console.warn("[media] sweep failed");
  }
}

/** A step has sent this message's reply, or decided none is due: the turn ends. */
const HANDLED = Symbol("handled");

/**
 * A voice note or a picture in: read (Deepgram for words, Claude for what a
 * picture asks), kept as a pending read-back, and read back with Yes / No (RCS)
 * or "Reply YES, or NO" (SMS). Anything typed with it is part of what is read.
 * Anything that fails — no key, no download, silence, nothing to make out, no
 * database — is one honest line asking them to type, and the media is deleted
 * at once. Counts and enums only in the log (invariant 7).
 */
async function mediaNoteStep({ from, body, media, person }: { from: string; body: string; media: InboundMedia; person: InboundPerson }): Promise<void> {
  /* A voice note is heard and tidied knowing the market's places (4 Nov). */
  const hints =
    media.kind === "voice"
      ? { area: marketConfig(marketOf(person)).label, places: (await marketAreas(marketOf(person))).map((a) => a.label) }
      : undefined;
  /* A picture is read against what Pando is waiting on (review, 4 Nov): a photo
     of a sign at ADD's "what is it called?" is the name, not "what do parents
     recommend about …", and a flyer sent to answer a Network Ask is the answer. */
  const asked = media.kind === "voice" ? null : await askedOfThem(from);
  const read = await readInboundMedia(
    media,
    body,
    hints ?? { area: marketConfig(marketOf(person)).label, places: [] },
    asked,
  );
  /* What a voice note or a picture was read as is the turn's words too (12 Nov). */
  if (read.ok && sensitiveText(read.text)) traceSensitive();
  console.info("[sms:inbound] media", {
    kind: media.kind,
    ok: read.ok,
    reason: read.ok ? null : read.reason,
    seconds: read.ok && read.durationSec !== null ? Math.round(read.durationSec) : null,
    pictures: read.ok ? (read.pictures ?? null) : null,
    asked: asked !== null,
  });
  const saved =
    read.ok && person
      ? await createMediaNote({
          personId: person.person_id,
          kind: media.kind,
          text: read.text,
          mediaUrl: media.url,
          durationSec: read.durationSec,
          confidence: read.confidence,
        })
      : null;
  if (!read.ok || !saved) {
    for (const url of mediaUrls(media)) await deleteTwilioMedia(url);
    /* Why, in words that are true: read but not kept is "can't right now", not "couldn't make out". */
    const failure = mediaFailureReason(read.ok ? "not_kept" : read.reason);
    await sendSms({
      to: from,
      body: mediaFailureSms(media.kind, failure),
      category: "transactional",
      personId: person?.person_id,
      template: `${media.kind}_${failure}`,
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    return;
  }
  for (const url of saved.superseded) await deleteTwilioMedia(url);
  /* The other pictures were read with it, and what was not read never will be: gone now. */
  for (const url of mediaUrls(media).filter((u) => u !== media.url)) await deleteTwilioMedia(url);
  const pictures = read.pictures ?? 1;
  await sendSms({
    to: from,
    body: mediaConfirmSms(media.kind, read.text, pictures),
    category: "transactional",
    personId: person?.person_id,
    rich: { kind: "yes_no", card: mediaConfirmCard(media.kind, read.text, pictures) },
    template: `${media.kind}_confirm`,
    templateVersion: SMS_TEMPLATE_VERSION,
  });
}

/**
 * The answer to a read-back, when one is waiting: the confirmed words (the
 * caller runs them), HANDLED after a no, or undefined — no read-back waiting,
 * or a message that is not an answer to it, which ends it and goes on as itself.
 * A reply that corrects or adds to the reading is read back again, corrected, and
 * the turn ends (HANDLED).
 */
async function mediaReplyStep({ from, body, person }: { from: string; body: string; person: InboundPerson }): Promise<string | typeof HANDLED | undefined> {
  if (!person) return undefined;
  const { note, expired } = await pendingMediaNote(person.person_id);
  for (const url of expired) await deleteTwilioMedia(url);
  if (!note) return undefined;
  /* A yes or no as the first line of several texts is the answer when the rest
     is only thanks ("yes" / "thank you"); with more after it ("yes" / "but for
     my 6 year old", "no" / "it's swim near Altadena") the whole is read below
     (review, 4 Nov — the rest was dropped). */
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  const first = lines.length > 1 ? yesOrNo(lines[0]) : null;
  const rest = lines.slice(1).join("\n");
  let said = yesOrNo(body) ?? (first !== null && ACKNOWLEDGEMENT.test(rest) ? first : null);
  /* Neither yes nor no: read against the reading (4 Nov). A yes in other words
     or another language ("that's right", "так", "sí") confirms it; a
     correction is read back again, corrected, with the note still waiting;
     anything else ends it and goes on as the new message it is. */
  if (said === null) {
    const read = await reviseReadBack(note.text, body);
    if (read?.confirmed) said = true;
    /* "yes" and then something else of their own: the words, then the rest. "no"
       and then what they meant: the note goes, the rest is their message. */
    if (!read && first !== null && rest) {
      const ended = await endMediaNote(person.person_id, first ? "confirmed" : "rejected");
      for (const url of ended) await deleteTwilioMedia(url);
      console.info("[sms:inbound] media read-back", { kind: note.kind, answer: first ? "yes_and_more" : "no_and_more" });
      return first ? `${note.text}\n${rest}` : rest;
    }
    const revised = read?.revised ?? null;
    if (revised && (await reviseMediaNote(person.person_id, note.id, revised))) {
      console.info("[sms:inbound] media read-back", { kind: note.kind, answer: "corrected" });
      await sendSms({
        to: from,
        body: mediaConfirmSms(note.kind, revised, 1, true),
        category: "transactional",
        personId: person.person_id,
        rich: { kind: "yes_no", card: mediaConfirmCard(note.kind, revised, 1, true) },
        template: `${note.kind}_confirm`,
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      return HANDLED;
    }
  }
  const ended = await endMediaNote(person.person_id, said === true ? "confirmed" : said === false ? "rejected" : "superseded");
  for (const url of ended) await deleteTwilioMedia(url);
  console.info("[sms:inbound] media read-back", { kind: note.kind, answer: said === true ? "yes" : said === false ? "no" : "other" });
  /* A yes with something of their own after it, however the yes was read: the words, then the rest (the SMS lab, 4 Nov). */
  if (said === true) return first === true && rest && !ACKNOWLEDGEMENT.test(rest) ? `${note.text}\n${rest}` : note.text;
  if (said === false) {
    await sendSms({
      to: from,
      body: MEDIA_REJECTED,
      category: "transactional",
      personId: person.person_id,
      template: `${note.kind}_rejected`,
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    return HANDLED;
  }
  return undefined;
}

/**
 * What Pando is waiting on from this number, in words, for reading a picture
 * against it (review, 4 Nov): the ADD step being answered, else the question
 * of an open Network Ask they were sent. Null when nothing is waiting.
 */
async function askedOfThem(phone: string): Promise<string | null> {
  const step = await openCaptureStep(phone);
  if (step) return CAPTURE_QUESTIONS[step].card ?? CAPTURE_QUESTIONS[step].prompt;
  const ask = await openAskQuestion(phone);
  return ask ? `Another parent asked: ${ask} Can you help?` : null;
}

/**
 * Does this text, on its own, make the turn sensitive for its trace (12 Nov,
 * `traceSensitive`)? The same rules the routing uses, the conversation
 * memory's wider list of private words, and caregiver words — checked on what
 * the parent sent before any step can answer and return, because the review
 * found turns that never reach a later mark: a caregiver offer refused in the
 * capture step, a clarifying reply, an Ask reply, a voice note's read-back.
 * Errs towards withholding: a trace without words costs a debugging view, a
 * trace with them can hold a child's diagnosis.
 */
function sensitiveText(text: string): boolean {
  return classifyDemand(text, null) !== "ordinary" || privateIn(text) || mentionsCaregiver(text);
}

type InboundPerson = Awaited<ReturnType<typeof ensureInboundPerson>>;
type Attached = Exclude<Awaited<ReturnType<typeof attachStep>>, typeof HANDLED>["attached"];

/**
 * Step 1 — the carrier keywords (STOP, START, HELP, PASS), DELETE, and an
 * opted-out number, all before Pando looks the sender up.
 */
async function keywordStep({ from, body, keyword }: { from: string; body: string; keyword: ReturnType<typeof keywordOf> }): Promise<typeof HANDLED | undefined> {

  if (keyword === "opt_out") {
    /**
     * Before anything else, and with no reply.
     *
     * Twilio's Advanced Opt-Out sends the carrier-standard confirmation itself,
     * so a second message from us would be two goodbyes to somebody who just
     * asked for silence. The mirror row is what lets pools exclude them at the
     * query level rather than discovering it at send time.
     */
    await setOptOut(from, "out", body);
    /* The compacted conversation goes with it (12 Nov, drizzle/0066). */
    await forgetMemory(from);
    await recordInbound({ phone: from, category: "outreach", keyword: "opt_out" });
    return HANDLED;
  }

  /**
   * START and HELP are **answered by Twilio, not by Pando** (24 Sep), exactly
   * as STOP always was.
   *
   * With Advanced Opt-Out on the Messaging Service, Twilio replies to all three
   * keyword groups itself and still forwards the message here — so a reply from
   * this branch was a **second** reply to the same word. It was invisible for a
   * month because every test ran over the Slack relay, where Twilio is not in
   * the loop and only this reply existed. One place now owns the words: the
   * console, whose texts are `helpSms` and `optInConfirmationSms` verbatim and
   * are what the carriers review.
   *
   * What stays here is the record — the opt-in mirror and the inbound row —
   * because pools exclude by the mirror and a consent moment must not go
   * unrecorded.
   *
   * ⚠ **Except on the relay**, which stands in for Twilio and so stands in for
   * its keyword replies too: there is no Twilio there to answer, and a HELP met
   * with silence in the test channel would read as a broken loop.
   */
  const repliesOnTwilioBehalf = isSlackRelayEnabled();

  if (keyword === "opt_in") {
    await setOptOut(from, "in", body);
    await recordInbound({ phone: from, category: "outreach", keyword: "opt_in" });
    if (repliesOnTwilioBehalf) {
      /* Through the single send layer like everything else — which re-checks
         the opt-out list, so this cannot go to somebody still opted out. */
      await sendSms({ to: from, body: optInConfirmationSms(), category: "transactional" });
    }
    return HANDLED;
  }

  if (keyword === "help") {
    await recordInbound({ phone: from, category: "transactional", keyword: "help" });
    if (repliesOnTwilioBehalf) {
      await sendSms({ to: from, body: helpSms(), category: "transactional" });
    }
    return HANDLED;
  }

  /**
   * Does this message belong to a capture rather than to somebody's Network Ask?
   *
   * Only `SKIP` can be both, so the phone is not queried for an ordinary PASS.
   * And the step has to accept a skip: at `name` the capture would store "SKIP"
   * as the record's name, which is a worse outcome than the PASS this diverts.
   */
  const step =
    keyword === "pass" && isSkipWord(body) ? await openCaptureStep(from) : null;
  const skipBelongsToCapture = step !== null && readsAsSkip(step, body);

  if (keyword === "pass" && !skipBelongsToCapture) {
    /**
     * Strategy §6 — the effortless exit.
     *
     * ⚠ **Guarded by the capture check, and that guard is a bug fix rather than
     * a refinement.** `SKIP` is one of the two PASS keywords *and* the word the
     * capture's last question asks for by name — so a parent doing exactly what
     * the screen told them had it read as a decline to a different question, the
     * card they had answered five questions for was never written, and PASS
     * sends no reply, so the whole exchange ended in silence. Worse, the capture
     * stayed `open`, so every later message from that person was swallowed as an
     * answer to a question they had already finished.
     *
     * The tie-break is the pipeline's own: the more recently asked question
     * wins. Nothing else changes — with no capture open, PASS behaves exactly as
     * it did, including for a number Pando has never seen.
     *
     * "The question moves to someone else immediately, with no follow-up, no
     * penalty, and nothing recorded against you." All three halves are here:
     * `recordPass` frees the seat at once, there is no reply, and `recordInbound`
     * **links it to the outreach it answers** so the governor counts it as a
     * response. Counting a polite decline as silence would lower the allowance of
     * somebody who was being helpful about it — the opposite of the promise.
     */
    await recordPass({ phone: from });
    await recordInbound({ phone: from, category: "outreach", keyword: "pass" });
    return HANDLED;
  }

  /**
   * 11.3 — removing yourself, and since 14 Sep that is **anybody** (see
   * `isDeleteRequest`: `/privacy` had been promising every parent this word
   * while only a caregiver could use it). It goes here for one reason.
   *
   * **Before `ensureInboundPerson`.** That function *creates* a nameless person
   * for a number Pando has not seen (5.9), so running it first would mean
   * answering a request to delete records by creating one — and worse now than
   * before, because the delete below would then find that row, remove it, and
   * report a deletion to somebody Pando had held nothing about a second
   * earlier. A stranger who texts DELETE must leave no trace of having done so.
   *
   * It sits with the keywords rather than below, because DELETE is a **decision
   * about Pando** and not an answer to anything — the same reasoning that puts
   * STOP first and keeps it away from the classifier. A caregiver mid-capture who
   * texts DELETE means it.
   *
   * The inbound row is written *first*, while the person still exists, so the
   * message is attributed. `message_log.person_id` is `on delete set null`, so
   * after the cascade the row survives without them: the counts that delivery
   * monitoring reads stay true, and the person is gone from them. That is the
   * right shape rather than a compromise — "the whole profile goes" is about the
   * profile, not about the arithmetic of how many messages Pando has sent.
   */
  if (isDeleteRequest(body)) {
    await recordInbound({ phone: from, category: "transactional", keyword: "delete" });

    /**
     * One call, and it is the same one `/api/seed/delete` makes.
     *
     * ⚠ Two calls was the obvious shape — the caregiver lookup, then the
     * person — and it is wrong for the reason the repo function's own comment
     * gives: `caregivers.profile_person_id` is `on delete set null`, so the
     * two halves have to come down inside **one** transaction or a failure
     * between them leaves a revoked listing beside a live person, and the
     * retry then reports "nothing to delete" to somebody half-deleted.
     */
    /* Their read-backs' media first: the notes go with the person, and with them the URLs (review, 4 Nov). */
    for (const url of await endMediaNotesWhere({ phone: from })) await deleteTwilioMedia(url);
    const outcome = await deleteParentByPhone(from, "sms:delete");

    /* Counts and enums only (invariant 7). */
    console.info("[sms:inbound] delete", {
      status: outcome.status,
      caregiver: outcome.status === "deleted" ? outcome.caregiver : null,
      profile: outcome.status === "deleted" ? outcome.profile : null,
      contributions_detached:
        outcome.status === "deleted" ? outcome.contributions : 0,
    });

    /**
     * The receipt. Three outcomes and three different true things to say —
     * "unavailable" is the one worth having: telling somebody who *does* have a
     * profile that they never had one would be a lie about their own data, which
     * is the single thing this feature exists not to do.
     *
     * On the Slack relay this reply is posted unthreaded and labelled "unknown
     * recipient", because by now there is no person to label it with. Cosmetic,
     * and correct in substance.
     */
    await sendSms({
      to: from,
      body:
        outcome.status === "deleted"
          ? profileDeletedSms({
              caregiver: outcome.caregiver,
              profile: outcome.profile,
              contributions: outcome.contributions,
            })
          : outcome.status === "no_profile"
            ? nothingToDeleteSms()
            : deleteFailedSms(),
      category: "transactional",
      template:
        outcome.status === "deleted"
          ? "profile_deleted"
          : outcome.status === "no_profile"
            ? "profile_delete_none"
            : "profile_delete_failed",
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    return HANDLED;
  }

  /**
   * ⚠ **Somebody who texted STOP is not answered until they text START**
   * (26 Oct, the SMS lab). Their question went through the whole pipeline — the
   * classifier, the web search, a composed answer — and only the send layer
   * refused it, leaving a queued answer an admin could never send and a bill for
   * work nobody could receive. The text is recorded (it is still a response, for
   * 8.4) and nothing else happens. The keywords above — START, HELP, PASS,
   * DELETE — still work: erasing their data is not something an opt-out removes.
   */
  if (await isOptedOut(from)) {
    await recordInbound({ phone: from, category: "outreach", keyword: null });
    console.info("[sms:inbound] opted out, not answered");
    return HANDLED;
  }
  return undefined;
}

/**
 * DIGEST and DIGEST OFF (3 Nov, `lib/digest.ts`): the weekly digest's own yes,
 * and its undo, over SMS — a consent row each, like the /join tick, and a
 * one-line answer. Whole message only, so a question that mentions a digest is
 * a question.
 */
async function digestStep({ from, body, person }: { from: string; body: string; person: InboundPerson }): Promise<typeof HANDLED | undefined> {
  const command = digestCommand(body);
  if (!command || !person) return undefined;
  const saved = await setDigestConsent(person.person_id, command === "on");
  console.info("[sms:inbound] digest", { command, saved });
  await sendSms({
    to: from,
    body: saved
      ? command === "on"
        ? DIGEST_ON_REPLY
        : DIGEST_OFF_REPLY
      : "Sorry, I couldn't save that just now. Please try again in a minute.",
    category: "transactional",
    personId: person.person_id,
    template: command === "on" ? "digest_on" : "digest_off",
    templateVersion: SMS_TEMPLATE_VERSION,
  });
  return HANDLED;
}

/**
 * The weekly digest, answered (11 Nov, `lib/digest-followup.ts`). What a reply
 * means is decided by the last text Pando sent this person, so "2" after the
 * digest is a pick and "2" after "how old are your kids?" is not:
 *  - after the digest, or after the details of an earlier pick (RCS sends one
 *    message per button tap, so taps come one at a time), numbers are picks:
 *    each picked item in full and "want a reminder on the day?";
 *  - after that question, YES or NO sets the reminders;
 *  - after "how was it?", the three feedback buttons.
 * Anything else goes on to the steps below.
 */
/** The digest's own texts: a feedback phrase after one of them can only be about the digest. */
const DIGEST_CONVERSATION: ReadonlySet<string> = new Set([
  /* 19 Nov: the digest is two messages, the list then `weekly_digest_ask` (the buttons) — `composeDigest`. */
  "weekly_digest", "weekly_digest_ask", "digest_pick_set", "digest_details", "digest_reminder_set", "digest_pick_range", "digest_pick_off", "digest_reminder", "digest_feedback_thanks",
  "digest_reminder_no",
]);
/** After these a number is a pick from the digest. `digest_pick_off` and `digest_on` (13 Nov): "DIGEST, then the
    number again" is what the pick-while-off answer asks for — a number with no digest of the past week still falls through. */
const DIGEST_PICKABLE: ReadonlySet<string> = new Set([
  "weekly_digest", "weekly_digest_ask", "digest_pick_set", "digest_pick_range", "digest_feedback_thanks", "digest_details", "digest_reminder_set",
  "digest_pick_off", "digest_on",
  /* 25 Nov: after NO to a reminder, another number opens its details (the lab walk: "1" read as small talk). */
  "digest_reminder_no",
]);

async function digestReplyStep({ from, body, person, tapPayload }: { from: string; body: string; person: InboundPerson; tapPayload?: string }): Promise<typeof HANDLED | undefined> {
  if (!person) return undefined;
  const { last, conversation } = await lastOutboundTemplates(person.person_id);
  if (last === null) return undefined;
  /* The parent's own date and clock: the reminder's moment is set on their market's time. */
  const timeZone = marketConfig(person.market_id).timeZone;
  const today = localParts(new Date(), timeZone).date;

  if (last === "digest_feedback_ask") {
    const value = readFeedback(body);
    if (value) {
      const saved = await recordFeedback(person.person_id, value);
      console.info("[sms:inbound] digest feedback", { value, saved });
      await sendSms({
        to: from,
        body: FEEDBACK_THANKS[value],
        category: "transactional",
        personId: person.person_id,
        template: "digest_feedback_thanks",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      return HANDLED;
    }
  }
  /* "how was it?" still open, another digest text sent since (the 21 Nov run): only words that can be
     nothing but feedback, onto an open question of the last three days — none open, it goes on. */
  if (last !== "digest_feedback_ask" && DIGEST_CONVERSATION.has(last)) {
    const value = readFeedbackPhrase(body);
    if (value && (await recordFeedback(person.person_id, value))) {
      console.info("[sms:inbound] digest feedback", { value, saved: true, late: true });
      await sendSms({
        to: from,
        body: FEEDBACK_THANKS[value],
        category: "transactional",
        personId: person.person_id,
        template: "digest_feedback_thanks",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      return HANDLED;
    }
  }
  /* A pick or a YES answers the conversation — under any reminder or question the sweeps sent since (review, 11 Nov). */
  /* A tapped number carries its own edition (11 Nov): it is a pick whatever was said since, and from
     the digest it was on — not the newest. A typed number, or a tap without one, answers the
     newest digest, and only while the conversation is the digest's — under any reminder or question
     the sweeps sent since, and after another pick (`digest_pick_set`); `digest_details` /
     `digest_reminder_set` are the texts before 11 Nov evening, still read for a digest sent before. */
  /**
   * YES or NO to the details of a pick (25 Nov — the developer: *a tap on a
   * number opens the details, and then the reminder Yes/No*). Read against the
   * item whose details went last (`lastDetailsItem`), in the digest it was on:
   * YES sets its reminder, NO takes off one that was set. Only straight after
   * the details: a yes anywhere else is somebody else's question.
   */
  if (last === "digest_details") {
    const yes = yesOrNo(body);
    const shown = yes === null ? null : await lastDetailsItem(person.person_id);
    const sentFor = shown ? await lastDigestSent(person.person_id, shown.editionDate) : null;
    const index = sentFor && shown ? sentFor.items.findIndex((i) => i.id === shown.itemId) : -1;
    if (sentFor && index >= 0) {
      const item = sentFor.items[index];
      if (yes) {
        const outcome = await togglePick(person.person_id, sentFor.editionDate, today, timeZone, item, index + 1, "set");
        console.info("[sms:inbound] digest details answered", { yes: true, state: outcome?.state ?? null });
        if (outcome) {
          await sendSms({
            to: from,
            body: pickReplySms([outcome], timeZone),
            category: "transactional",
            personId: person.person_id,
            template: "digest_pick_set",
            templateVersion: SMS_TEMPLATE_VERSION,
          });
          return HANDLED;
        }
      } else {
        const cleared = await clearPick(person.person_id, item.id);
        console.info("[sms:inbound] digest details answered", { yes: false, cleared });
        await sendSms({
          to: from,
          body: reminderDeclinedSms(item.title, cleared),
          category: "transactional",
          personId: person.person_id,
          template: "digest_reminder_no",
          templateVersion: SMS_TEMPLATE_VERSION,
        });
        return HANDLED;
      }
    }
  }

  const tappedEdition = editionOfTap(tapPayload);
  if (tappedEdition || DIGEST_PICKABLE.has(conversation ?? "")) {
    const sent = await lastDigestSent(person.person_id, tappedEdition);
    const picks = sent ? readPicks(body, sent.items.length) : null;
    if (sent && !picks && picksOutOfRange(body, sent.items.length)) {
      /* "5" on a digest of three: the range, not an age or a monthly limit further down (review, 11 Nov). */
      console.info("[sms:inbound] digest pick out of range", { items: sent.items.length });
      await sendSms({
        to: from,
        body: outOfRangeSms(sent.items.length),
        category: "transactional",
        personId: person.person_id,
        template: "digest_pick_range",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      return HANDLED;
    }
    if (sent && picks && !(await digestIsOn(person.person_id))) {
      /* DIGEST OFF stops the reminders and questions, so a pick now would be a promise nobody keeps (13 Nov). */
      console.info("[sms:inbound] digest pick while off", { picks: picks.length });
      await sendSms({
        to: from,
        body: PICK_WHILE_OFF_SMS,
        category: "transactional",
        personId: person.person_id,
        template: "digest_pick_off",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      return HANDLED;
    }
    /**
     * One number — a tap, or typed — opens its details: what the place is, the
     * price, why it is popular, then "Want a reminder on the day?" with Yes / No
     * (25 Nov — the developer; **reverses 11 Nov evening's "a pick is the
     * reminder itself"**: the details are real now, read from the event's page
     * when the digest was prepared, not a copy of its line).
     */
    if (sent && picks && picks.length === 1) {
      const n = picks[0];
      const item = sent.items[n - 1];
      const shown = await markDetailsShown(person.person_id, item.id);
      if (shown) {
        const { text, card } = detailsSms(item, n, shown.reminderSet);
        console.info("[sms:inbound] digest details", { price: Boolean(item.price), about: Boolean(item.about), popular: item.popular === true, set: shown.reminderSet });
        await sendSms({
          to: from,
          body: text,
          category: "transactional",
          personId: person.person_id,
          rich: { kind: "yes_no", card },
          template: "digest_details",
          templateVersion: SMS_TEMPLATE_VERSION,
        });
        return HANDLED;
      }
    }
    if (sent && picks) {
      /* Several numbers typed at once only set — "1 3" means both (the developer, 11 Nov). One at a time, in order.
         (One number opens its details since 25 Nov, above; the toggle stays for a write that failed there.) */
      const mode = picks.length > 1 ? "set" : "toggle";
      const outcomes: PickOutcome[] = [];
      for (const n of picks) {
        const outcome = await togglePick(person.person_id, sent.editionDate, today, timeZone, sent.items[n - 1], n, mode);
        if (outcome) outcomes.push(outcome);
      }
      const count = (state: PickOutcome["state"]) => outcomes.filter((o) => o.state === state).length;
      console.info("[sms:inbound] digest pick", { picks: picks.length, set: count("set"), already: count("already_set"), unset: count("unset"), no_day: count("no_day"), too_late: count("too_late"), reminded: count("reminded") });
      if (outcomes.length === 0) return undefined;
      await sendSms({
        to: from,
        body: pickReplySms(outcomes, timeZone),
        category: "transactional",
        personId: person.person_id,
        template: "digest_pick_set",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      return HANDLED;
    }
  }


  return undefined;
}

/**
 * Step 2 — SETTINGS and the reply to it (8.3).
 */
async function settingsStep({ from, body, person }: { from: string; body: string; person: InboundPerson }): Promise<typeof HANDLED | undefined> {

  /**
   * 8.3 — the settings command, and the reply to it.
   *
   * Before the blast attachment, because a settings exchange is not an answer to
   * anybody's question and must not be filed as one — a parent who texts SETTINGS
   * while a Network Ask is open has not answered it.
   *
   * **The ambiguity this resolves is real.** A bare "5" means five a month here
   * and a five-year-old in the clarifying flow. Nothing in the words separates
   * them, so the records do: `awaitingSettingsChoice` asks which question was
   * actually last put to this person.
   */
  if (person) {
    if (isSettingsCommand(body)) {
      const current = await currentAllowance(person.person_id);
      await sendSms({
        to: from,
        body: settingsPrompt(current),
        category: "transactional",
        personId: person.person_id,
        template: SETTINGS_TEMPLATE,
        rich: { kind: "settings_allowance", card: settingsPromptCard(current) },
      });
      return HANDLED;
    }

    if (await awaitingSettingsChoice(person.person_id)) {
      const choice = parseAllowanceChoice(body);
      if (choice) {
        await setAllowance({
          personId: person.person_id,
          allowance: choice.allowance,
          mode: choice.mode,
        });
        await sendSms({
          to: from,
          body: settingsConfirmation(choice),
          category: "transactional",
          personId: person.person_id,
          template: "settings_confirmed",
        });
        console.info("[sms:inbound] allowance changed", { mode: choice.mode });
        return HANDLED;
      }
      /* Unreadable: fall through and treat it as an ordinary message. Re-sending
         the menu at somebody who wrote something else is how a service starts
         arguing with a parent. */
    }
  }
  return undefined;
}

/**
 * Step 3 — a recommendation captured over SMS, one question at a time.
 */
async function captureStep({ from, body, person }: { from: string; body: string; person: InboundPerson }): Promise<typeof HANDLED | undefined> {

  /**
   * 10.1 — adding a recommendation, one question at a time.
   *
   * **Before the blast attachment**, on the same reasoning as the settings
   * exchange: a capture is a conversation the *parent* started, and the message
   * in front of us is the answer to the question Pando asked them one text ago.
   * A Network Ask that lands mid-capture is unfortunate rather than ambiguous —
   * the parent can say NEVER MIND (never CANCEL, which is a carrier opt-out
   * and unsubscribes them from everything), and the 48-hour gap makes the
   * overlap rare.
   *
   * A caregiver is refused here and handed to the flow that can ask properly.
   * Invariants 14, 2 and 12 are three gates a text message cannot honestly pass,
   * and collecting the nomination badly would be worse than not collecting it.
   */
  if (person) {
    const capture = await openCapture(person.person_id);

    if (capture && isCaptureCancel(body)) {
      await cancelCapture(capture.capture_id);
      console.info("[sms:inbound] capture cancelled");
      await sendSms({
        to: from,
        body: captureCancelledSms(),
        category: "transactional",
        personId: person.person_id,
        template: "capture_cancelled",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      return HANDLED;
    }

    /**
     * 10.1's caregiver refusal, and **11.4's extension of it to a name**.
     *
     * `mentionsCaregiver` catches the words — "nanny", "sitter", "au pair". It
     * cannot catch the case 11.4 is actually about: a parent who answers "class"
     * and then names *a person*. "Ms. Diane" or "Diane Kovalenko" entered as an
     * activity would become a `shares` row with a person's name in it, published
     * to strangers with none of the caregiver apparatus — no 18+ question, no
     * consent, no invariant 1. The estimate's phrase for closing that is
     * "protecting the person regardless of capture path", and this is the path
     * with no human in the loop at capture time.
     *
     * **Only the strong signals refuse.** `looksLikePerson`'s weak
     * `personal_name` signal flags 1% of this market's real records before the
     * place-name veto and 0% after it, but a lexical rule cannot tell "Diane
     * Kovalenko" from "Marshall Fundamental" in general — so refusing on it
     * would one day turn away a legitimate business over SMS, where the parent
     * has no way to argue. An honorific or a bare possessive is near-impossible
     * to trigger by accident, and the cost of being wrong about one is a link to
     * a form that can take the nomination properly.
     *
     * It reuses the **same** redirect message, deliberately: there is one right
     * answer to "you are describing a person", and a second wording of it would
     * be a second thing to keep true.
     */
    /* A doctor or specialist is named by design — "Dr. Patel" is the answer — so
       that kind is not refused on a person's name, as the web flow does not flag
       one (five categories, 29 Oct). The caregiver words are still read above. */
    /* And on the kind question (13 Nov): "Ms. Lee on Lake Ave, she's amazing with shy kids" answered "is it an
       activity, a place…?" and was asked the same question again — her name is the answer to the careful form. */
    /* A sentence is read for its leading name too (13 Nov): "Ms. Lee on Lake Ave, she's amazing with shy kids" is
       a person by its first words, and whole it read as nobody — on the name step it was kept as the record's name. */
    const leading = (text: string) => {
      const whole = looksLikePerson(text);
      return whole.person ? whole : looksLikePerson(text.split(/,|;|\s(?:on|at|from|in)\s|\s-\s/)[0] ?? text);
    };
    const named =
      (capture?.step === "name" && capture.answers.kind !== "doctor") || capture?.step === "kind"
        ? leading(body)
        : { person: false as const };

    /**
     * ⚠ **And the same refusal for an offer made outside a capture**, which is
     * where it was missing until a walk of A4 found it.
     *
     * The gate above is `capture || isCaptureStart`, because the redirect was
     * written for 10.1's five-question script. So a parent who simply texted
     * *"I want to add our nanny Marisol, she is wonderful"* — no ADD first, no
     * capture open — sailed past it, was read as `ask_caregiver` (the rule-based
     * reading maps **any** caregiver word to that, with no notion of offering
     * versus asking), and came back as a **queued answer**. A nomination sitting
     * in the answers queue is a nomination nobody will process properly.
     *
     * `offersSomething` is what separates the two, and the asymmetry is worth
     * keeping: "any good nannies near Altadena?" and "we need a nanny three days
     * a week" carry no offer verb and are answered, held for a person because
     * `routeAnswer` treats anything caregiver-related as a permanent hold.
     */
    const offeringCaregiver =
      !capture && !isCaptureStart(body) && mentionsCaregiver(body) && offersSomething(body);

    if (
      ((capture || isCaptureStart(body)) &&
        (mentionsCaregiver(body) || (named.person && named.strong))) ||
      offeringCaregiver
    ) {
      if (capture) await cancelCapture(capture.capture_id);
      /* A caregiver or a named person: its words stay out of the trace (12 Nov). */
      traceSensitive();
      console.info("[sms:inbound] capture refused", {
        reason: offeringCaregiver
          ? "caregiver_offered"
          : named.person
            ? `named_person:${named.signal}`
            : "caregiver_words",
      });
      /* A person's name gets its own wording (25 Sep): the caregiver one says
         "for a nanny or sitter", which is wrong for a teacher or a coach. */
      const personNamed = !offeringCaregiver && !mentionsCaregiver(body) && named.person;
      await sendSms({
        to: from,
        body: personNamed ? namedPersonRedirectSms() : caregiverRedirectSms(),
        category: "transactional",
        personId: person.person_id,
        template: personNamed ? "capture_named_person_redirect" : "capture_caregiver_redirect",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      return HANDLED;
    }

    /* INTRO or DEEP is a command, not a capture answer: the capture stays open
       and the command is handled below (review, 21 Oct). */
    if (capture && !isCommand(body)) {
      /* A number or an email is never stored from a capture (invariant 13, 28
         Oct audit): it may be a person's, and the answer is written verbatim
         to the share and to sms_captures. */
      /* A name is one line: "Little Gym" then "also any swim lessons?" in one
         burst made the whole of it the record's name (review, 4 Nov). */
      const answer = readAnswer(capture.step, maskContactDetails(capture.step === "name" ? (body.split("\n")[0] ?? body) : body));
      if (answer.ok) {
        const value = "skipped" in answer ? null : answer.value;
        const saved = await saveAnswer(capture, value);
        if (saved) {
          if (saved.next) {
            await sendSms({
              to: from,
              body: CAPTURE_QUESTIONS[saved.next].prompt,
              category: "transactional",
              personId: person.person_id,
              rich: captureStepRich(saved.next, CAPTURE_QUESTIONS[saved.next].card),
              template: `capture_${saved.next}`,
              templateVersion: SMS_TEMPLATE_VERSION,
            });
          } else {
            const card = await saveCapturedCard(capture, saved.answers);
            if (card) {
              await sendSms({
                to: from,
                body: captureSavedSms(card.name),
                category: "transactional",
                personId: person.person_id,
                template: "capture_saved",
                templateVersion: SMS_TEMPLATE_VERSION,
              });
            }
            console.info("[sms:inbound] capture saved", { saved: card !== null });
          }
          return HANDLED;
        }
      } else {
        /* Unreadable on a closed step. The question is repeated **once, as
           itself** rather than rephrased or escalated — a parent who typed
           something the options do not contain has not made a mistake, and
           arguing about it is how a helpful service becomes a form.
           **Once** (13 Nov, a parent-eyes review): it was asked again for every message, so a question in Spanish,
           "asdfgh" and "who are you?" all got "is it an activity, a place…?". Asked twice and not answered, the
           capture is let go and this message is handled as itself. */
        if ((await repeatsOfLastOutbound(person.person_id, `capture_${capture.step}`)) >= 2) {
          await cancelCapture(capture.capture_id);
          console.info("[sms:inbound] capture let go", { step: capture.step });
          return undefined;
        }
        await sendSms({
          to: from,
          body: CAPTURE_QUESTIONS[capture.step].prompt,
          category: "transactional",
          personId: person.person_id,
          rich: captureStepRich(capture.step, CAPTURE_QUESTIONS[capture.step].card),
          template: `capture_${capture.step}`,
          templateVersion: SMS_TEMPLATE_VERSION,
        });
        return HANDLED;
      }
    }

    if (isCaptureStart(body) && (await beginCapture(from, person.person_id))) return HANDLED;
  }
  return undefined;
}

/**
 * Open a capture and ask its first question — ADD, and since 6 Nov a message
 * the classifier reads as offering a recommendation. False when none could be
 * opened (no database).
 */
async function beginCapture(from: string, personId: string, said = ""): Promise<boolean> {
  /* The kind the sentence already says is not asked again (13 Nov). */
  const kind = kindIn(said);
  const started = await startCapture(personId, false, kind ? { kind } : {});
  if (!started) return false;
  await sendSms({
    to: from,
    body: CAPTURE_QUESTIONS[started.step].prompt,
    category: "transactional",
    personId,
    rich: captureStepRich(started.step, CAPTURE_QUESTIONS[started.step].card),
    template: `capture_${started.step}`,
    templateVersion: SMS_TEMPLATE_VERSION,
  });
  return true;
}

/**
 * Step 4 — a reply to a Network Ask this parent was sent.
 */
async function attachStep({ from, body, person }: { from: string; body: string; person: InboundPerson }) {

  /* "No idea, sorry" to an open Ask is a PASS in words (6 Nov): the seat freed, nothing for a person to review. */
  if (person && declinesToAnswer(body) && (await openAskQuestion(from))) {
    const passed = await recordPass({ phone: from });
    if (passed.passed) {
      await sendSms({
        to: from,
        body: BLAST_DECLINE_THANKS,
        category: "transactional",
        personId: person.person_id,
        template: "blast_reply_declined",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      console.info("[sms:inbound] ask declined in words");
      return HANDLED;
    }
  }

  /* A request of their own on another subject, or about a child's health, is not their answer (26 Oct). */
  const ownRequest = async (text: string, question: string) => {
    const list = await focusOptions(marketOf(person));
    if (ownRequestNotAnAnswer(text, question, (t) => focusInQuestion(t, list))) return true;
    /**
     * ⚠ **Read, not matched** (26 Oct, the SMS lab). The words above catch
     * "we need…", "does anyone…" — and missed *"any good fencing classes for
     * kids near Altadena?"*, sent by a parent holding a swim Ask: it was
     * filed as her answer and thanked. A message shaped like a question is
     * read by the classifier, told the Ask it would be filed under; a new
     * request of their own is not an answer. A plain answer ("Rose Bowl,
     * the water is warm") costs no call; "have you looked at the YMCA
     * camp?" is read as the answer it is.
     */
    if (!/\?|\b(?:any|anyone|recommend|looking|need|where|which|who)\b/i.test(text)) return false;
    const reading = await classifyIntent({
      text,
      othersQuestion: question,
      context: { awaiting_blast_reply: false, known_person: true },
    });
    /* An answer only when the model is sure of it (28 Oct audit): "Any good
       toddler gymnastics classes in Pasadena?", from a recipient of a
       swim Ask, came back answer_blast at 0.6 and was filed as her answer
       — the topic guard sees both as activities. A question-shaped message
       the model is unsure of is the parent's own, and is answered. */
    /* No model at all: an answer, as before. A model that ran and fell under the
       floor (source "fallback") is the unsure case the line above means (6 Nov,
       the SMS lab: "also does anyone know a good dentist for kids?" came back at
       0.65, was counted an answer, and the dentist question was never answered). */
    if (!isIntentConfigured()) return false;
    return !(reading.source === "model" && reading.intent === "answer_blast" && reading.confidence >= 0.8);
  };

  /**
   * Their answer and a question of their own in one burst (review, 4 Nov, the
   * SMS lab): "the city pools at Rose Bowl Aquatics are cheapest" then "also,
   * does anyone know a good dentist for kids?" was judged whole, read as their
   * own request, and both were lost — the answer never filed, the question
   * never answered. Line by line, the answer lines are filed and the rest goes
   * on as their own message (\`remainder\`).
   */
  /* Sentence by sentence too (6 Nov, the SMS lab): "not fencing but have you tried the
     gymnastics at Arroyo? also does anyone know a good dentist for kids?" was one line,
     filed whole as her answer, and the dentist question was never answered. */
  const lines = body
    .split("\n")
    .flatMap((l) => l.split(/(?<=[?!.])\s+(?=[A-Za-z])/))
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 1 && !isCommand(body)) {
    const question = await openAskQuestion(from);
    if (question) {
      const own: string[] = [];
      const answer: string[] = [];
      for (const line of lines) ((await ownRequest(line, question)) ? own : answer).push(line);
      if (own.length > 0 && answer.length > 0) {
        const filed = await attachResponse({ phone: from, text: answer.join("\n") });
        if (filed.attached) {
          if (!filed.followUp) {
            await sendSms({
              to: from,
              body: BLAST_REPLY_THANKS,
              category: "transactional",
              personId: person?.person_id,
              template: "blast_reply_saved",
            });
          }
          console.info("[sms:inbound] ask reply split", { answer_lines: answer.length, own_lines: own.length });
          return { attached: filed, remainder: own.join("\n") };
        }
      }
    }
  }

  /* An exact INTRO or DEEP from somebody who is also a recipient of an open
     Network Ask is that command, not their answer to another parent's question
     (review, 21 Oct). */
  const attached = isCommand(body)
    ? { attached: false, followUp: false }
    : await attachResponse({ phone: from, text: body, ownRequest: (question) => ownRequest(body, question) });
  /* The reply is acknowledged once (25 Sep) — a follow-up appended to it is
     not, or two texts would earn two thank-yous. */
  if (attached.attached && !attached.followUp) {
    await sendSms({
      to: from,
      body: BLAST_REPLY_THANKS,
      category: "transactional",
      personId: person?.person_id,
      template: "blast_reply_saved",
    });
  }
  return { attached, remainder: null as string | null };
}

/**
 * Step 5 — the answer to a freshness ping or a "did it help?".
 */
async function repliesStep({ from, body, person, attached }: { from: string; body: string; person: InboundPerson; attached: Attached }) {

  /**
   * Three questions Pando may be waiting on, all answered with the word "yes":
   * 10.2's freshness ping, 9.1's "did it help?", and M7's automatic entry —
   * the offer a thin answer ends with, *"Want me to ask a few nearby parents
   * for more?"*.
   *
   * **They are resolved together, by which one was asked more recently.**
   * Nothing in the message separates them — the same collision as 8.3's bare
   * "5", and the same answer: the records decide, not the order of the code.
   * Resolving them by whichever `if` came first would silently refresh a
   * record when the parent was grading an answer, or start a Network Ask when
   * they were confirming one, and every one of those writes is invisible to
   * whoever made the mistake.
   *
   * A confirmation is worth more than a grade when both are open, and that falls
   * out of the timestamp rather than being asserted: a ping sent this morning
   * beats a prompt from four days ago.
   */
  let pingReply = readPingReply(body);
  /* A yes or no with a few words after it counts too ("no, we never went" — 5 Nov). */
  const helpedReply = leadingYesOrNo(body);
  let answeredSomething = false;

  /**
   * A sentence in reply to a freshness ping (6 Nov, `lib/server/ping-read.ts`):
   * read by the model against the record it asked about, only while a ping is
   * waiting and nothing else could claim the words. "Still good" and "no longer"
   * then take the same path as YES and NO; "not sure" is thanked and changes
   * nothing; anything else goes on to ordinary handling as before.
   */
  if (person && !attached.attached && pingReply === "unclear" && body.length <= 400) {
    /* "no, we stopped going, the coach left" reads as a leading no too: the ping
       has it when the ping is the newest thing waiting on a yes or no. */
    const [waiting, prompt, offer] = await Promise.all([
      pendingPing(from),
      helpedReply === null ? Promise.resolve(null) : pendingHelpedAnswer(from),
      helpedReply === null ? Promise.resolve(null) : pendingBlastOffer(from),
    ]);
    const when = (c: { asked_at: string | null } | null) => (c?.asked_at ? new Date(c.asked_at).getTime() : -1);
    if (waiting && when(waiting) >= Math.max(when(prompt), when(offer))) {
      const reading = await readPingReplyByModel(waiting.share_name, body);
      console.info("[sms:inbound] freshness read", { reading });
      if (reading === "still_good" || reading === "no_longer") {
        pingReply = reading;
      } else if (reading === "not_sure") {
        await sendSms({
          to: from,
          body: PING_NOT_SURE,
          category: "transactional",
          personId: person.person_id,
          template: "ping_not_sure",
          templateVersion: SMS_TEMPLATE_VERSION,
        });
        answeredSomething = true;
      }
    }
  }

  if (person && !attached.attached && !answeredSomething && (pingReply !== "unclear" || helpedReply !== null)) {
    const [ping, prompt, offer] = await Promise.all([
      pingReply === "unclear" ? Promise.resolve(null) : pendingPing(from),
      helpedReply === null ? Promise.resolve(null) : pendingHelpedAnswer(from),
      helpedReply === null ? Promise.resolve(null) : pendingBlastOffer(from),
    ]);

    const at = (v: string | null) => (v ? new Date(v).getTime() : 0);
    const asked = (c: { asked_at: string | null } | null) => (c ? at(c.asked_at) : -1);
    const latest = Math.max(asked(ping), asked(prompt), asked(offer));
    /**
     * ⚠ And the two newer offers, which have their own steps further down: a
     * yes to a deep dive or an introduction offered an hour ago must not grade
     * last week's answer, refresh a record or start a Network Ask (review,
     * 21 Oct). When one of them is the newest ask, this block passes.
     */
    /* ⚠ A "no" too, not only a "yes" (audit, 22 Oct): a "no" to a deep dive
       offered an hour ago marked an older ping's record "no longer worth it"
       for every parent who reads it. Any reply this block could claim is
       checked against the newer offers first. */
    const [deepOffer, introAt, clarifying] = helpedReply !== null || pingReply !== "unclear"
      ? await Promise.all([
          openDeepDiveOffer(person.person_id, DEEP_DIVE_OFFER_HOURS),
          openIntroOfferAt(person.person_id),
          pendingClarificationAt(person.person_id),
        ])
      : [null, null, null];
    /* And a clarifying question still open (review, 4 Nov): "no" to "How old
       are your kids? ... reply NONE" under the newest answer spent an older
       offer and was answered with nothing. Open only while the fact is missing. */
    const clarifyAt = clarifying && clarifying.question === nextQuestion(person.profile) ? at(clarifying.sent_at) : -1;
    const newerOffer = Math.max(deepOffer ? at(deepOffer.created_at) : -1, introAt ? at(introAt) : -1, clarifyAt);
    const ours = latest > newerOffer;

    if (!ours) {
      /* Said only when there is a newer offer to leave it for: a yes to nothing
         at all was logged as this too (26 Oct, the SMS lab). */
      if (newerOffer > -1) console.info("[sms:inbound] yes left for a newer offer", { deep: deepOffer !== null, intro: introAt !== null, clarifying: clarifyAt > -1 });
    } else if (ping && asked(ping) === latest) {
      const outcome = await applyPingReply(ping, pingReply);
      /* Enums only — never the record's name or the parent's words. */
      console.info("[sms:inbound] freshness", {
        reply: pingReply,
        kind: outcome?.kind ?? "unknown",
        vouched: outcome?.vouched ?? false,
      });
      /* Answered out loud (23 Sep) — only when the reply was recorded, so an
         unreachable database is never thanked for a write that did not happen. */
      if (outcome) {
        await sendSms({
          to: from,
          body: pingReply === "still_good" ? PING_STILL_GOOD : PING_NO_LONGER,
          category: "transactional",
          personId: person.person_id,
          template: "freshness_reply_saved",
          templateVersion: SMS_TEMPLATE_VERSION,
        });
      }
      answeredSomething = true;
    } else if (offer && helpedReply !== null && asked(offer) === latest) {
      /**
       * M7's automatic entry, and the order here is the idempotency.
       *
       * The offer is **claimed first** — `spendBlastOffer` is a conditional
       * UPDATE on `next_step = 'offer_blast'`, so a second yes matches nothing
       * and cannot create a second Ask for one question. Creating first and
       * spending afterwards would leave that window open. A claim that fails is
       * either an offer somebody already answered or an unreachable database,
       * and neither is a reason to start an Ask.
       *
       * A **no** spends it silently, on PASS's reasoning: they declined, and a
       * reply saying so is a message spent telling somebody Pando heard them
       * say nothing.
       *
       * The Ask is created as a `draft`: `targeted` does not carry
       * `always_human_review`, so nothing here marks it for review, and
       * nothing here sends it either — `blast.send` is still an admin
       * pressing a button, which is the whole pilot's shape.
       */
      const claimed = await spendBlastOffer(offer.answer_id);
      let created = false;

      if (claimed && helpedReply) {
        /* The Ask is about the place the question was about, worked out again
           from the question the same way the offer was (the geocode is
           cached), so its pool is that place's parents. */
        const asked = await placeForQuestion({ question: offer.question, profile: person.profile, marketId: person.market_id });
        const blast = await createBlast({
          askerId: person.person_id,
          question: offer.question,
          tier: GENERAL_TIER,
          neighborhood: asked.area,
          marketId: person.market_id,
        });
        created = blast.ok;
        /* Either way the parent hears back (22 Oct audit: a failed create was silence). */
        await sendSms({
          to: from,
          body: blast.ok ? ASK_STARTED : ASK_NOT_STARTED,
          category: "transactional",
          personId: person.person_id,
          template: blast.ok ? "ask_started" : "ask_not_started",
          templateVersion: SMS_TEMPLATE_VERSION,
        });
      }

      console.info("[sms:inbound] ask offer", { accepted: helpedReply, claimed, created });
      answeredSomething = true;
    } else if (prompt && helpedReply !== null) {
      const recorded = await recordHelped(prompt.answer_id, helpedReply);
      console.info("[sms:inbound] helped", { helped: helpedReply });
      if (recorded) {
        await sendSms({
          to: from,
          body: helpedReply ? HELPED_YES : HELPED_NO,
          category: "transactional",
          personId: person.person_id,
          template: "helped_reply_saved",
          templateVersion: SMS_TEMPLATE_VERSION,
        });
      }
      answeredSomething = true;
    }
  }

  /**
   * Both of the above run **after** the blast attachment, on the same reasoning
   * as the clarifying step: somebody answering a Network Ask is not also grading
   * last week's answer or confirming a record.
   *
   * And both refuse to guess. Anything that is not a plain yes or no leaves the
   * question open and falls through to ordinary handling — reading "it was
   * closed on Sunday" as a verdict would be a guess, and here a guess writes an
   * impact event and texts a third person.
   */

  /**
   * Deep Dive (21 Oct) — DEEP accepting an offer, the topic it asked for, or
   * "I want a deep dive". Read **before** the clarifying step, so "DEEP" is
   * never saved as a first name and a topic is never parsed for an area.
   */
  if (person && !attached.attached && !answeredSomething) {
    const step = await deepDiveStep({ personId: person.person_id, phone: from, body });
    if (step) {
      await runDeepDiveStep({ step, from, person });
      return HANDLED;
    }
  }

  /**
   * Introductions (21 Oct) — INTRO taking an offer, a yes to it, or "can you
   * introduce me to a parent who goes there?". After the deep-dive step, so a
   * yes to a deep-dive offer is that offer's; before the clarifying step, so
   * INTRO is never saved as a first name.
   */
  if (person && !attached.attached && !answeredSomething) {
    const intro = await introStep({ personId: person.person_id, phone: from, body });
    if (intro) {
      await sendSms({
        to: from,
        body: intro.reply,
        category: "transactional",
        personId: person.person_id,
        template: intro.template,
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      console.info("[sms:inbound] introduction", { template: intro.template });
      return HANDLED;
    }
  }
  return { answeredSomething };
}

/**
 * Step 6 — an answer to the clarifying question Pando asked.
 */
async function clarifyStep({ from, body, person, attached, answeredSomething }: { from: string; body: string; person: InboundPerson; attached: Attached; answeredSomething: boolean }) {

  /**
   * 5.4 — if Pando asked them something, this is the answer.
   *
   * Checked **after** the blast attachment, because a reply to a Network Ask is
   * the stronger claim on the message: somebody answering a question Pando put to
   * them is not also answering a clarifying question from last week.
   *
   * A reply that cannot be read stores nothing and is not asked again. One
   * refusal is a parent who did not want to answer, and asking twice is how a
   * helpful service becomes a form.
   */
  let clarified = false;
  let early: Awaited<ReturnType<typeof classifyIntent>> | null = null;
  /* With the agent on, it asks the profile questions in its own words and keeps the answers itself
     (`save_profile`, 14 Dec): the old questions' reader would take its replies as answers to questions it never sent. */
  if (person && !attached.attached && !answeredSomething && !(await agentEnabled(from))) {
    const pending = await pendingClarification(person.person_id);
    /**
     * ⚠⚠ **A clarifying question is open only while the fact it asks for is
     * still missing** (21 Sep), and without that it was open for a week and
     * ate everything short.
     *
     * `pendingClarification` reads the last outbound `clarify_*` template, and
     * **nothing ever closed it** — so every later message of twelve words or
     * fewer was re-read as an answer to a question already answered. Measured
     * on the live relay: one *"what's fun for toddlers"* exchange, three short
     * replies afterwards, and **three `children` rows all born 2022** for one
     * four-year-old. The `on conflict do nothing` in `saveClarification` reads
     * like the guard against that and is inert, because `children` has no
     * unique key on purpose — twins are a supported answer (10 Sep).
     *
     * The close is the records rather than a new column, which is this
     * pipeline's own rule: `nextQuestion` already computes what is still
     * unknown, so a pending question the profile has since answered is simply
     * no longer pending. It closes itself whichever way the fact arrived —
     * over SMS, or in the web profile between two texts.
     */
    /* While the fact it asks for is missing (25 Nov, `stillMissing`) — not only while it is `nextQuestion`'s,
       which left an adult's "Altadena" unread when the area was asked before the children's ages. */
    const open = pending !== null && stillMissing(person.profile, pending);
    /**
     * ⚠ A short question is not a first name (review, 21 Oct): "swim lessons"
     * was saved as *Swim* and never answered. A reply that names a topic, a
     * place or an age, or asks for more, is a question. `parseFirstName`
     * refuses the acknowledgements ("cool", "got it").
     */
    const aQuestion =
      pending === "first_name" &&
      (asksForMore(body) ||
        bandsInQuestion(body).length > 0 ||
        placePhraseIn(body) !== null ||
        focusInQuestion(body, await focusOptions(marketOf(person))) !== null);
    /**
     * ⚠ **A sentence is read before it is taken as the answer** (26 Oct).
     * `isClarifyingAnswer` is shape only — no "?" and twelve words or fewer —
     * so with "How old are your kids?" open, *"I want to make a deep research
     * against these top 5 schools"* was stored as a child aged 5, thanked, and
     * the request itself was dropped. A short reply ("10", "3 and 7",
     * "Pasadena", "Maya") stays the no-model fast path; anything longer is read
     * by the classifier, told what Pando asked, and a new request is not an
     * answer however many numbers it holds. The reading is kept for the step
     * below, so the message costs one model call, not two.
     */
    const longReply = body.trim().split(/\s+/).length > 3;
    /**
     * ⚠ **Said without being asked** (26 Oct, the SMS lab): *"my son is 7 and my
     * daughter is 4"*, sent when no question was open, read `unclear` and was
     * answered "roughly how old is your child?" — the fact they had just given.
     * When the profile still lacks the ages or the area, a message the
     * classifier does not read as a request is offered to that question's
     * parser too; it stores only what parses. Never the first name: a stray
     * word taken as a name is the 21 Oct "Swim" mistake.
     */
    const unasked = !open ? nextQuestion(person.profile) : null;
    /* An age said unasked must say whose it is: a bare "3", with nothing open, is
       not one (26 Oct, the chat lab — it was stored as the child's age). */
    const saysAChild =
      /\b(?:son|sons|daughter|daughters|kid|kids|child|children|boy|girl|toddler|baby|twins?|year|years|yr|yrs|yo|months?|turns?|turning)\b|\b(?:she|he)(?:'s|’s| is)\s+\d/i.test(body);
    const volunteered =
      unasked === "neighborhood" || (unasked === "child_age" && saysAChild) ? unasked : null;
    /* Several texts in a row (4 Nov, `inbound-burst.ts`) are read by the model
       however short each is — and even with a "?" in them: "7" then "any
       science camps?" is an answer and a request (review, 4 Nov). */
    const severalLines = body.includes("\n");
    /* A longer reply with a "?" too: "she's 7, any science camps?" answers and asks (review, 4 Nov). */
    if (((open && pending && !aQuestion && (longReply || severalLines)) || volunteered) && (isClarifyingAnswer(body) || severalLines || longReply)) {
      const exchange = await lastExchangeFor(from);
      early = await classifyIntent({
        text: body,
        lastQuestion: exchange?.question ?? null,
        lastAnswer: exchange?.answer ?? null,
        /* The rest of the conversation too, as routeStep gives it: this reading is the one it reuses (review, 4 Nov). */
        /* Not only after a question in the last three days (25 Nov, as routeStep). */
        earlier: !exchange?.held ? await earlierExchangesFor(from) : [],
        memory: !exchange?.held ? await memoryFor(person.person_id) : [],
        askedThem: open && pending ? CLARIFYING_COPY[pending] : null,
        context: { awaiting_blast_reply: false, known_person: !person.created },
      });
    }
    /* A clarifying reply read as sensitive may end the turn here, before routeStep marks it (review, 12 Nov). */
    if (early?.sensitive) traceSensitive();
    const newRequest =
      early !== null && early.intent !== "answer_blast" && early.intent !== "chitchat" && early.intent !== "unclear" && early.intent !== "settings";
    const question = open && pending ? (aQuestion ? null : pending) : volunteered;
    /**
     * ⚠ **An answer that also asks for more** (4 Nov, the SMS lab): with "how
     * old is your child?" open after a camps answer, *"Pasadena"* and *"she's 7
     * and loves science"* came in together, the age was saved, and Pando said
     * "thanks — roughly where do you live?": the town in the same message
     * ignored, and the science never asked about. The classifier now reads such
     * a reply as the request it refines (`standalone`: summer camps for a 7
     * year old who loves science, in Pasadena), and the request is answered by
     * the step below. The facts in it are kept on the way — but only the ones
     * that say what they are: an age said about a child (`saysAChild`), a town
     * the market knows. A number in a request is not an age (26 Oct).
     */
    if (newRequest && question && early?.standalone && !early.sensitive) {
      /* Only the question Pando asked, never one volunteered: a town in a request
         ("what about swim in Arcadia") is where they asked about, not where they
         live (review, 4 Nov). */
      /* …except the child's age said about the child (27 Nov, the SMS lab): "She is 3, we live in Pasadena" after a
         held babysitter question was not kept, and the next question asked the age again. An age said about a child
         is not a place asked about; only the age is taken (`only: "child_age"`), never the town. */
      const kept =
        open && pending === question
          ? await saveFactsIn(person, body, { saysAChild, only: question })
          : question === "child_age" && saysAChild
            ? await saveFactsIn(person, body, { saysAChild, only: "child_age" })
            : [];
      console.info("[sms:inbound] clarification", { question, saved: kept.length > 0, asked: question === pending, refines: true });
      return { clarified, early };
    }
    /* ⚠ `isClarifyingAnswer` is what stops a new question being eaten by the
       age parser — see its own header. Without it, a question with a number in
       it stored the number and returned before answering anything. */
    /* An age only when it reads as one (review, 4 Nov): a bare number or numbers,
       an age said about a child, or "no kids" — "top 3" stored a 3 year old. */
    /* "18 months", "he's 18 months old" — an age in months, when the age is what Pando asked (18 Nov). */
    const monthsAsked = open && pending === "child_age" && AGE_IN_MONTHS.test(body.split("\n")[0] ?? "");
    const ageReads =
      question !== "child_age" ||
      BARE_AGES.test(body.split("\n")[0] ?? "") ||
      monthsAsked ||
      (saysAChild && !DURATION.test(body)) ||
      declinesChildren(body);
    if (question && !newRequest && isClarifyingAnswer(body) && ageReads) {
      const saved = await saveClarification({
        personId: person.person_id,
        question,
        text: body,
        areas: question === "neighborhood" ? await marketAreas(marketOf(person)) : undefined,
      });
      /* One reply can answer more than was asked: an age and the town together. */
      const alsoKept = saved ? await saveFactsIn(person, body, { saysAChild, profile: withAnswer(person.profile, question, body) }) : [];
      console.info("[sms:inbound] clarification", { question, saved, asked: question === pending, also: alsoKept.length });
      /* Only a reply that *was* an answer is spent. An unreadable one stores
         nothing and is not asked again — and it may well be a question, which is
         what the step below is for. */
      clarified = saved;
      /**
       * And it is answered out loud. See `CLARIFY_THANKS`: the parent did what
       * was asked, and until today the whole of Pando's reply was to stop
       * talking. One outbound for one inbound, as everywhere else on this path.
       */
      /**
       * The age a held question was waiting for (18 Nov, `asksAgeFirst`): the
       * question is answered now, with the age in it, instead of a thank-you —
       * that was the point of asking. The next profile question waits for a later
       * answer, as everywhere: one ask per message.
       */
      /* The profile once this reply is kept — what the access model still owes before the held question (25 Nov). */
      const profileAfter = alsoKept.reduce((profile, q) => withAnswer(profile, q, body), withAnswer(person.profile, question, body));
      const areaOwed =
        saved &&
        question === "child_age" &&
        !profileAfter.neighborhood &&
        !profileAfter.pending_place &&
        (await hasAskedBefore(person.person_id)) &&
        (await pendingClarificationAt(person.person_id))?.question !== "neighborhood";
      /**
       * The area a held question was waiting for (25 Nov, `profileFirst`): with
       * the ages known, the question is answered now — with the person read
       * again, so the answer is placed where they just said they live.
       */
      if (saved && question === "neighborhood") {
        const held = await openQuestion(person.person_id);
        if (held && held.turns.length > 0) {
          await closeQuestion(held.id, "resolved");
          console.info("[sms:inbound] held question answered with the area");
          await answerQuestion({
            from,
            body: combined(held, ""),
            person: (await ensureInboundPerson({ phone: from })) ?? person,
            caregiverIntent: false,
            sensitive: false,
          });
          return { clarified: true, early };
        }
      }
      /* With the area still owed (a second question, 25 Nov), the held question waits: the thanks below asks where they live. */
      if (saved && question === "child_age" && !areaOwed) {
        const held = await openQuestion(person.person_id);
        if (held && held.turns.length > 0) {
          await closeQuestion(held.id, "resolved");
          console.info("[sms:inbound] held question answered with the age");
          await answerQuestion({
            from,
            body: withAgeSaid(combined(held, ""), parseAges(body)),
            person,
            caregiverIntent: false,
            sensitive: false,
          });
          return { clarified: true, early };
        }
      }
      if (saved) {
        /**
         * Thanked, and the next question asked in the same message while the
         * profile still misses something (21 Oct) — the profile is built over
         * SMS, one answer at a time, without a trip to the web.
         *
         * Still one question per message, and still remembered by template:
         * when a question rides along the outbound is `clarify_<next>`, so the
         * next reply is read against it exactly as the first was. With nothing
         * left to ask it is ⚠ deliberately outside the `clarify_%` namespace
         * `pendingClarification` matches on: that reply is not a question, and a
         * template that happened to close the exchange by being named like one
         * would be an accident holding the mechanism up.
         */
        const next = nextQuestion(alsoKept.reduce((profile, q) => withAnswer(profile, q, body), withAnswer(person.profile, question, body)));
        const choice = question === "participation" ? parseAllowanceChoice(body) : null;
        const reply = clarifyReply({
          question,
          text: body,
          next,
          confirmed: choice ? settingsConfirmation(choice) : undefined,
        });
        /* The participation question, when it is the one asked next, carries its three levels as buttons;
           the age question its "No kids" (3 Nov). */
        const card = participationCard(reply);
        const ageCard = childAgeCard(reply);
        await sendSms({
          to: from,
          body: reply,
          category: "transactional",
          personId: person.person_id,
          rich: card
            ? { kind: "settings_allowance", card }
            : ageCard
              ? { kind: "child_age", card: ageCard }
              : undefined,
          template: next ? clarifyTemplate(next) : "clarification_saved",
          templateVersion: SMS_TEMPLATE_VERSION,
        });
      }
    }
  }
  return { clarified, early };
}

/**
 * The facts a reply carries beyond the one asked (4 Nov): the children's ages
 * and the town, each still missing from `profile`, each saved only if it
 * parses. Never the first name or the participation choice: a stray word is
 * not a name (21 Oct). `only` limits it to one question. The questions it
 * answered, in order.
 *
 * ⚠ An age only when it is said about a child, or is the whole first line when
 * the age was the question asked, and never from a message with a duration
 * in it or one that starts "no"/"not yet" (review, 4 Nov): "a camp for 5
 * days" was a newborn, "a 2 week camp" another, and "no, my daughter wants
 * something artsy" was stored as "no kids".
 */
const DURATION = /\b\d+\s*(?:-\s*\d+\s*)?(?:days?|weeks?|wks?|months?|mos?|hours?|hrs?|sessions?|times?|nights?)\b/i;
const BARE_AGES = /^\s*\d{1,2}(?:\s*(?:,|and|&)\s*\d{1,2})*\s*$/i;
/* An age said in months, alone or about the child: "18 months", "he's 18 mo", "Jasper is 18 months old". */
const AGE_IN_MONTHS = /^\s*(?:(?:he|she)(?:'s|’s|\s+is)|[A-Za-z]+\s+is|about|almost|nearly|just)?\s*\d{1,2}\s*(?:months?|mos?|mo)\b(?:\s+old)?\s*[.!]?\s*$/i;

async function saveFactsIn(
  person: NonNullable<InboundPerson>,
  body: string,
  { saysAChild, profile = person.profile, only }: { saysAChild: boolean; profile?: KnownProfile; only?: ClarifyingQuestion },
): Promise<ClarifyingQuestion[]> {
  const ageSafe =
    (saysAChild || (only === "child_age" && BARE_AGES.test(body.split("\n")[0] ?? ""))) && !declinesChildren(body) && !DURATION.test(body);
  const missing = (q: ClarifyingQuestion) =>
    q === "child_age" ? profile.child_birth_years.length === 0 && !profile.children_declined : !profile.neighborhood && !profile.pending_place;
  const kept: ClarifyingQuestion[] = [];
  /* Each tried on its own: an age that does not parse does not stop the town (review, 4 Nov). */
  for (const q of only ? [only] : (["child_age", "neighborhood"] as const)) {
    if ((q !== "child_age" && q !== "neighborhood") || !missing(q) || (q === "child_age" && !ageSafe)) continue;
    const saved = await saveClarification({
      personId: person.person_id,
      question: q,
      text: body,
      areas: q === "neighborhood" ? await marketAreas(marketOf(person)) : undefined,
    });
    if (!saved) continue;
    kept.push(q);
    profile = withAnswer(profile, q, body);
  }
  return kept;
}

/**
 * Where a rewritten follow-up's place is read from: the parent's own words,
 * never the rewrite (28 Oct) — this message first, then their earlier
 * questions, newest first, with the ones whose place the rewrite carries put
 * ahead (review, 4 Nov). "Going back to the swim lessons" after "swim lessons
 * in Altadena" and then "piano in Pasadena" is about Altadena; reading the
 * last question first searched near Pasadena.
 */
function placeSources(body: string, rewritten: string, earlierWords: string[]): string[] {
  const carried = (text: string) => {
    const phrase = placePhraseIn(text);
    return phrase !== null && rewritten.toLowerCase().includes(phrase.toLowerCase());
  };
  /* Several texts: the last line first, so "sorry, Arcadia" after "swim in Altadena" is Arcadia (review, 4 Nov). */
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  return [...(lines.length > 1 ? [...lines].reverse() : [body]), ...earlierWords.filter(carried), ...earlierWords.filter((t) => !carried(t))];
}

/**
 * Step 7 — the exchange still open, "more", and a bare opener.
 */
async function openQuestionStep({ from, body, person, attached, answeredSomething, clarified }: { from: string; body: string; person: InboundPerson; attached: Attached; answeredSomething: boolean; clarified: boolean }) {

  /**
   * 5.3 — the reading, and it is the model's now.
   *
   * The comment this replaces said the model was deliberately not called
   * "because nothing consumes the answer — 5.7 is the consumer and it does not
   * exist", and promised that when 5.7 landed this would become
   * `classifyIntent` with the fallback unchanged underneath. That is exactly what
   * happened: `classifyIntent` answers from **context first and without a round
   * trip** when Pando is already waiting on this person, falls back to the same
   * rules when `ANTHROPIC_API_KEY` is unset, and `applyThreshold` drops a
   * low-confidence or invented intent back to them too.
   *
   * `awaiting_blast_reply` comes from whether the reply actually attached to an
   * open blast, which is the records answering rather than the words — the
   * strongest signal there is, and free.
   *
   * Logged as an enum. Never the message (invariant 7).
   */
  /**
   * The question so far, when there is one.
   *
   * `classifyIntent` has taken a `recent` array since the day it was written and
   * **nothing had ever passed one**, because there was nowhere to read it from:
   * `message_log` deliberately holds no message bodies. `pending_questions`
   * (`drizzle/0035`) is that somewhere, and it exists only for a question Pando
   * could not read — it is opened on `unclear` and closed the moment the
   * exchange makes sense.
   */
  const pending = person ? await openQuestion(person.person_id) : null;

  /**
   * "Any others?" - more of what Pando just answered (29 Sep).
   *
   * Pando answered a question and remembered nothing of having done so, so a
   * parent who wrote "what else?" was read as a message with no subject: small
   * talk, or a request for detail. The answer they wanted was the next-best
   * records for the *same* question, which retrieval already returns ranked.
   *
   * Only when nothing else has claimed the message (no open question, no blast
   * reply attached), and only when it is plainly *more of the same*: a message
   * that names an age, a place or a different topic is a new question and takes
   * the ordinary path. The previous answer must have been **sent** - see
   * `priorAnswersFor`.
   */
  /* Never after another step already answered this message: one reply per
     inbound (review, 21 Oct). */
  if (pending === null && !attached.attached && !answeredSomething && !clarified && asksForMore(body)) {
    const prior = await priorAnswersFor(from);
    if (prior) {
      const list = await focusOptions(marketOf(person));
      const before = focusInQuestion(prior.question, list);
      const now = focusInQuestion(body, list);
      const careBefore =
        answerMentionsCaregiver(prior.question) ||
        (before !== null && CARE_TOPICS.includes(before));
      const newSubject =
        bandsInQuestion(body).length > 0 ||
        placePhraseIn(body) !== null ||
        (now !== null && now !== before) ||
        (answerMentionsCaregiver(body) && !careBefore);
      if (!newSubject) {
        console.info("[sms:inbound] asked for more", { answers: prior.texts.length });
        /* The agent (11 Dec, behind `pando_agent`) answers "tell me more about the first one" from what it
           offered (`answers.agent_state`) — never after a care or sensitive answer, which a person reads. */
        if (
          person &&
          !careBefore &&
          prior.holdReason !== "sensitive" &&
          prior.holdReason !== "caregiver" &&
          (await agentEnabled(from)) &&
          (await agentAnswer({ from, body, person, intent: "ask_recommendation", standalone: null, forSelf: person.profile.children_declined === true }))
        ) {
          return HANDLED;
        }
        await answerQuestion({
          from,
          body: prior.question,
          person,
          caregiverIntent: careBefore || prior.holdReason === "caregiver",
          /* Held as the first answer was: a sensitive question's "any others?"
             is just as sensitive (22 Oct audit). */
          sensitive: prior.holdReason === "sensitive",
          more: { texts: prior.texts, shareIds: prior.shareIds },
        });
        return HANDLED;
      }
    }
  }

  /**
   * "Can I ask a question?" is not a question (30 Sep).
   *
   * It has a question mark, so every reading of it leans towards answering, and
   * retrieval reads no subject - so it was answered with the best-ranked record
   * in the market, unasked-for and with nothing to justify it. Decided before
   * the classifier, because the classifier is what gets it wrong. Only when
   * nothing else has claimed the message: a reply to an Ask or to a question
   * Pando put is never an opener.
   */
  if (!attached.attached && !answeredSomething && !clarified && asksWhoPandoIs(body)) {
    /* A new number has just had the welcome, which says who Pando is (2 Dec). */
    if (person?.created) return HANDLED;
    await sendSms({
      to: from,
      body: WHO_REPLY,
      category: "transactional",
      personId: person?.person_id,
      template: "who_reply",
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    console.info("[sms:inbound] answered who Pando is");
    return HANDLED;
  }
  if (!attached.attached && !answeredSomething && !clarified && isBareOpener(body)) {
    if (person?.created) return HANDLED;
    await sendSms({
      to: from,
      body: OPENER_REPLY,
      category: "transactional",
      personId: person?.person_id,
      template: "opener",
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    console.info("[sms:inbound] answered an opener");
    return HANDLED;
  }
  return { pending };
}

/**
 * Step 8 — what the text asks for, read once, and the answer that follows.
 * Last, so a bare `return` here ends the turn as it did inline.
 */
async function routeStep({ from, body, person, attached, answeredSomething, clarified, early, pending, fromMedia }: { from: string; body: string; person: InboundPerson; attached: Attached; answeredSomething: boolean; clarified: boolean; early: Awaited<ReturnType<typeof classifyIntent>> | null; pending: Awaited<ReturnType<typeof openQuestion>> | null; fromMedia: boolean }): Promise<void> {

  /* Read once: a new request the clarifying step already read is that reading. */
  const exchange = person && !attached.attached ? await lastExchangeFor(from) : null;
  /* The rest of the conversation (4 Nov): the questions before that one. Not
     after a held one — a follow-up to it is not rewritten (below).
     ⚠ Also when nothing was asked in the last three days (25 Nov): this read
     `exchange && …`, so a parent back after four days had neither the week's
     questions nor the 90-day memory shown at all — the windows the developer
     asked for (4 Nov, 12 Nov) only ever reached a conversation already under way. */
  const readsHistory = person !== null && !attached.attached && !exchange?.held;
  const earlier = readsHistory ? await earlierExchangesFor(from) : [];
  /* And what came before those, compacted (12 Nov) — then the exchanges that
     have just left the window are folded in, after this reading, so the turn
     never waits on it. */
  const memory = readsHistory ? await memoryFor(person?.person_id) : [];
  if (person) void foldMemory(person.person_id, from);
  const reading = early && early.intent !== "answer_blast" && !attached.attached ? early : await classifyIntent({
    text: body,
    recent: contextFor(pending),
    /* What "compare these" points at (26 Oct): the question last answered —
       and, since 28 Oct, the answer, so "the first one" has a name. */
    lastQuestion: exchange?.question ?? null,
    lastAnswer: exchange?.answer ?? null,
    earlier,
    memory,
    family: familyLine(person?.profile.child_birth_years ?? [], new Date().getFullYear()),
    context: {
      awaiting_blast_reply: attached.attached,
      /* Not hardcoded: `created` is true only for a number Pando had never seen,
         and the fallback treats a stranger's short message as unreadable rather
         than as small talk — guessing at a first message costs the most. */
      known_person: person !== null && !person.created,
    },
  });
  console.info("[sms:inbound] read as", {
    intent: reading.intent,
    source: reading.source,
    /* A boolean, so invariant 7 is untouched — and the one field that decides
       whether a health question is read by a person. It has been wrong once
       already and was invisible in the log while it was. */
    sensitive: reading.sensitive,
    attached: attached.attached,
  });
  /* No words of a sensitive turn leave with its trace (12 Nov, `traceSensitive`). */
  if (reading.sensitive) traceSensitive();

  /**
   * 5.5 → 5.6 → 5.7 → 5.8, finally joined to the door they come in through.
   *
   * Every one of those was built and tested and **reachable from nothing**: the
   * chain ended at the log line above, so a parent who texted Pando a question
   * was read, classified, and answered with silence. It was never a
   * Slack-versus-Twilio difference — both transports call this function, so
   * Twilio was exactly as quiet.
   *
   * Only a message nothing else has claimed gets here. A blast reply, a freshness
   * "yes", a settings choice and a clarifying answer were each a reply to
   * something Pando asked, and treating one as a fresh question is the mistake
   * the whole ordering above exists to prevent.
   */
  if (attached.attached || answeredSomething || clarified) return;

  /**
   * Pando could not tell what they want, so it asks — rather than going quiet.
   *
   * ⚠ **Silence was the old behaviour**, and it was the worst of the three ways
   * a message could vanish here: `unclear` is by definition the parent whose
   * sentence did not land, and they got nothing back and no way to know the
   * number was alive. 5.3's own design says `unclear` and `chitchat` are
   * different answers *because* the first belongs with a person; this is the
   * route there, with two attempts at reading it first.
   *
   * The turn is remembered before the reply, so the **next** message is read
   * together with this one — which is the whole point, and what finally gives
   * `classifyIntent`'s `recent` parameter something to receive.
   *
   * ⚠ Only for somebody Pando has a row for. A cold number reaching here is
   * rare (5.9 creates the person on the first inbound) and has nothing to attach
   * a question to; it still gets the reply, just no memory of it.
   */
  /**
   * ⚠ **`chitchat` counts too, but only mid-exchange** — and this is the hole the
   * first live walk found. "hmm" was read as `unclear` and answered; the follow-up
   * *"stuff for the kids"* came back `chitchat`, fell straight through, and the
   * parent got silence in the middle of a conversation Pando had started. That is
   * the very failure this branch exists to end, one intent along.
   *
   * The principle is the pipeline's own and is already written into
   * `awaiting_blast_reply`: **the records beat the words.** Pando asked a
   * question one text ago, so whatever comes back is an attempt at answering it,
   * however the sentence reads. With nothing open, `chitchat` stays what it is —
   * a greeting is not a request, and answering one with "what are you looking
   * for?" would be Pando starting an interrogation nobody asked for.
   *
   * `contribute` is deliberately **not** included even mid-exchange: "we loved
   * Little Gym" is a real offer, and reading it as an unreadable turn would lose
   * a contribution to ask a question.
   */
  /**
   * ⚠ **What the words say outranks what kind of message it is** (25 Sep).
   *
   * The recorded M5/M6 walk sent *"our old sitter Rosa yelled at my son and
   * lied to me about it"*: on one run the model read it as a question and it
   * was held and flagged; on the next it read it as an *offer* and Pando
   * replied *"thanks! A few taps captures it properly - ages, cost, whether
   * you'd recommend it"*, with no flag. The intent is probabilistic; the
   * allegation and health nets are not, so they decide first for anything that
   * is not already a question (which gets the same treatment in
   * `answerQuestion`, with its answer as the flag's subject). The subject here
   * is the person, like `unreadable_question`, because there is no answer row.
   */
  if (reading.intent !== "ask_recommendation" && reading.intent !== "ask_caregiver") {
    /* An offer the rules find ordinary is not escalated on the model's flag
       alone (28 Oct audit): "Marisol watched our two kids for 3 years, highly
       recommend her, text her at 626-…" was flagged sensitive as "a claim about
       a named person", answered with 911 and 988, and stored with her number.
       Praise is an offer and goes to the offer's path, which stores nothing;
       an allegation or a health worry is caught by the rules, which still
       decide first. */
    const ruled = classifyDemand(body, null);
    /* A reply inside a conversation the agent answered with care (12 Dec — "Just planning ahead" after
       Janet's Christmas Eve question met the crisis list): the model's flag alone does not lift it when
       no rule and no medical word reads it (`agentMayAnswer`); the agent's door below answers it with
       the same care. With the agent off, or anything a rule reads, nothing changes. */
    /* And any reply in a conversation the agent is having, answered with "sensitive" care (14 Dec, `careInConversation`). */
    const careBefore = person && ruled === "ordinary" && reading.sensitive ? await careInConversation(from) : null;
    const carried = careBefore !== null && agentMayAnswer(body, true, careBefore) !== null && (await agentEnabled(from));
    const urgent =
      (reading.intent === "contribute" || carried) && ruled === "ordinary" ? ruled : escalateSensitivity(ruled, reading.sensitive);
    if (urgent === "high_stakes" || urgent === "named_allegation") {
      traceSensitive();
      if (person) {
        await withDb(async (db: Db) => {
          await writeFlagIfNew(db, {
            severity: "escalation",
            reason: urgent === "high_stakes" ? "high_stakes_demand" : "named_allegation",
            subject_kind: "person",
            subject_id: person.person_id,
            person_id: person.person_id,
            /* A phone number or an email in it is somebody's contact detail,
               which is never stored (invariant 13, 28 Oct audit). */
            excerpt: maskContactDetails(body).slice(0, 500),
          });
          return true;
        });
      }
      if (pending) await closeQuestion(pending.id, "resolved");
      await sendSms({
        to: from,
        body: urgent === "high_stakes" ? highStakesReply(marketConfig(marketOf(person)).crisis, highStakesKind(body)) : allegationReply(marketConfig(marketOf(person)).crisis),
        category: "transactional",
        personId: person?.person_id,
        template: urgent === "high_stakes" ? "answer_high_stakes" : "answer_allegation",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
      console.info("[sms:inbound] sensitive non-question", { intent: reading.intent, class: urgent });
      return;
    }
  }

  /**
   * "Actually leave it" after a yes to asking parents (stage 4, 12 Dec — A1: it met the SETTINGS menu, read
   * as a request about the allowance). The Ask they started in the last day is cancelled while Pando's
   * team has not sent it (`cancelOpenAsk`), and the agent says so; one already sent is said to be out.
   * Whatever the classifier read, a whole message that takes it back is this, when there is an Ask to take —
   * so it runs before the agent's door for small talk (the lab, 12 Dec: read as chitchat, the agent said
   * "I'll drop the question" while the Ask stayed waiting).
   */
  if (person && !person.created && !fromMedia && takesItBack(body) && (await agentEnabled(from))) {
    const outcome = await cancelOpenAsk(person.person_id);
    console.info("[sms:inbound] leave it", { outcome });
    /* Nothing to cancel — only an offer to ask was open (14 Dec, L7: "Actually leave it, I'll just ask at drop-off"
       met the SETTINGS menu): the agent answers it as what it is, and its reply is the newest, so the old offer
       is no longer one a later "yes" could accept (`pendingBlastOffer`). */
    if (
      await agentAnswer({ from, body, person, intent: "chitchat", standalone: null, forSelf: false, note: outcome === "cancelled" ? "ask_cancelled" : outcome === "already_sent" ? "ask_already_sent" : null })
    ) {
      if (pending) await closeQuestion(pending.id, "resolved");
      return;
    }
  }

  /**
   * The conversational agent's first door (11 Dec, docs/plans/2026-12-11-pando-agent.md, A4), behind
   * `app_settings.pando_agent` — off unless an admin switched it on: small talk, an unclear message and a
   * bare "yes" nobody asked for, mid-conversation. Everything above (keywords, a reply to something Pando
   * asked, the emergency and allegation nets) has already run. A question takes the second door, at the
   * end of this function, after the profile-first gates (25 Nov) — the access model is not the agent's to
   * skip. When the agent cannot answer it returns false and the message goes on as before — never silence.
   */
  const agentChats =
    person !== null &&
    !person.created &&
    !fromMedia &&
    !exchange?.held &&
    (reading.intent === "unclear" ||
      reading.intent === "chitchat" ||
      /* A bare "yes" read as a reply to an Ask nobody sent them (the lab, 11 Dec: "Yes" after "Want more
         ideas for tomorrow?" met the introduction text). Somebody who was asked keeps the old path below. */
      reading.intent === "answer_blast");
  if (agentChats && person && (await agentEnabled(from)) && !(reading.intent === "answer_blast" && (await askedRecently(from)))) {
    const forSelf = reading.for_whom === "self" || (reading.for_whom !== "child" && person.profile.children_declined === true);
    /* Inside a conversation answered with care, the same care (12 Dec, stage 3). */
    const care = await lastAgentCare(from);
    if (await agentAnswer({ from, body, person, intent: reading.intent, standalone: reading.standalone ?? null, forSelf, care })) {
      if (pending) await closeQuestion(pending.id, "resolved");
      return;
    }
  }

  /**
   * "We went to Kidspace yesterday, he loved the water play!" (B7, 12 Dec) met the ADD form's list of
   * categories. With the agent on, a told experience is answered as a person would — glad with them, and
   * the invitation to share it (ADD) as its one question. An explicit offer ("I want to recommend…") still
   * starts the form at once below (6 Nov), and so does care, which is the careful form's.
   */
  if (
    reading.intent === "contribute" &&
    person &&
    !person.created &&
    !fromMedia &&
    !offersSomething(body) &&
    !mentionsCaregiver(body) &&
    classifyDemand(body, null) === "ordinary" &&
    (await agentEnabled(from)) &&
    (await agentAnswer({ from, body, person, intent: "contribute", standalone: null, forSelf: false, note: "shared_experience" }))
  ) {
    if (pending) await closeQuestion(pending.id, "resolved");
    return;
  }

  /**
   * A deep dive asked for in the parent's own words (26 Oct) — the classifier's
   * reading, with the subject it resolved ("these top 5" → the last question's
   * subject). After the sensitive non-question net above, so an allegation
   * phrased as "compare these" is still held; the subject is then read for care
   * and sensitivity again before "On it". Unconfigured or refused: answered as
   * an ordinary question about the same subject.
   */
  if (reading.intent === "deep_dive" && person) {
    if (pending) await closeQuestion(pending.id, "resolved");
    const step = await requestDeepDive({ personId: person.person_id, phone: from, subject: reading.subject ?? null });
    if (step) {
      await runDeepDiveStep({ step, from, person });
      return;
    }
    const subject = reading.subject ?? (await lastQuestionFor(from));
    if (subject) {
      await answerQuestion({ from, body: subject, person, caregiverIntent: false, sensitive: reading.sensitive });
      return;
    }
  }

  const unreadable =
    reading.intent === "unclear" || (pending !== null && reading.intent === "chitchat");

  if (unreadable) {
    const giveUp = shouldGiveUp(pending);
    if (person) {
      if (giveUp && pending) {
        await closeQuestion(pending.id, "given_up");
        /* The copy below promises a person, so one is actually summoned. */
        await flagUnreadable({ personId: person.person_id, text: combined(pending, body) });
      }
      else await rememberTurn({ personId: person.person_id, text: body });
    }
    await sendSms({
      to: from,
      body: giveUp ? handingOver() : askForDetail(pending?.asks ?? 0),
      category: "transactional",
      personId: person?.person_id,
      template: giveUp ? "unclear_handover" : "ask_detail",
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    console.info("[sms:inbound] asked for detail", {
      asks: pending?.asks ?? 0,
      handed_over: giveUp,
    });
    return;
  }

  /**
   * ⚠ **Everything that is not a question used to fall off the end here in
   * silence** — the 7 Sep review's first gap, closed 9 Sep.
   *
   * The 8 Sep `pending_questions` work covered `unclear` and a `chitchat` that
   * arrives *mid-exchange*. What was still dropped is a **cold** `chitchat` and
   * **any** free-form `contribute`, and the second is the worse of the two: a
   * parent writing *"we loved Little Gym"* is trying to give Pando something and
   * is met with nothing at all. Driven live through the built app, both produced
   * no reply, no queued answer and no pending question.
   *
   * Two replies, and each is the honest one for its case rather than a generic
   * acknowledgement. An offer goes to the flow that can take it properly — the
   * same call `lib/capture.ts` already makes for a caregiver, and for the same
   * reason: five closed questions collect a record, a stray sentence does not.
   * Small talk gets one line saying what the number is for, because a stranger's
   * first message is their whole impression of Pando (5.9) and silence reads as
   * a dead number.
   *
   * `contribute` deliberately does **not** reach here when a capture is already
   * open — that branch is handled far above, and answering it twice would be
   * Pando talking over its own script.
   */
  /**
   * "Please text me less often" is a request about the allowance, and only the
   * exact words SETTINGS reached the menu - the model read it as `settings` and
   * the message met silence (29 Sep audit). The existing menu is the honest
   * answer, and the parent's next message is read as the choice.
   */
  if (reading.intent === "settings" && person) {
    const current = await currentAllowance(person.person_id);
    await sendSms({
      to: from,
      body: settingsPrompt(current),
      category: "transactional",
      personId: person.person_id,
      template: SETTINGS_TEMPLATE,
      rich: { kind: "settings_allowance", card: settingsPromptCard(current) },
    });
    console.info("[sms:inbound] settings menu offered from a model reading");
    return;
  }

  /* A reply to a Network Ask that has closed (the model read `answer_blast`
     and nothing attached) was met with silence (22 Oct audit); what it holds
     is still worth sharing, so it is answered as a contribution. */
  /**
   * A recommendation offered in their own words starts the questions at once
   * (6 Nov, the SMS lab): "I want to recommend Rose Bowl Aquatics, my kids loved
   * the swim lessons there" was told to text ADD; the next text, "both of them,
   * 6 and 9", was then read as a question about the music classes asked days
   * before, and the "yes" after it started a Network Ask. A caregiver offered
   * never gets here - `captureStep` hands it to the careful form first.
   */
  if (reading.intent === "contribute" && person && !person.created && (await beginCapture(from, person.person_id, body))) {
    console.info("[sms:inbound] capture started from a model reading");
    return;
  }
  const sharing =
    reading.intent === "contribute" || (reading.intent === "answer_blast" && (await askedRecently(from)));
  /* An answer_blast reading from somebody never asked is small talk, not silence (26 Oct). */
  if (sharing || reading.intent === "chitchat" || reading.intent === "answer_blast") {
    /* A new number's small talk was answered by the welcome (2 Dec); an offer to share still gets the invite. */
    if (!sharing && person?.created) return;
    /* A thanks from somebody Pando knows is answered as one, not with the introduction (5 Nov). */
    const thanks = !sharing && person !== null && !person.created && ACKNOWLEDGEMENT.test(body.trim());
    await sendSms({
      to: from,
      body: sharing ? SHARE_INVITE : thanks ? THANKS_REPLY : SMALL_TALK,
      category: "transactional",
      personId: person?.person_id,
      template: sharing ? "share_invite" : thanks ? "thanks_reply" : "small_talk",
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    console.info("[sms:inbound] answered a non-question", { intent: reading.intent });
    return;
  }

  /* A deep_dive nobody could start (no subject, no record of the sender) is
     still a question about local options — answered, never left in silence. */
  if (reading.intent !== "ask_recommendation" && reading.intent !== "ask_caregiver" && reading.intent !== "deep_dive") {
    return;
  }

  /**
   * It reads as a question now, so the exchange is over and the **whole** of it
   * is what gets answered.
   *
   * A parent who wrote "camps" and then "for a 6 year old in Altadena" is
   * answered on both: `combined` is what retrieval sees and what lands in
   * `answers.question_text`, so the admin queue shows the question they actually
   * asked rather than the fragment that happened to tip the classifier over.
   */
  /**
   * ⚠ **Unless they changed the subject**, in which case gluing is the wrong
   * answer and `changedSubject` says so — see its header for the failure it
   * closes. The old exchange is still closed: they have moved on from it either
   * way, and leaving it open would make the *next* message ambiguous too.
   *
   * `resolved` rather than a status of its own, because the CHECK on
   * `pending_questions.status` allows three values and adding a fourth is a
   * migration for a distinction nothing reads. What actually happened is in the
   * log line below.
   */
  /* Only when there is an exchange to compare against. The list is the market
     cache's, so this costs nothing on the common path and nothing at all when
     no question is open. */
  const focusList = pending ? await focusOptions(marketOf(person)) : [];
  const switched = changedSubject(
    pending,
    body,
    (text) => focusInQuestion(text, focusList),
    /* An age or a place is worth gluing on; words with neither are not (6 Nov). */
    (text) => bandsInQuestion(text).length > 0 || placePhraseIn(text) !== null,
  );
  if (pending) {
    await closeQuestion(pending.id, "resolved");
    console.info("[sms:inbound] exchange closed", { glued: !switched });
  }

  /**
   * The request as one complete question (28 Oct, the chat lab). A follow-up
   * was answered on its own words: "what about for my 8 year old?" after swim
   * lessons in Pasadena came back as a park, a camp and soccer; "is the first
   * one good for a shy kid?" pointed at the wrong place; a Spanish question
   * found none of the records it named; and an age said one message earlier
   * was asked for again. The classifier now rewrites such a message with what
   * it carries from the last exchange (`standalone`), and that is what the
   * place, the ages, the topic and the search are read from — and what is
   * stored, so the next follow-up chains from it.
   *
   * ⚠ **Never for anything sensitive.** A health, legal or safety question or a
   * claim about a person goes on in the parent's own words, so a rewrite can
   * never drop the word that holds it for a person. An open clarifying
   * exchange keeps its own gluing, which already carries the question.
   *
   * ⚠ **Never on a held question either** (28 Oct audit). A follow-up to one
   * that is with a person is not rewritten, and is held the way it was: "what
   * about for my 2 year old" after a held nosebleed question went out as a
   * swim list, built on the question before it — the 22 Oct rule for "any
   * others?" (`priorAnswersFor`), applied to a follow-up.
   */
  /* Only a message with no subject of its own follows the held question (review,
     4 Nov): "standalone" is set for every burst and every carried-over age, so
     a day after a nosebleed question "hi / any swim lessons for my 4yo?" was
     answered with the crisis numbers. A topic of its own is its own question. */
  /* Nor is a request whose own rewrite carries nothing sensitive (13 Nov, a parent-eyes review: "Is Kidspace good
     for toddlers?" after a fever question got the health reply). A follow-up that is about the worry carries it —
     "what about at night?" is rewritten with the fever in it, and the rules still read that. */
  const ownSubject = exchange?.held
    ? focusInQuestion(body, await focusOptions(marketOf(person))) !== null ||
      (exchange.held === "sensitive" && !!reading.standalone && classifyDemand(reading.standalone, null) === "ordinary")
    : false;
  const followsHeld = exchange?.held && reading.standalone && !ownSubject ? exchange.held : null;
  const rewritten =
    !pending && !exchange?.held && reading.standalone && !reading.sensitive && classifyDemand(body, null) === "ordinary"
      ? reading.standalone
      : null;
  console.info("[sms:inbound] request", { rewritten: rewritten !== null, follows_held: followsHeld !== null });

  /**
   * The age first, when the answer turns on it and nobody knows it (18 Nov —
   * Janet, live: "a good activity for Jasper today" came back with taekwondo for
   * 4 to 11 year olds; Jasper is 18 months). The question is held as an open
   * exchange (`rememberTurn`) and the age is asked as the ordinary age question
   * (`clarify_child_age`), so the reply is read and saved by the clarifying step
   * — which then answers the held question with it (`answerHeldWithAge`).
   * Never mid-exchange, never for anything held or sensitive, and at most once a
   * week: a parent who did not say the first time gets an answer the second.
   */
  const asked = rewritten ?? (switched ? body : combined(pending, body));

  /**
   * What the question says about the family, kept before anything reads the
   * profile (25 Nov — the client: *key information is extracted from the
   * conversation and stored, so the profile is partly pre-filled*): the ages of
   * their own children ("for my 8 year old", `ownChildAges`) and where they
   * live ("we live in Altadena", `homeAreaPhrase`), each only into an empty
   * field. From their own typed words (`body`) — never the rewrite, which can
   * carry an earlier question's age, nor a picture's or voice note's text (a
   * flyer's "for your 5 year old", the security review). Counts only in the log.
   */
  let profileNow = person?.profile ?? null;
  /* 27 Nov, the SMS lab: a caregiver question ("a babysitter for my 3 year old") and a message that follows a held
     one say the same facts about the family, and were skipped — the next question asked the age again. */
  if (person && profileNow && !fromMedia && (reading.intent === "ask_recommendation" || reading.intent === "ask_caregiver" || followsHeld !== null)) {
    if (profileNow.child_birth_years.length === 0 && !profileNow.children_declined) {
      const own = ownChildAges(body);
      if (own.length > 0 && (await rememberChildAges({ personId: person.person_id, ages: own }))) {
        const year = new Date().getFullYear();
        profileNow = { ...profileNow, child_birth_years: own.map((a) => year - a) };
        console.info("[sms:inbound] ages kept from the question", { children: own.length });
      }
    }
    const home = !profileNow.neighborhood && !profileNow.pending_place ? homeAreaPhrase(body) : null;
    if (home) {
      const area = await rememberHomeArea({ personId: person.person_id, phrase: home, areas: await marketAreas(marketOf(person)) });
      if (area) {
        profileNow = { ...profileNow, neighborhood: area };
        console.info("[sms:inbound] home area kept from the question");
      }
    }
  }

  /**
   * The profile first, when it is owed (25 Nov, `profileFirst` — the client's
   * access model: the first question is free, the second requires a profile;
   * and since 18 Nov the age first wherever the answer turns on it). The
   * question is held as an open exchange (`rememberTurn`) and the missing fact
   * is asked as the ordinary profile question (`clarify_child_age`,
   * `clarify_neighborhood`), so the reply is read and saved by the clarifying
   * step — which asks the next missing one, then answers the held question.
   * Never mid-exchange, never for anything held or sensitive, and each question
   * at most once a week: a parent who did not say the first time is answered.
   */
  /* With the agent on, the access model is the agent's to keep, in code (`profileOwed`, 14 Dec): no old question goes out beside it. */
  const agentOnboards = person !== null && (await agentEnabled(from));
  const gateable =
    !agentOnboards &&
    person !== null &&
    profileNow !== null &&
    !pending &&
    !followsHeld &&
    reading.intent === "ask_recommendation" &&
    !reading.sensitive &&
    classifyDemand(asked, null) === "ordinary";

  /**
   * Who it is for (25 Nov — Janet: *"horse dressage is a perfectly valid
   * query"*; ask when it is unclear). `self` is answered for the adult: their
   * children's ages are neither asked nor used to narrow it. `unknown` from
   * somebody who said they have no children is theirs too; from somebody with
   * children it is read as before (theirs). From somebody Pando knows nothing
   * about, and when the question names no age, it is asked — once a week at
   * most — with the question held, so "for me" or "my son, 8" is read with it
   * as one message (`combined`).
   */
  const forWhom = reading.for_whom ?? "unknown";
  const forSelf = forWhom === "self" || (forWhom === "unknown" && profileNow?.children_declined === true);
  if (
    gateable &&
    person &&
    profileNow &&
    forWhom === "unknown" &&
    !forSelf &&
    profileNow.child_birth_years.length === 0 &&
    bandsInQuestion(asked).length === 0 &&
    !(await sentTemplateWithin(person.person_id, "ask_for_whom", 7))
  ) {
    await rememberTurn({ personId: person.person_id, text: asked });
    await sendSms({
      to: from,
      body: forWhomQuestion(),
      category: "transactional",
      personId: person.person_id,
      template: "ask_for_whom",
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    console.info("[sms:inbound] asked who it is for");
    return;
  }

  const firstAsk =
    gateable && person && profileNow
      ? profileFirst({
          profile: profileNow,
          askedBefore: await hasAskedBefore(person.person_id),
          bandsInQuestion: bandsInQuestion(asked).length,
          focus: focusInQuestion(asked, await focusOptions(marketOf(person))),
          forSelf,
        })
      : null;
  if (person && firstAsk && (await pendingClarificationAt(person.person_id))?.question !== firstAsk) {
    await rememberTurn({ personId: person.person_id, text: asked });
    /* "clarify_child_age" / "clarify_neighborhood" — named outside the call, so
       the template scan in test:admin-wiring reads the template, not its argument. */
    const askedFirst = clarifyTemplate(firstAsk);
    const name = firstNamesIn(asked)[0] ?? null;
    /* The age asked of every child carries its "No kids" button on RCS (3 Nov), as the ordinary age question does. */
    const card = firstAsk === "child_age" ? ageFirstCard(name) : null;
    await sendSms({
      to: from,
      body: firstAsk === "child_age" ? ageFirstQuestion(name) : areaFirstQuestion(),
      category: "transactional",
      personId: person.person_id,
      ...(card ? { rich: { kind: "child_age" as const, card } } : {}),
      template: askedFirst,
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    console.info("[sms:inbound] asked the profile first", { question: firstAsk });
    return;
  }

  /**
   * Where it is for, when nothing says (25 Nov — Janet: *ask relevant
   * clarifying questions regardless of topic, "Where would you like these
   * lessons?"*). Until now a request with no place, from somebody whose home
   * Pando does not know, was searched across the Pasadena area in silence. The
   * question is held and the place asked in the words of what was asked
   * (`whereQuestion`); the reply is read with it as one message, so the place
   * it names is where to look — not their home (4 Nov). Only when the request
   * (the rewrite included, which carries a place the parent said earlier) names
   * none and the profile has none; at most once a week; one question before an
   * answer, never after the who or profile question above.
   */
  if (
    gateable &&
    person &&
    profileNow &&
    !profileNow.neighborhood &&
    !profileNow.pending_place &&
    (await placeForQuestion({ question: asked, profile: profileNow, marketId: marketOf(person) })).source === "none" &&
    !(await sentTemplateWithin(person.person_id, "ask_where", 7))
  ) {
    await rememberTurn({ personId: person.person_id, text: asked });
    await sendSms({
      to: from,
      body: whereQuestion(asked),
      category: "transactional",
      personId: person.person_id,
      template: "ask_where",
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    console.info("[sms:inbound] asked where it is for");
    return;
  }

  /**
   * The conversational agent's second door (11 Dec, A4): an ordinary question, once the gates above have
   * had their say. Never care or a follow-up to a held one — those are read by a person on the path below —
   * and never a picture's or a voice note's words in stage 1. Since 12 Dec (stage 3) also clinic logistics
   * with no symptom and an activity request only the model's `sensitive` flag lifted, each with its care
   * (`agentMayAnswer`); anything a rule reads keeps the old reply. The agent gets the parent's own words
   * and the classifier's rewrite beside them; false means the old path answers.
   */
  const agentCare =
    person && profileNow && !fromMedia && reading.intent === "ask_recommendation" && !followsHeld && !exchange?.held && !answerMentionsCaregiver(asked)
      ? agentMayAnswer(asked, reading.sensitive, reading.sensitive ? await careInConversation(from) : await lastAgentCare(from))
      : null;
  if (
    person &&
    profileNow &&
    agentCare !== null &&
    (await agentEnabled(from)) &&
    (await agentAnswer({ from, body: rewritten ? body : asked, person: { ...person, profile: profileNow }, intent: reading.intent, standalone: rewritten, forSelf, care: agentCare === "ordinary" ? null : agentCare }))
  ) {
    return;
  }

  await answerQuestion({
    from,
    body: rewritten ?? (switched ? body : combined(pending, body)),
    /* The place from the parent's own words, never from the rewrite: it can
       carry the town Pando's answer gave a listed record (28 Oct audit — "is
       the first one good" became a question about South Pasadena, and "near
       you" came back for a parent whose place nobody knows). */
    ...(rewritten ? { placeFrom: placeSources(body, rewritten, [...(exchange ? [exchange.question] : []), ...earlier.map((x) => x.question).reverse()]) } : {}),
    /* A follow-up: what they were just sent, so it is not sent again in full. */
    lastAnswer: rewritten && exchange && !exchange.held ? exchange.answer : null,
    said: rewritten ? body : null,
    heard: rewritten ? reading.heard ?? null : null,
    person,
    forSelf,
    caregiverIntent: reading.intent === "ask_caregiver" || followsHeld === "caregiver",
    sensitive: reading.sensitive || followsHeld === "sensitive",
    /* What a held follow-up is about, so its reply is the right kind: "what about at night?" after a fever (13 Nov). */
    ...(exchange?.held === "sensitive" ? { heldAbout: exchange.question } : {}),
  });
}


/**
 * A deep dive started by any of its doors — DEEP on an offer, "deep dive", or
 * the classifier's `deep_dive` reading (26 Oct) — read for care and
 * sensitivity, acknowledged, then built. One function so the doors cannot
 * drift apart on the check that keeps a health question away from a report
 * nobody reviews.
 */
async function runDeepDiveStep({ step, from, person }: { step: DeepDiveStep; from: string; person: ColdPerson }): Promise<void> {
  /**
   * ⚠ Read the subject **before** "On it" goes out. A deep dive has no
   * reviewer, so a care, health, legal or safety question — or a claim
   * about a person — is answered the ordinary way, where it is held; the
   * model's sensitive flag is consulted because the rules alone have no
   * medical vocabulary ("nosebleeds" reads as ordinary).
   */
  let reply = step.reply;
  let template = step.template;
  let unsupported = false;
  let reading: Awaited<ReturnType<typeof classifyIntent>> | null = null;
  if (step.run) {
    reading = await classifyIntent({
      text: step.run.question,
      context: { awaiting_blast_reply: false, known_person: true },
    });
    /* The same care test answerQuestion applies — the words and the care
       focus topics ("who can watch my toddler on Tuesdays") — so a care
       subject is refused here, before "On it", not after it (audit). */
    const runFocus = focusInQuestion(step.run.question, await focusOptions(marketOf(person)));
    unsupported =
      reading.sensitive ||
      reading.intent === "ask_caregiver" ||
      answerMentionsCaregiver(step.run.question) ||
      (runFocus !== null && CARE_TOPICS.includes(runFocus)) ||
      classifyDemand(step.run.question, null) !== "ordinary";
    if (unsupported) {
      await finishDeepDive({ id: step.run.id, status: "unsupported" });
      reply = DEEP_DIVE_UNSUPPORTED;
      template = "deep_dive_unsupported";
    }
  }
  if (reply) {
    await sendSms({
      to: from,
      body: reply,
      category: "transactional",
      personId: person.person_id,
      template,
      templateVersion: SMS_TEMPLATE_VERSION,
    });
  }
  console.info("[sms:inbound] deep dive", { template, building: step.run !== null && !unsupported });
  /* "On it" stopped the dots; on RCS they come back while the report is built (29 Oct). */
  if (step.run && !unsupported) resumeTyping(from, TYPING_DEEP_MAX_MS);
  if (step.run) {
    await answerQuestion({
      from,
      body: step.run.question,
      person,
      caregiverIntent: reading?.intent === "ask_caregiver",
      sensitive: reading?.sensitive === true,
      ...(unsupported ? {} : { deep: { id: step.run.id } }),
    });
  }
}

/** The parent's market; nobody known yet is the default market (a cold number is created there). */
function marketOf(person: ColdPerson | null | undefined): string {
  return person?.market_id ?? DEFAULT_MARKET_ID;
}

/**
 * An exact command — INTRO, "INTRO <name>", DEEP, "deep dive…" — that must reach
 * its own step rather than be taken as an answer to something open (an SMS
 * capture, a Network Ask the sender was asked) (review, 21 Oct).
 */
function isCommand(body: string): boolean {
  return acceptsIntro(body) || introTarget(body) !== null || acceptsDeepDive(body) || asksForDeepDive(body);
}

/**
 * A parent's note, ready to send — or nothing.
 *
 * ⚠ **`toGsm7` returns null for two opposite reasons** and a caller that treats
 * them alike is wrong either way: bare, it drops every note that was already
 * clean; with `?? text`, it sends the one thing it exists to catch. Its own
 * source says so — `if (encodingFor(body) === "gsm7") return null` on the first
 * line, and the same null again at the end when the substitutions were not
 * enough. So the two cases are separated here by asking what the *original*
 * encodes as.
 *
 * The result: typography normalised where it can be, the note dropped whole
 * where it cannot, and a parent's words never altered beyond a curly quote and
 * an em dash.
 */
function sendableNote(text: string | null): string | null {
  if (!text) return null;
  const cleaned = toGsm7(text);
  if (cleaned) return cleaned;
  return planSegments(text).encoding === "gsm7" ? text : null;
}

/**
 * Compose an answer from records, put it in the queue, and say so.
 *
 * ## It sends an ordinary answer itself, since 8 Sep
 *
 * `PILOT_HOLD_EVERYTHING` came off on the client's instruction — only sensitive
 * messages reach the admin — so `routeAnswer` is now what decides, per answer,
 * rather than a blanket rule that made the decision moot. Three verdicts are
 * permanent and no configuration reaches them: **sensitive**, **caregiver-
 * related**, and *the generator asked for a person*. Two more hold until the
 * base fills: an answer with **no parent behind it**, and one with **only one**.
 *
 * Everything else is composed, stored, and sent in the same pass. The row still
 * goes into `answers` first and the send marks it — never the other way round,
 * so a refusal leaves it in the queue rather than losing it.
 *
 * A held answer still gets `heldReply`, so the parent is never met with silence.
 *
 * ## The area and the ages come from the person, never from the message
 *
 * That is the 11 Aug rule that the graph is derived server-side, and here it is
 * also the difference between ranking Sierra Madre first and ranking whatever
 * somebody happened to type. `bandsForBirthYears` recomputes the band at query
 * time for the reason `matching.ts` gives: a stored band goes stale.
 *
 * A cold number has neither, and that is fine — `retrieveFor` ranks by area and
 * never filters by it, so a stranger gets the market's best-supported records
 * rather than nothing.
 */
/**
 * How much general information this answer carries.
 *
 * **At least one line, always, when the search found something** — that is the
 * client's instruction read literally: every answer carries public information
 * *and* what parents have backed. More when the parents are thin, up to three.
 *
 * ## Why "fill the gap the parents left" was tried and is wrong
 *
 * The first version gave public results only when fewer than two parent-backed
 * records came back, which is the estimate's own framing ("falls back to
 * clearly-labeled public info when there is no parent-backed match") and reads
 * as the careful choice. Walked live, it never fired once: `retrieveFor` reads
 * no *subject*, so it always returns its best-ranked records — a question about
 * indoor climbing in Duarte came back with a park in Altadena and a camps tip.
 * There is never a gap, so a rule keyed on one is a feature that cannot run.
 *
 * ⚠ **And the cost is not only space, which is why the cut is here rather than
 * in the composer.** Every candidate handed to `composeAnswer` takes part in
 * `sharedLabels`, which hoists a claim true of *all* of them into one footer —
 * and a web result carries only "Public/general information", so its presence
 * empties the shared set. Measured on a live answer: three parent records under
 * a hoisted "All of these: Human-reviewed" became **two**, because every line
 * had to carry its own labels again. So one reserved slot costs roughly one
 * parent record, and that is the trade being made deliberately rather than
 * discovered later.
 *
 * ⚠ **What this cannot fix, and the client should hear it:** with 23 records in
 * the market, the parents' half of an answer is frequently not about what was
 * asked. Adding general information makes the answer *more* relevant, and it
 * leaves that untouched.
 */
/**
 * ⚠ **`3 - parentBacked` was measured against what was *retrieved*, not against
 * what a parent would see, so "more when the parents are thin" could never
 * fire** (9 Sep). `retrieveFor`'s limit is 10 and every age band holds fewer
 * records than that, so the count handed in here was routinely 8-10 and the
 * expression was always `max(1, negative)` — one line, every single time,
 * whatever the search found.
 *
 * The composer renders at most a lead plus one "also nearby", so **two** is what
 * a parent actually reads from the parents' half. Measuring against that makes
 * the rule mean what its own sentence says.
 */
function publicSlots(
  parentBacked: number,
  info: { findings: PublicFinding[] },
  question = "",
  lead: string | null = null,
): PublicFinding[] {
  /**
   * ⚠ **Two at minimum, and up to four when the parents are thin** (9 Sep,
   * her second ask: *"трішки побільше паблік інфа"*).
   *
   * One was the old floor and it was set when the budget was three segments and
   * every public line cost a parent record. Neither is true now: `SMS_BUDGET` is
   * five segments, and the reservation means the public block is filled first
   * and the parents' half takes what is left — so the trade this ceiling used to
   * arbitrate is one she has now made explicitly, twice.
   *
   * Parents still lead the answer. What changes is how much follows them.
   */
  /* Four whatever the parents' half holds, since 26 Oct (the developer: "more
     public information"); it was 4 − parents' places, so two whenever two
     parents stood above. Parents still lead; the composer drops web lines from
     the end before a parent's place gives way. */
  void parentBacked;
  /* The ones whose page stated something first (22 Oct): live, the two lines
     that went out were "WaterWaves - swim lessons school in Pasadena." and its
     twin, while the findings with ages, ratios and a heated pool came third and
     fourth and were never read. Search order otherwise. */
  /* Since 18 Nov by how many of the three a parent decides on — ages, when, price —
     the page states (Janet, live: "no price, no age range, no opening hours"). */
  const withFacts = [...info.findings].sort((a, b) => keyFactsIn(b.detail).length - keyFactsIn(a.detail).length || Number(!a.detail) - Number(!b.detail));
  /* The place the question names comes first and is never the one cut (5 Nov,
     the SMS lab): "is Kidspace good for toddlers?" was answered with two of its
     corners, while "Kidspace Children's Museum" itself, whose page stated no
     detail, lost its slot to them. */
  /* …and then the parents' lead looked up on its own page (19 Nov), when the page said something:
     it is what puts the ages, days and price under the record the answer opens on. */
  const named = withFacts.filter((f) => mentionsName(question, f.name) || (lead !== null && Boolean(f.detail) && sameName(f.name, lead)));
  /* A line that states nothing ("Rose Bowl Aquatics Center, toddler swim
     lessons in Pasadena.") takes a slot only when fewer than two say something
     (26 Oct, the SMS lab). */
  const stating = withFacts.filter((f) => f.detail && !named.includes(f));
  const rest = stating.length >= 2 ? stating : withFacts.filter((f) => !named.includes(f));
  return [...named, ...rest].slice(0, 4);
}

/** The focus topics that mean a person is being asked about. See `answerQuestion`. */
const CARE_TOPICS = ["nannies", "babysitters", "newborn_care"];

async function answerQuestion(input: {
  from: string;
  body: string;
  person: ColdPerson | null;
  caregiverIntent: boolean;
  /** The model's escalation flag — see `escalateSensitivity`. */
  sensitive: boolean;
  /**
   * Set when the parent asked for more of what they were just sent: what they
   * have already read, so it is not offered twice. `body` is then the
   * *previous* question, so the place, the ages and the topic are read the way
   * they were the first time.
   */
  more?: { texts: string[]; shareIds: string[] };
  /**
   * Build a deep dive (21 Oct) instead of an ordinary answer: the same place,
   * ages, topic, records and search — searched deeper — then a structured
   * report (`lib/server/deep-dive.ts`). Never for care or a sensitive question.
   */
  deep?: { id: string };
  /**
   * The parent's own words to read the place from, in order, when `body` is a
   * rewrite (28 Oct): the first that names a place wins, else the profile.
   */
  placeFrom?: string[];
  /**
   * The answer they were sent just before, when this question follows it (5 Nov,
   * the SMS lab): "what about on weekends?", "cheaper ones?" and "actually she's
   * 7" each sent the same parent's tip in full again, four times in a row. A
   * record that answer already gave is said briefly and after any new one.
   */
  lastAnswer?: string | null;
  /** What they actually wrote, when `body` is a rewrite of it (5 Nov). */
  said?: string | null;
  /**
   * For the adult asking, not a child (25 Nov, `for_whom`): the children's ages
   * on the profile do not narrow it, and the web search is told it is for an adult.
   */
  forSelf?: boolean;
  /** A correction said back ("A 7 year old, then."), through `acceptHeard` (5 Nov). */
  heard?: string | null;
  /** The held question this follows, for which kind of high-stakes reply it gets (13 Nov). */
  heldAbout?: string;
}): Promise<void> {
  const { from, body, person } = input;
  const profile = person?.profile;

  /**
   * Which half of the graph may answer this, and it is the only narrowing that
   * can be drawn safely.
   *
   * A walk of A4 produced a nanny question answered with **Little Maestros and
   * Hahamongna Watershed Park** — a music class and a park — under the sentence
   * "local parents have shared something on this". `retrieveFor` reads no
   * subject at all (its header says so now), so without this it always returns
   * both halves and the composer writes about whatever ranked highest.
   *
   * ⚠ Narrowing **within** a kind is deliberately not attempted. A word list
   * mapping "birthday party venues" to `place` would exclude the record of that
   * exact name, which is a `tip` — so a guess at the kind can make an answer
   * worse than no guess. See `retrieveFor`'s header for what a real fix needs.
   */
  const aboutCare = input.caregiverIntent || answerMentionsCaregiver(body);

  /**
   * The bands come from the **question first**, and that ordering is the fix for
   * a live answer that padded itself with a trail.
   *
   * Taking them only from the asker's children is right for a contributor Pando
   * knows and empty for the cold inbound 5.9 exists for — and an empty band list
   * applies no filter at all, so "any good toddler classes near South Pasadena?"
   * came back with Little Maestros (right on all three axes) **and Hahamongna
   * Watershed Park**: a trail, in Altadena, for preschool and up. Wrong on all
   * three, wearing the same trust chain, so it read as endorsed as the right one.
   *
   * The question wins over the profile rather than merging with it, because a
   * parent who names an age is asking about *that* child — a mother of a toddler
   * and a teenager asking about toddler classes does not want the teenager's
   * options mixed in. Falls back to the children when the question says nothing.
   */
  const asked = bandsInQuestion(body);
  /* Not their children's when the request is for the adult (25 Nov, `forSelf`): a 6 year old on the profile
     narrowed "dressage lessons for me" to children's riding, or to nothing. */
  const known = profile && !input.forSelf ? bandsForBirthYears(profile.child_birth_years, new Date()) : [];

  /**
   * What the question is *about*, checked against the topics this market
   * actually offers.
   *
   * The list is passed in rather than assumed, for the reason the extraction
   * pass validates the same way: a market that does not offer
   * `special_needs_resources` must not have questions matched against it, and
   * `market_options` is the table that decides.
   */
  const focus = focusInQuestion(body, await focusOptions(marketOf(person)));

  /**
   * ⚠ **A caregiver only answers a question about care**, and the first version
   * of this gated only the *shares* half — `caregivers: true` was
   * unconditional, so a question about toddler classes came back naming
   * **Elena V.** alongside two music classes. Half a fix, and the wrong half:
   * putting a named person in front of somebody who did not ask about one is
   * the highest-stakes thing this answer can do. Not a breach of invariant 1 —
   * she consented and is discoverable, which is why it looked fine — but wrong,
   * and it spent a slot a second class should have had.
   *
   * Two signals, because each catches what the other misses. The word list is
   * blunt and generous (`nanny`, `sitter`, `au pair`…) and does not read "who
   * can look after my toddler on Tuesdays"; the focus topics do, because
   * `focusInQuestion` maps that vocabulary onto `nannies` / `babysitters` /
   * `newborn_care`. Either one is enough.
   */
  const wantsCare = aboutCare || (focus !== null && CARE_TOPICS.includes(focus));

  /**
   * The graph first, then the open web with what the graph found.
   *
   * The client's instruction: an answer carries what is generally known **and**
   * what parents here have backed. So this is not a fallback for an empty graph
   * — both run, and the composer puts the parents first because the budget drops
   * whole records from the end, which makes "general information" the first
   * thing to go when there is not room. That ordering is the product's whole
   * claim: AI knows things, Pando knows someone.
   *
   * ⚠ **These used to run in parallel, and the comment saying they are
   * independent was what made the sequencing look free.** They are not: the
   * search has to be told which places the parents' half already names, or one
   * place can reach a parent **twice in one answer under two different trust
   * labels** — "Validated by multiple parents" on one line and
   * "Public/general information" on the next, about the same class. That is the
   * answer contradicting itself on the one axis this product sells.
   *
   * The cost is one database round trip (~200ms warm) in front of a search that
   * measures 4–9 seconds, so serialising is ~2% of the path. `readFindings`
   * enforces the exclusion afterwards regardless — the prompt only saves a
   * wasted slot.
   *
   * It still cannot fail the answer: `searchPublicInformation` returns rather
   * than throws, is bounded by its own timeout, and is inert with no API key.
   */
  /**
   * **Where** the question is about (24 Sep) — the question first, then the
   * profile, then the place they gave and nobody has approved yet.
   *
   * The developer asked about New York and was answered with Little Maestros,
   * a class in South Pasadena — twice, the second time after approving New York
   * as a place. Now one answer to "where, and what is near it" is read from the
   * database (`market_options` + `neighborhood_adjacency`) and every half of
   * the answer uses it: the parents' records, the search's place, the Network
   * Ask offer and, later, its pool. No place list in code decides any of it.
   */
  let place = await placeForQuestion({ question: input.placeFrom?.[0] ?? body, profile: profile ?? null, marketId: marketOf(person) });
  for (const words of input.placeFrom?.slice(1) ?? []) {
    if (place.source === "question" || place.source === "geocoded") break;
    place = await placeForQuestion({ question: words, profile: profile ?? null, marketId: marketOf(person) });
  }

  const retrievedAll = await retrieveFor({
    marketId: marketOf(person),
    area: place.area,
    near: place.near,
    bands: asked.length > 0 ? asked : known,
    focus,
    /* What was asked, so a record that names another thing inside the same
       topic ("AYSO soccer" for a swim question) is not offered (26 Oct). */
    question: body,
    /* A named record is found anywhere in the market unless the question is
       about a place the market does not hold (5 Nov, the SMS lab): "what about
       Tom Sawyer camp?" was rewritten "...in Pasadena", which turned the name
       match off and left both parents who had used it out. "Music Together in
       Brooklyn" still never reaches Pasadena's (`near` is [] there). */
    namedAnywhere: place.near === null || place.near.length > 0,
    shares: !wantsCare,
    caregivers: wantsCare,
    /* Deeper for a follow-up: the first answer took the best few, and "any
       others?" is asked of what is left. */
    ...(input.more || input.deep ? { limit: 25 } : {}),
  });

  /**
   * What parents shared, judged against what was asked (4 Nov, `answer-fit.ts`).
   * Retrieval matches the topic, so "summer camps for a 7 year old who loves
   * science" led with an outdoor, low-tech camp under "2 parents near you
   * have used" — the developer: *"we must not deceive parents"*. A record that
   * plainly does not serve the question is not offered, and when something
   * particular was asked that no record shows, the answer says so first
   * (`unmetLine`). Not for care, which a person reads before it goes. A deep
   * dive is judged too since 6 Nov (below); its unmet line is never used.
   */
  /* A deep dive is judged too (6 Nov, the SMS lab): "compare these" about comic
     drawing classes put a music school third, only to say it "does not answer
     your question about comics". Its records are what it compares; a mismatch
     is not one of them. */
  const judged = !wantsCare
    ? applyFit(retrievedAll.shares, await judgeFit(body, retrievedAll.shares), (share) => mentionsName(body, share.name))
    : { shares: retrievedAll.shares, unmet: null };
  /* Nor when the question names a record the answer shows (6 Nov, the SMS lab): a camp flyer's
     "is this any good for my 5 year old?" opened "No parent near you has mentioned a day camp for
     a 5 year old yet" above the two parents who had used that very camp. */
  const fit =
    judged.unmet &&
    (wantIsARecord(judged.unmet, judged.shares.map((s) => s.name)) || judged.shares.some((s) => mentionsName(body, s.name)))
      ? { ...judged, unmet: null }
      : judged;
  /**
   * What the family asked about before, for an **open** question only (25 Nov,
   * `familyInterests`): "anything fun this weekend?" after a dressage question
   * leans towards horses — a parents' record on one of their interests is put
   * first, and the web search is told to include one or two such options among
   * the rest. A lean, never a filter, and never for a question with a subject
   * of its own, care, a sensitive one, a follow-up for more or a deep dive.
   * Topics from `MEMORY_TOPICS` only; a count in the log.
   */
  const interests =
    person && !wantsCare && !input.sensitive && !input.more && !input.deep && isOpenQuestion(body, focus, [place.label, place.area])
      ? ((await familyInterestsFor([person.person_id])).get(person.person_id) ?? [])
      : [];
  if (interests.length > 0) console.info("[sms:answer] open question, leaning on interests", { interests: interests.length });
  const leaned =
    interests.length > 0
      ? [...fit.shares.filter((s) => touchesInterest(s.name, interests)), ...fit.shares.filter((s) => !touchesInterest(s.name, interests))]
      : fit.shares;
  const retrieved = { ...retrievedAll, shares: leaned };

  /**
   * A Network Ask is offered only where there are parents near the place to
   * ask — the same near set its pool is chosen from — so "a few nearby" is
   * true when Pando says it. Nothing known about the place keeps today's
   * behaviour: the pool is then the matcher's, unrestricted.
   */
  const askable =
    place.near === null
      ? null
      : await askablePeopleNear({ near: place.near, askerId: person?.person_id ?? null, marketId: marketOf(person) });
  const canAsk = askable === null || askable >= MIN_ASKABLE_NEAR;

  /* Read before the search rather than after it, because it decides whether the
     search happens at all. */
  const sensitivity = escalateSensitivity(classifyDemand(body, null), input.sensitive);
  const ownsAPerson = sensitivity === "high_stakes" || sensitivity === "named_allegation";
  if (sensitivity !== "ordinary") traceSensitive();

  /**
   * A deep dive has no reviewer (21 Oct), so it is never built where an answer
   * must have one: care (invariants 1, 12, 13) and health, legal, safety or a
   * claim about a person. The parent is told, and answered the ordinary way.
   */
  let deep = input.deep ?? null;
  if (deep && (wantsCare || ownsAPerson)) {
    await finishDeepDive({ id: deep.id, status: "unsupported" });
    await sendSms({
      to: from,
      body: DEEP_DIVE_UNSUPPORTED,
      category: "transactional",
      personId: person?.person_id,
      template: "deep_dive_unsupported",
      templateVersion: SMS_TEMPLATE_VERSION,
    });
    deep = null;
  }

  const publicFound: PublicSearchResult = wantsCare || ownsAPerson
    ? /* Never for a question about care. A page saying somebody is a wonderful
         nanny has cleared none of what invariants 1, 2, 12 and 13 require, and a
         name is the one thing that must not arrive from the open web.

         ⚠ And never for a health, legal or safety question or a claim about a
         named person: the parent is sent the professional-resources reply (or the
         quiet line) instead of any answer, so the search could only send a
         child's symptoms to a third party and leave web-derived text sitting in
         the held row for an admin to approve and send in its place (25 Sep). */
      { findings: [], configured: false }
    : await searchPublicInformation({
        question: body,
        /* The parent's market; a cold number is created in the default one. */
        market: marketOf(person),
        area: place.area,
        placeLabel: place.label,
        /* Nobody near to ask, so this half is the whole answer: an empty
           result is retried once rather than accepted (24 Sep). Likewise when
           no parent record answers it (review, 22 Oct: a web-only answer came
           back with one finding, in the wrong town). */
        mustFind: !canAsk || deep !== null || (retrieved.shares.length === 0 && retrieved.caregivers.length === 0),
        deep: deep !== null,
        location: searchLocationFor(place),
        /* The same bands and topic the retrieval above was narrowed by, so the
           two halves of one answer are looking for the same thing. Before this
           the web half got the raw question and nothing else. */
        bands: asked.length > 0 ? asked : known,
        focus,
        /* An open question's lean (25 Nov, above). */
        interests,
        /* For the adult asking (25 Nov, `for_whom`). */
        forAdult: input.forSelf === true,
        /**
         * ⚠ **Every record except the one the answer leads on** (9 Sep).
         *
         * The exclusion exists so a place cannot reach a parent twice under two
         * different trust labels — the answer contradicting itself on the one
         * axis this product sells. That reasoning holds for the *alternatives*:
         * offering the same class as both "Validated by multiple parents" and
         * "Public/general information" says the two are equivalent, and they
         * are not.
         *
         * It does not hold for the record the question is **about**, and
         * excluding that one deleted the public half of exactly the answers
         * most likely to want it. Measured on the client's own message,
         * *"What locals tell about Tom Sawyer Camps?"*: the search ran, the
         * model replied with 871 characters, and **every finding was dropped** —
         * the log line read `nothing to add { parsed: true }`, which is the
         * feature working perfectly and producing nothing.
         *
         * Under the 9 Sep block heading the two lines are complementary rather
         * than competing: the parents say what it was like, the page says the
         * ages it takes and when it runs, and the heading says which is which.
         * The lead is `shares[0]` because `rankForAnswer` preserves retrieval's
         * order among parent records — a caregiver can outrank it only on a care
         * question, where the search does not run at all.
         */
        /**
         * ⚠⚠ **And every record the question names**, since 17 Sep. The
         * paragraph above assumes the lead *is* the record asked about; the
         * probe showed what happens when retrieval leads with something else —
         * the named record drops into this list and the public half of that
         * answer disappears whole. `mentionsName` needs two words, so a record
         * called "Test" cannot exempt itself out of a sentence.
         */
        exclude: deep
          ? []
          : [
              /* "more": the web places already sent come first, so the search looks past them (26 Oct). */
              ...(input.more ? publicNamesIn(input.more.texts) : []),
              /* Every record parents shared but the lead — the ones the fit check
                 left out too, so a parent's place never comes back under the web's
                 label (review, 4 Nov). */
              ...retrievedAll.shares
                .filter((share) => share !== retrieved.shares[0])
                .filter((share) => !mentionsName(body, share.name))
                .map((share) => share.name),
            ],
        /* A deep dive (21 Oct) looks the records up instead: what the page says
           about them sits beside what parents said, matched by name. */
        /* An ordinary answer looks up the one it leads on (19 Nov): parents say what it was
           like, its page the ages, the days and the price, under it as "(above), from its own
           page". The developer, after Janet's test: "щоб була ця інформація - ціна, дні".
           A tip is advice, not a place, and has no page. */
        ...(deep
          ? { enrich: retrieved.shares.slice(0, 6).map((share) => share.name) }
          : retrieved.shares[0] && retrieved.shares[0].kind !== "tip"
            ? { enrich: [retrieved.shares[0].name] }
            : {}),
      });

  /**
   * The web's findings judged as the parents' records are (5 Nov, the SMS lab):
   * "any swim lessons for a 4 year old, weekends only?" listed a class that
   * runs Monday to Thursday, and "any piano teachers?" a toddler music class.
   * A mismatch is dropped; what cannot be told stays. Not for care or a deep
   * dive, as above; a check that cannot run keeps every finding.
   */
  const publicVerdicts = !wantsCare && !deep && publicFound.findings.length > 0 ? await judgeFindings(body, publicFound.findings) : null;
  const publicInfo: PublicSearchResult = publicVerdicts
    ? /* Never the place the question names (5 Nov, the SMS lab): "what about Tom Sawyer camp?"
         from a toddler's parent found its Pre Camp (ages 3-5), judged it a mismatch and answered
         "nothing from local parents". Asked about by name, it is shown, and its page says who it takes. */
      { ...publicFound, findings: publicFound.findings.filter((f, i) => publicVerdicts[i] !== "mismatch" || mentionsName(body, f.name)) }
    : publicFound;

  /* No database is not an empty answer. Saying "nothing from local parents yet"
     when the truth is that Pando could not look is the `persisted: false` rule
     one surface along. */
  if (!retrieved.configured) {
    console.warn("[sms:answer] not configured");
    return;
  }

  /**
   * "$50-100 a month", from two taps, or nothing.
   *
   * The unit label is a noun ("Month", "Camp week") because R8 asks it as one,
   * so it needs the article the option list does not carry. And the whole thing
   * goes through `toGsm7`: the band label is "$50–100" with an **en dash**, one
   * character outside GSM-7, which would drop the entire message to UCS-2 and
   * halve its budget — undoing the encoding work for a dash nobody would miss.
   * `toGsm7` returns null when it is already clean, hence the `??`.
   */
  const priceLine = (band: string | null, unit: string | null): string | null => {
    if (!band || band === "prefer_not_to_say") return null;
    const bandLabel = PRICE_BAND.find((o) => o.id === band)?.label;
    if (!bandLabel) return null;
    const unitLabel = unit ? PRICE_UNIT.find((o) => o.id === unit)?.label : null;
    const text = unitLabel ? `${bandLabel} a ${unitLabel.toLowerCase()}` : bandLabel;
    return toGsm7(text) ?? text;
  };

  /**
   * R9's judgement, lower-cased to sit inside the sentence.
   *
   * Dropped when the band is already `free` — "Free. it's free." is the same fact
   * twice — and **kept when it is negative**: a consensus of "pricey, not worth
   * it" is exactly what a parent about to spend the money needs, and an answer
   * that reports only the good ones is an advertisement.
   */
  const worthLine = (worth: string | null, band: string | null): string | null => {
    if (!worth || (band === "free" && worth === "free")) return null;
    const label = WORTH_IT.find((o) => o.id === worth)?.label;
    return label ? label.charAt(0).toLowerCase() + label.slice(1) : null;
  };

  /**
   * A caregiver is a candidate like any other, and `display` is the only shape
   * `caregivers` can hold — a first name and a last initial, by CHECK. Invariant
   * 1's four conditions are already in `retrieveFor`'s WHERE clause, so anything
   * here has consented, is active, is discoverable and is an adult.
   */
  const careBands = asked.length > 0 ? asked : known;
  const rankedCaregivers = retrieved.caregivers
    .map((caregiver, index) => {
      const profile = {
        ages: caregiver.age_experience,
        strengths: caregiver.strengths,
        roles: caregiver.kind_of_care,
        rate: caregiver.rate_band,
      };
      const fit = careFit(body, careBands, profile);
      return {
        caregiver,
        index,
        fit,
        facts: careFacts(profile),
        role: fit.role ?? caregiver.kind_of_care[0] ?? null,
      };
    })
    /* Stable, so ties keep retrieval's own order: most families first. */
    .sort((a, b) => b.fit.score - a.fit.score || a.index - b.index);

  /* Already in the answer before this one, and not what this question names — what the *parent* wrote, not the
     rewrite (13 Nov, a parent-eyes review): "Cheaper ones?" became "cheaper swim lessons for a 5 year old", which
     names the tip "Cheaper swim lessons", so it went out in full on every turn of the thread. */
  const sentJustNow = (name: string): boolean =>
    !!input.lastAnswer && !mentionsName(input.said ?? body, name) &&
    (mentionsName(input.lastAnswer, name) || input.lastAnswer.toLowerCase().includes(name.toLowerCase()));
  /* A question about one place the answer has ("where is the second one?") is
     about that place: what they were sent just before is not sent again beside it. */
  const namesAPlace =
    retrieved.shares.some((share) => mentionsName(body, share.name)) ||
    publicInfo.findings.some((finding) => mentionsName(body, finding.name));
  /* The answer's plan, readable in the trace (6 Nov): what was asked, what each
     half found, what was dropped as not fitting and what repeats the last answer. */
  traceState(
    "answer_plan",
    { question: body, they_said: input.said ?? null, heard: input.heard ?? null, place: place.label, place_source: place.source, follows_last_answer: Boolean(input.lastAnswer), more: Boolean(input.more), deep: Boolean(deep) },
    {
      parents_found: retrievedAll.shares.map((s) => s.name),
      parents_dropped_not_fitting: retrievedAll.shares.filter((s) => !retrieved.shares.includes(s)).map((s) => s.name),
      unmet: fit.unmet,
      repeated_from_last_answer: retrieved.shares.filter((s) => sentJustNow(s.name)).map((s) => s.name),
      names_a_place: namesAPlace,
      web_found: publicFound.findings.map((f) => f.name),
      web_dropped_not_fitting: publicFound.findings.filter((f) => !publicInfo.findings.includes(f)).map((f) => f.name),
      caregivers: retrieved.caregivers.length,
    },
  );
  const allCandidates: AnswerCandidate[] = [
    ...retrieved.shares.filter((share) => !(namesAPlace && sentJustNow(share.name))).map((share, i) => ({
      /* Where retrieval put it. See AnswerCandidate.rank: without this the topic
         and the area it ranked by were computed and then thrown away, and a
         question about schools came back with a park (8 Sep). */
      /* ⚠ A record the question **names** leads (25 Sep). Walked over the
         relay: *"is Tom Sawyer Camps any good for a 6 year old?"* led with
         Kidspace, because the topic ranked it higher, and the camp asked about
         was one clause in "Also nearby". `mentionsName` needs two words, so a
         record called "Test" cannot promote itself out of any sentence. */
      rank: mentionsName(body, share.name) ? -1 : sentJustNow(share.name) ? 1000 + i : i,
      /* Not rendered — this is what `answers.share_ids` is written from, and
         therefore the only path by which 9.2 can ever find the contributors
         behind an answer that helped. */
      id: share.share_id,
      name: share.name,
      venue: share.venue,
      /* A product is a tip card (9 Oct) but a record to recommend, not advice:
         it is answered like any other place or class (21 Oct). */
      kind: share.subcategory === "products" ? "product" : share.kind,
      kind_word: subcategoryWord(share.subcategory),
      /* One is enough to place it, and the first is the one the record leads
         with. A list of five neighborhoods reads as a franchise. */
      area: share.neighborhoods[0] ?? null,
      price: priceLine(share.price_band, share.price_unit),
      worth: worthLine(share.worth_it, share.price_band),
      trust: share.trust,
      firsthand_count: share.firsthand_count,
      withdrawn: share.withdrawn,
      answer_ready: share.answer_ready,
      /**
       * A parent's own words, approved, and guarded in the SQL against a record
       * anybody flagged as naming a person.
       *
       * ⚠ **Typography is normalised; the words never are.** Measured on the
       * live graph the moment this shipped: one parent's caveat — *"Saturdays
       * are packed — take the 9am."* — carries an em dash, and one character
       * outside GSM-7 took a 304-character answer from **2 segments to 5**.
       * `toGsm7` only ever swaps a curly quote for a straight one and an em dash
       * for a hyphen, so nothing a parent *said* changes; and when it cannot
       * reach GSM-7 without dropping content it returns null, in which case the
       * note is **dropped whole** rather than mangled. Never truncated.
       *
       * ⚠ This is the opposite call from `blast-answer.ts`, deliberately: there
       * the asker paid $15 for those exact words and the segments are the cost
       * of the thing they bought. Here Pando is paying, on every answer.
       */
      /* Their words once: a record the last answer gave is named again, not quoted again. */
      notes: sentJustNow(share.name) ? undefined : {
        great: sendableNote(share.note_great),
        caveat: sendableNote(share.note_caveat),
        who_for: sendableNote(share.note_who_for),
        tip: sendableNote(share.note_tip),
      },
      /**
       * The contributor's first name, where they turned it on for this one
       * recommendation (10 Sep).
       *
       * ⚠ **Deliberately not through `sendableNote`**, which is the one place on
       * this path that rule is broken and it is broken on purpose. That helper
       * normalises typography and drops what it cannot make GSM-7 — right for a
       * sentence, wrong for a name twice over: rewriting "Zoë" as "Zoe" alters
       * somebody's name to save a segment, and dropping it withholds a
       * permission they explicitly granted. An accent costs segments and
       * `sendSms` already logs that.
       *
       * It survives a dropped note correctly without any handling here: the
       * composer reads the note *after* `sendableNote` has run, so a note that
       * could not be sent leaves `great` null and the name falls through to the
       * evidence sentence, which is exactly where it belongs when there is no
       * quote to attribute.
       */
      named_by: share.named_by,
      last_confirmed: share.last_confirmed_at,
    })),
    /**
     * A caregiver's line said "Elena V. - caregiver." and nothing else, while
     * the record held **what kind of care** and **which areas** — the two facts
     * a parent asking about care actually needs, dropped in the mapping exactly
     * as the shares' neighborhood was.
     *
     * The kind of care replaces the bare word "caregiver" rather than joining
     * it: "full-time" already says what she is. One area, not three — a list
     * reads as a service radius and costs the space a second candidate needs.
     * Both are missing on a caregiver with no profile of their own (Maria G.
     * today), and the line falls back to the plain word.
     */
    ...rankedCaregivers.map(({ caregiver, fit, facts, role }, i) => ({
      /* How well she fits the question, then how many families have employed
         her (29 Sep). Before this the only key was the second, so a newborn
         night nurse led an answer about after-school pick-ups. Ranks and never
         filters: see `careFit`. */
      rank: i,
      name: caregiver.display,
      kind: "caregiver",
      /* The kind of care the question asked for when she offers it, else the
         first she listed. */
      care: CAREGIVER_TYPES.find((t) => t.id === role)?.label ?? null,
      area: caregiver.areas[0] ?? null,
      /* What she agreed to have shown, and what she matches - see
         `lib/care-answer.ts` for what is deliberately not here. */
      care_facts: facts.full,
      care_brief: facts.brief,
      /* The parent's public "up front" note (30 Sep) — the same field a record's
         caveat travels in, so it reads "Heads up: …" in a lead answer. */
      notes: caregiver.up_front ? { caveat: caregiver.up_front } : undefined,
      fit: fit.fits.length > 0 ? fit.fits.join(", ") : null,
      trust: caregiver.trust,
      firsthand_count: caregiver.firsthand_count,
      last_confirmed: caregiver.last_confirmed_at,
    })),

    /**
     * What is generally known, last in the list and last to survive the budget.
     *
     * ⚠ **The labels are built here and are the public one alone.** That is
     * invariant 3 made structural rather than remembered: a web result has no
     * `share_contributions` behind it, so there is nothing that could compute a
     * parent claim for it, and `firsthand_count: 0` keeps it out of every count
     * the composer makes about people.
     *
     * `freshness: "fresh"` is the honest reading and not a flattering one: the
     * page was read moments ago. What it is **not** is `last_confirmed_at`,
     * which is a parent saying a record still holds — the composer only prints a
     * date for records that carry one, so this adds no claim.
     */
    /* A deep dive weighs every finding its deeper search returned; an answer shows two to four. */
    ...(deep ? publicInfo.findings : publicSlots(retrieved.shares.length + retrieved.caregivers.length, publicInfo, body, retrieved.shares[0]?.name ?? null))
      /* A name GSM-7 cannot carry at all drops the finding (review, 21 Oct): see sendableNote. */
      .filter((finding) => sendableNote(finding.name) !== null)
      .map((finding) => ({
      /**
       * ⚠ **Through `toGsm7`, and this is a billing fix rather than a nicety.**
       * A business name on a web page routinely carries a curly apostrophe or an
       * en dash — "Kidspace Children’s Museum" — and one character outside
       * GSM-7 moves the **whole message** to UCS-2, where the per-segment budget
       * falls from 153 to 67. Measured on a real answer: 426 chars / 3 segments
       * clean, and 439 chars / **7 segments** with one U+2019 in a finding's
       * name. `SMS_BUDGET` is documented as exactly three segments and is
       * counted in characters, so the constant's own invariant broke silently.
       *
       * Safe to rewrite, unlike everything in `sms-templates.ts`: a name Pando
       * read off a web page is neither registered copy nor a parent's own words.
       * `blast-answer.ts` keeps the opposite rule for exactly that reason — a
       * parent's em dash is forwarded verbatim, at their cost.
       */
      name: sendableNote(finding.name) ?? finding.name,
      /* The one fact the page stated, through the same GSM-7 normalisation as the
         name — a published price with an en dash would double the whole bill. */
      /* sendableNote, not `toGsm7 ?? text`: that sent the very text toGsm7 could
         not clean, and one such character makes the whole message UCS-2. */
      /* Ages, when, price first, so a cut line loses the extra fact before the price (18 Nov). */
      detail: keyFactsFirst(sendableNote(finding.detail)),
      kind: sendableNote(finding.what) ?? "a place",
      area: sendableNote(finding.area),
      /* The same place as a parents' record: said as that, not as another one (26 Oct). */
      same_as: retrieved.shares.find((share) => sameName(share.name, finding.name))?.name ?? null,
      trust: {
        labels: [TRUST_LABEL.PUBLIC],
        freshness: "fresh" as const,
        public_only: true,
      },
      firsthand_count: 0,
    }))
      /* …and with nothing its page stated, it has nothing to add beside them. */
      .filter((c) => !(c.same_as && !c.detail)),
  ];

  /**
   * "Any others?" is asked of what is left (29 Sep): whatever the parent has
   * already read is not offered twice. Records go by id, everything else by the
   * name in the text they were sent - see `alreadyGiven`.
   */
  const given = input.more
    ? { ids: input.more.shareIds, texts: input.more.texts }
    : null;
  const unrepeated = given
    ? allCandidates.filter((c) => !alreadyGiven(c, given))
    : allCandidates;
  /* A deep search ran without the exclusion list and looked our records up on
     purpose, so if the deep dive fails and this answer goes out instead, its
     findings about those records are dropped here - never one place under two
     trust labels (review M3). */
  const candidates = deep
    ? unrepeated.filter((c) => !(c.trust.public_only && retrieved.shares.some((s) => sameName(s.name, c.name))))
    : unrepeated;

  /* The deep dive takes the same candidates an answer would, and leaves here. */
  if (deep) {
    const delivered = await deliverDeepDive({
      deepDiveId: deep.id,
      marketId: marketOf(person),
      personId: person?.person_id ?? null,
      phone: from,
      question: body,
      childBirthYears: profile?.child_birth_years ?? [],
      /* Drive times start from the family's own area; the question's place
         only when Pando does not know where they live. */
      home: areaName(profile?.neighborhood) ?? place.label,
      homeIsTheirs: Boolean(areaName(profile?.neighborhood)),
      prefs: person ? await deepDiveFamily(person.person_id) : { travel_time: null, budget: null, logistics: [] },
      candidates: allCandidates,
      canAsk,
      shareIds: retrieved.shares.map((s) => s.share_id),
      /* GSM-7 or nothing (sendableNote): one character outside it moves the
         whole part to UCS-2. A field that cannot be made GSM-7 is dropped; a
         finding whose name or kind cannot is dropped whole (review H2). */
      web: (publicInfo.deep ?? []).flatMap((f) => {
        const name = sendableNote(f.name);
        const what = sendableNote(f.what);
        if (!name || !what) return [];
        return [
          {
            ...f,
            name,
            what,
            area: sendableNote(f.area),
            ages: sendableNote(f.ages),
            schedule: sendableNote(f.schedule),
            price: sendableNote(f.price),
            highlights: f.highlights.map(sendableNote).filter((h): h is string => h !== null),
            summary: sendableNote(f.summary),
            answers: f.answers.map(sendableNote).filter((a): a is string => a !== null),
          },
        ];
      }),
      focus: publicInfo.focus ?? [],
    });
    if (delivered) return;
    /* Could not be built: say so, then answer the ordinary way with what is in hand. */
    await sendSms({
      to: from,
      body: DEEP_DIVE_FAILED,
      category: "transactional",
      personId: person?.person_id,
      template: "deep_dive_failed",
      templateVersion: SMS_TEMPLATE_VERSION,
    });
  }

  /* Room for the warm rewrite's opening line when it will run — never on a
     care question, which is held for a person and not rewritten. */
  /* Nor when the answer opens on what nobody has mentioned (4 Nov): the rewrite's
     own opening reacts to the question, and would read as though it were met. */
  const voiceRoom = voiceConfigured() && !(wantsCare || retrieved.caregivers.length > 0) && fit.unmet === null;
  const composeWith = (headroom: boolean) => composeAnswer({
    /* Nowhere known: "on Pando", not "near you" (28 Oct, `place_unknown`). */
    candidates: place.source === "none" ? candidates.map((c) => ({ ...c, place_unknown: true })) : candidates,
    has_question: true,
    /* Chooses which of a record's notes go out when not all fit (22 Oct). */
    question: body,
    ...(headroom ? { headroom: VOICE_HEADROOM } : {}),
    /* "There's nothing from parents near Altadena on this yet." over a web-only answer (19 Nov). */
    place_label: place.label ? (toGsm7(place.label) ?? place.label) : null,
    ...(given
      ? {
          /* "More" after "No parent near you has mentioned …" still says so (review, 4 Nov). */
          opening: fit.unmet
            ? `${unmetLine(fit.unmet, body, false, place.source !== "none")} A few more that may help:`
            : "A few more that may fit:",
          nothing_left: candidates.length === 0,
        }
      : fit.unmet
        ? { opening: unmetLine(fit.unmet, body, candidates.some((c) => !c.trust.public_only), place.source !== "none") }
        : {}),
    /* Nobody near to ask is not "no budget": it must not reach a person as
       "someone is putting an answer together" (the generator_asked hold), which
       is a promise nobody near that place can keep. */
    /* A "more" with nobody to ask is still not "nothing from parents near X":
       parents' places near X were what it was sent first (26 Oct, the chat lab). */
    ...(canAsk
      ? {}
      : given
        ? { can_offer_blast: false }
        : { can_offer_blast: false, nobody_near: { place: place.label ? (toGsm7(place.label) ?? place.label) : null } }),
  });
  const composed = composeWith(voiceRoom);
  /**
   * The same answer at the full budget, for when the rewrite is refused (22 Oct).
   * Measured live: the rewrite was accepted 4 times in 21, and the 90 characters
   * held for it were exactly what squeezed a third parents' place out of three
   * answers in eight — so the parent paid for a rewrite they mostly never got.
   */
  const composedFull = voiceRoom ? composeWith(false) : composed;

  /**
   * Read three ways, and any one of them is enough: what the classifier decided,
   * what the words say, and whether a caregiver actually reached the answer. The
   * cost of missing it is the highest-stakes sentence Pando sends going out with
   * nobody having read it.
   */
  const caregiverRelated = wantsCare || retrieved.caregivers.length > 0;

  /**
   * ⚠ **Everything decided about an answer is decided from the draft that is
   * sent** (26 Oct review). The rewrite runs on the headroom draft; when it is
   * refused the full-budget draft goes out, and that one can use more parents'
   * places and end differently — measured: the headroom draft offered the
   * Network Ask and the full one did not. Reading the verdict, the next step and
   * the offers off the headroom draft stored `offer_blast` beside a text with no
   * offer in it, so a later "yes" could start an Ask nobody offered. So each
   * draft gets its own plan, and the one sent is the one whose plan is used.
   */
  const askLine = "\nWant me to ask a few nearby parents for more?";
  const planFor = async (draft: typeof composed) => {
    const verdict = routeAnswer({
      /**
       * Two readings, and the more cautious one wins.
       *
       * `classifyDemand` is the rule-based classifier and it stays the authority
       * on *which* class a question is, because each class is owed something
       * different (11 Aug). What it cannot do over SMS is find a class at all
       * without a category tap: its keyword net has no medical vocabulary, so
       * *"my 4 year old keeps having nosebleeds"* comes back `ordinary` — which
       * was harmless while every answer waited for a person and is not any more.
       *
       * So the model's `sensitive` flag can lift an `ordinary` reading to
       * `high_stakes`, and can never lower one. ⚠ **It lifts to `high_stakes` and
       * never to `named_allegation`**, deliberately: the flag is coarse and that
       * class carries its own storage rule (never circulated, review-only), which
       * is not something a boolean has said.
       */
      sensitivity,
      caregiver_related: caregiverRelated,
      public_only: draft.public_only,
      /* The parents' half only. A web result is information, never evidence:
         counting it here would let three pages lift an answer out of
         `low_evidence` and past the reviewer that thinness exists to summon. */
      used: draft.parent_used,
      next_step: draft.next_step,
    });
    /* Held as sensitive or because it is about a caregiver: its words stay out of the trace (12 Nov). */
    if (verdict.reason === "sensitive" || verdict.reason === "caregiver") traceSensitive();

    /**
     * Deep Dive, the proactive trigger (21 Oct): offered at the end of an answer
     * when the request has grown into a deep one, at most once a week, never on a
     * held, care or sensitive answer. **One ask per message**: the offer takes the
     * clarifying question's place, and the Network Ask offer ("Want me to ask a
     * few nearby parents?") is left out of this answer — its yes would otherwise
     * start an Ask the parent may not have meant. Where the composer's own text
     * is built around that ask ("That's everything I have…"), no deep dive is
     * offered.
     */
    const offerDeepEligible =
      !verdict.hold &&
      !ownsAPerson &&
      !caregiverRelated &&
      person !== null &&
      !draft.text.replace(askLine, "").includes("Want me to ask") &&
      deepDiveConfigured() &&
      /* Not after a question about one place (5 Nov): "where is the second one?"
         was answered with its address and "I'll rank these for your family". */
      !namesAPlace &&
      deepDiveWorthOffering(body, { more: Boolean(input.more) }) &&
      (await mayOfferDeepDive(person.person_id));
    const draftText = offerDeepEligible ? draft.text.replace(askLine, "") : draft.text;
    const nextStep = offerDeepEligible && draft.next_step === "offer_blast" ? "none" : draft.next_step;

    /**
     * Introductions, the proactive trigger (21 Oct) — the client's *"by the way,
     * a couple of people in your neighborhood go there too, want an
     * introduction?"*. About the record the answer leads with, when parents other
     * than the asker have been there; once a week at most; never on a held, care
     * or sensitive answer, never beside a deep-dive offer or the Network Ask offer
     * (one ask per message).
     */
    const lead =
      draft.used_ids.length > 0
        ? candidates.find(
            (c) =>
              c.id === draft.used_ids[0] &&
              !c.trust.public_only &&
              c.firsthand_count > 0 &&
              c.kind !== "caregiver" &&
              c.kind !== "tip",
          )
        : undefined;
    const introOthers =
      !offerDeepEligible &&
      !verdict.hold &&
      !ownsAPerson &&
      !caregiverRelated &&
      person !== null &&
      lead?.id &&
      !draftText.includes("Want me to ask")
        ? await introCandidateCount(String(lead.id), person.person_id)
        : 0;
    const offerIntroEligible = introOthers > 0 && person !== null && (await mayOfferIntro(person.person_id));

    return { draft, verdict, offerDeepEligible, draftText, nextStep, lead, introOthers, offerIntroEligible };
  };

  /**
   * The warm rewrite (21 Oct): the same facts, in a real person's voice. Only
   * on an answer that goes out without a reviewer and that parents back;
   * `acceptVoice` refuses any rewrite that moves a fact, and then the composed
   * text goes out exactly as before. Stored as sent, so the queue shows what
   * the parent read.
   */
  const first = await planFor(composed);
  const voiced =
    !first.verdict.hold && !caregiverRelated && composed.parent_used > 0 && fit.unmet === null
      ? await voiceAnswer({ question: body, said: input.said ?? null, text: first.draftText, candidates, budget: SMS_BUDGET })
      : null;
  /* Refused or not run: the full-budget draft, planned on its own. */
  const plan = voiced === null && composedFull !== composed ? await planFor(composedFull) : first;
  const { draft: sent, verdict, offerDeepEligible, nextStep, lead, introOthers, offerIntroEligible } = plan;
  /* A correction is answered as one (5 Nov): the warm rewrite takes it up in
     its opening; without one, the classifier's few words go first, room allowing. */
  const heardLine = !voiced && input.heard && plan.draftText.length + input.heard.length + 1 <= SMS_BUDGET ? input.heard : null;
  const answerText = voiced ?? (heardLine ? `${heardLine}\n${plan.draftText}` : plan.draftText);
  traceState("answer_text", { draft: plan.draftText }, { text: answerText, warm_rewrite: voiced !== null, heard: heardLine, held: verdict.hold ? verdict.reason : null, next_step: nextStep });

  const answerId = await queueAnswer({
    personId: person?.person_id ?? null,
    marketId: marketOf(person),
    phone: from,
    /* A follow-up is stored under its own text so the Send guard and the
       queue's duplicate note do not mistake it for the same answer twice. */
    question: input.more ? withMoreSuffix(body) : body,
    answerText,
    nextStep,
    labels: sent.labels,
    publicOnly: sent.public_only,
    holdReason: verdict.reason,
    shareIds: sent.used_ids,
  });

  /* Counts and enums only (invariant 7) — never the question, never the answer. */
  console.info("[sms:answer] queued", {
    queued: answerId !== null,
    used: sent.used,
    next_step: nextStep,
    hold: verdict.reason,
    permanent: verdict.permanent,
    place: place.source,
    supported: place.area !== null,
    askable,
  });

  if (answerId === null) {
    /* The queue write failed. For an ordinary question there is nothing more to
       do, but a health, legal or safety message must still get the resources
       the web flow gives immediately, and a person must still hear about it —
       silence here is the one failure this branch cannot afford. */
    if (ownsAPerson) {
      if (person) {
        await withDb(async (db: Db) => {
          await writeFlagIfNew(db, {
            severity: "escalation",
            reason: sensitivity === "high_stakes" ? "high_stakes_demand" : "named_allegation",
            subject_kind: "person",
            subject_id: person.person_id,
            person_id: person.person_id,
            excerpt: body.slice(0, 500),
          });
          return true;
        });
      }
      await sendSms({
        to: from,
        body: sensitivity === "high_stakes" ? highStakesReply(marketConfig(marketOf(person)).crisis, highStakesKind(input.heldAbout ? `${input.heldAbout} ${body}` : body)) : allegationReply(marketConfig(marketOf(person)).crisis),
        category: "transactional",
        personId: person?.person_id,
        template: sensitivity === "high_stakes" ? "answer_high_stakes" : "answer_allegation",
        templateVersion: SMS_TEMPLATE_VERSION,
      });
    }
    return;
  }

  /**
   * 5.4's question, finally sent.
   *
   * Asked **only when nothing is already pending**, which is the "one refusal is
   * a parent who did not want to answer" rule read forward: `pendingClarification`
   * is what `saveClarification` keys on, so asking again while one is open would
   * both nag and make the next reply ambiguous.
   *
   * The template is what makes the answer findable, so it is the clarify one
   * whenever a question rides along — otherwise `pendingClarification` could
   * never see it, which is precisely how this half stayed dead.
   */
  /* ⚠ "Pending" is the last clarify_* template **that is still unanswered**
     (25 Sep). `pendingClarification` returns the last one sent, answered or
     not, for seven days — so once the age was answered it kept reading as open
     and the area was never asked: walked over the relay, a stranger answered
     "she's 3" and then asked two more questions with no area question, and her
     "Pasadena" was read as small talk. The records decide, the same rule the
     reading branch above has followed since 21 Sep: a pending question the
     profile has since answered is not pending. */
  const pendingAsked = person ? await pendingClarification(person.person_id) : null;
  const nextAsked = person ? nextQuestion(person.profile) : null;
  /* Never ask what this very message just said (26 Oct, the SMS lab): *"swim
     classes for a 4 year old in Altadena"* came back ending "How old are your
     kids?". The profile is still missing it, so it is asked another time — a
     question about one child is not every child's age. */
  const saidHere =
    (nextAsked === "child_age" && bandsInQuestion(body).length > 0) ||
    (nextAsked === "neighborhood" && placePhraseIn(body) !== null);
  const asking = nextAsked && pendingAsked !== nextAsked && !saidHere ? nextAsked : null;

  /**
   * The answer itself when nothing needs a person, and the holding line when
   * something does.
   *
   * ⚠ **This path is new on 8 Sep and is the whole of the automation.** Until
   * then `PILOT_HOLD_EVERYTHING` held every answer and this function only ever
   * sent `heldReply`; the client's instruction is that only sensitive messages
   * reach the admin. What decides is `routeAnswer` and nothing here: sensitive,
   * caregiver-related and "the generator asked for a person" are permanent
   * holds, and thin or parent-less answers wait too.
   *
   * **The text sent is the text that was stored**, which is 5.8's rule arriving
   * one path earlier: `answer_text` went into the queue a moment ago and this
   * sends that same string, so what a reviewer reads afterwards in
   * `/admin/answers` is exactly what the parent received.
   *
   * **The row is marked sent only if the send went**, never on the attempt —
   * `sendSms` runs opt-out, quiet hours and the protection rules and can refuse,
   * and a row claiming `sent` for a message a carrier rejected is the same lie
   * as `persisted: true` on a failed write. A refusal leaves it in the queue,
   * where an admin can send it by hand.
   *
   * The clarifying question rides along either way: it is one outbound per
   * inbound, and this is the only one.
   */
  /**
   * A health, legal or safety question, or a claim about a named person, is not
   * owed "an answer from local parents" (25 Sep). It gets the web D1 flow's
   * answer — professional resources now, or the quiet line an allegation is
   * owed — and an escalation flag, which is the half of that promise the queue
   * alone never kept: a held answer is a row somebody reads when they open the
   * page, and a flag is what puts it in front of them today.
   *
   * No clarifying question rides along. Asking a child's age under a message
   * about a fever is the wrong next sentence, and 5.4 will ask on the next turn.
   */
  const urgent =
    sensitivity === "high_stakes" || sensitivity === "named_allegation" ? sensitivity : null;
  if (urgent && answerId) {
    await withDb(async (db: Db) => {
      await writeFlagIfNew(db, {
        severity: "escalation",
        reason: urgent === "high_stakes" ? "high_stakes_demand" : "named_allegation",
        subject_kind: "answer",
        subject_id: answerId,
        person_id: person?.person_id ?? null,
        excerpt: body.slice(0, 500),
      });
      return true;
    });
  }

  /* The deep-dive offer (decided above), only once the answer is on record. */
  const offerDeep = offerDeepEligible && !urgent && answerId !== null;
  const offerIntro = !offerDeep && offerIntroEligible && !urgent && answerId !== null && lead !== undefined;

  /* One ask per message, the Network Ask offer included (copy review, 22 Oct):
     "Want me to ask a few nearby parents?" then "Mind if I ask one more
     thing?" — a "yes" meant for the second started an Ask. The clarifying
     question waits for the next turn. */
  const clarifier =
    asking && !urgent && !offerDeep && !offerIntro && nextStep !== "offer_blast" && !answerText.includes("Want me to ask")
      ? CLARIFYING_COPY[asking]
      : null;
  const sending = !verdict.hold;
  /* A question in another language is answered in English and says so (13 Nov, a parent-eyes review). */
  const languageLine = otherLanguageLine(input.said ?? body);
  const shown = languageLine ? `${languageLine}\n${answerText}` : answerText;
  const text = sending
    ? offerDeep
      ? `${shown}\n\n${deepDiveOffer(sent.parent_used > 0)}`
      : offerIntro && lead
        ? `${shown}\n\n${introOffer(lead.name, introOthers)}`
        : clarifier
        ? `${shown}\n\n${clarifier}`
        : shown
    : urgent === "high_stakes"
      ? highStakesReply(marketConfig(marketOf(person)).crisis, highStakesKind(input.heldAbout ? `${input.heldAbout} ${body}` : body))
      : urgent === "named_allegation"
        ? allegationReply(marketConfig(marketOf(person)).crisis)
        : heldReply(clarifier);

  /* RCS buttons (29 Oct, lib/sms-rich.ts) for the one question the message ends
     on, never on a crisis reply. The card is the same text with "Reply …" gone:
     the deep-dive and intro offers by their card wording, the participation
     question wherever it rides (under an answer or a held reply), and the Network
     Ask offer only when the text still carries it. */
  const participation = participationCard(text);
  /* 3 Nov: the age question carries "No kids", for a person with none. */
  const childAge = childAgeCard(text);
  const rich: { kind: RichKind; card?: string } | undefined = urgent
    ? undefined
    : sending && offerDeep
      ? { kind: "deep_offer", card: `${answerText}\n\n${deepDiveOfferCard(sent.parent_used > 0)}` }
      : sending && offerIntro && lead
        ? { kind: "intro_offer", card: `${answerText}\n\n${introOfferCard(lead.name, introOthers)}` }
        : participation
          ? { kind: "settings_allowance", card: participation }
          : childAge
            ? { kind: "child_age", card: childAge }
            : sending
            ? askOfferRich(nextStep, answerText)
            : undefined;

  const result = await sendSms({
    to: from,
    body: text,
    category: "transactional",
    personId: person?.person_id,
    rich,
    template: urgent
      ? urgent === "high_stakes"
        ? "answer_high_stakes"
        : "answer_allegation"
      : offerDeep && sending
      ? "answer_deep_offer"
      : offerIntro && sending
      ? "answer_intro_offer"
      : clarifier && asking
      ? clarifyTemplate(asking)
      : sending
        ? "answer_sent"
        : "answer_queued",
    templateVersion: SMS_TEMPLATE_VERSION,
  });

  if (sending && result.sent) await markAnswerSent(answerId);
  /* The offer is a row the moment it went out, so "offered, never answered" is countable. */
  if (offerDeep && sending && result.sent && person) {
    /* The wording follows what was sent: a parents' record cut by the budget is not "what local parents said" (26 Oct review). */
    await recordDeepDiveOffer({ personId: person.person_id, question: body, sourceAnswerId: answerId, offerVersion: deepDiveOfferVersion(sent.parent_used > 0) });
  }
  if (offerIntro && sending && result.sent && person && lead?.id) {
    await recordIntroOffer({ personId: person.person_id, shareId: String(lead.id), shareName: lead.name, answerId });
  }

  console.info("[sms:answer] delivered", {
    auto: sending,
    sent: result.sent,
    reason: result.sent ? null : result.reason,
  });
}

/**
 * handleInboundMessage, as one trace (27 Oct, lib/server/trace.ts) — and, since
 * 4 Nov, as one burst: texts sent in a row are gathered and run as one message
 * (`lib/inbound-burst.ts`). What must not wait does not: a keyword or DELETE
 * (a decision about Pando, acted on at once and never merged into a sentence),
 * and a tapped button when nothing else is gathering (a tap is a whole answer).
 *
 * DELETE and STOP also end what the number still had in hand (`endTurns`): a
 * burst still gathering, and turns waiting in the queue (review, 4 Nov — a
 * question two seconds before DELETE recreated the deleted parent). Every
 * other turn, a tap included, runs in the number's queue, so a text typed
 * while a tapped YES is being answered follows it.
 */
export async function handleInboundMessage(
  input: Parameters<typeof handleInboundMessageUntraced>[0] & {
    /** It was a tapped RCS button (`ButtonPayload`). */
    tap?: boolean;
  },
): Promise<void> {
  const { tap, ...message } = input;
  const keyword = keywordThroughTwilio(message.body, { optOutType: message.optOutType, viaTwilio: message.viaTwilio === true });
  if (keyword === "opt_out" || isDeleteRequest(message.body)) {
    for (const url of endTurns(message.from)) await deleteTwilioMedia(url);
    return handleOne(message);
  }
  if (keyword !== null) return handleOne(message);
  if (tap === true && !burstOpen(message.from)) return oneAtATime(message.from, () => handleOne(message));
  const part = { body: message.body, channel: message.channel, media: message.media };
  /* A short follow-up to the answer just sent closes after 2 s, not 5 (11 Dec, agent plan) — while the agent is on. */
  const quick = quickFollowUp(message.from, part) && (await agentEnabled(message.from));
  if (quick) console.info("[sms:inbound] quick follow-up", { quiet_ms: BURST_QUIET_FOLLOWUP_MS });
  const parts = await gatherBurst(message.from, part, quick ? { quietMs: BURST_QUIET_FOLLOWUP_MS, maxMs: BURST_MAX_MS } : undefined);
  if (!parts) return;
  /* A bare reply leading the burst is its own turn; texts that only thank are set aside (`splitBurst`). */
  const { reply, rest } = splitBurst(parts);
  const burst = combineBurst(rest);
  /* Counts and kinds only (invariant 7). One burst is one inbound row: one thing said to Pando. */
  if (parts.length > 1) console.info("[sms:inbound] burst", { messages: parts.length, media: burst.media?.kind ?? null, unused: burst.unused.length, reply_first: reply !== null });
  /* After any turn of theirs still being answered, so a follow-up follows it. */
  await oneAtATime(message.from, async () => {
    for (const url of burst.unused) await deleteTwilioMedia(url);
    if (reply) await handleOne({ ...message, body: reply.body, channel: reply.channel ?? message.channel, media: undefined });
    await handleOne({ ...message, body: burst.body, channel: burst.channel ?? message.channel, media: burst.media });
  });
}

async function handleOne(input: Parameters<typeof handleInboundMessageUntraced>[0]): ReturnType<typeof handleInboundMessageUntraced> {
  return withTrace("sms_inbound", async () => {
    /* What the parent sent, onto the trace's input (5 Nov, `traceContent`): the text, and what media came with it. */
    traceContent({ said: [input.media ? `[${input.media.kind}${input.media.also?.length ? ` x${input.media.also.length + 1}` : ""}]` : "", input.body].filter(Boolean).join(" ") });
    if (sensitiveText(input.body)) traceSensitive();
    /* "Pando is typing…" while an ordinary text over RCS is answered (29 Oct,
       lib/rcs-typing.ts). Not for a keyword: Twilio or the keyword step answers
       those at once. The first reply sent stops it; so does the end of the run. */
    const stopTyping = input.channel === "rcs" && keywordOf(input.body) === null ? startTyping(input.from) : null;
    try {
      return await handleInboundMessageUntraced(input);
    } finally {
      stopTyping?.();
    }
  });
}
