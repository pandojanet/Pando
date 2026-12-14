# Where the logic lives

> Document type: **inventory**. Moved out of [CLAUDE.md](../../CLAUDE.md) on 4 Oct 2026.
> This is the reuse catalogue: search it before adding a module, and add a line in the
> same change when you add one that others should find.

Admin pieces for Pando MCP — 20 Nov: `Toggle` (`components/admin/kit.tsx`, a real on/off switch), `ConnectScreen` (the OAuth consent screen) and `AdminFrame` (pages that stand alone without the admin menu). Tests against a real Postgres — 20 Nov: `web/scripts/lib/pglite-server.mjs` (in-memory PGlite on 127.0.0.1, every migration) and `web/scripts/lib/server-loader.mjs` (load server code outside Next); used by `test:mcp-db`. Critical alerts — 20 Nov. `web/lib/alerts.ts` (pure: what is critical, said once, the Slack text) · `web/lib/server/alerts.ts` (`runCriticalAlerts`, the `critical_alerts` job). Pando MCP — 20 Nov. The interface: [pando-mcp.md](pando-mcp.md). `web/lib/mcp/oauth.ts` (pure: PKCE, secret hashing, redirect matching, the discovery
                       documents) · `web/lib/server/mcp/` (`server.ts` — the tools and the one wrapper
                       every tool runs in: switch, call log; `authorize.ts`, `bearer.ts`, `costs.ts`, `plugin-repo.ts` — the plugin's skills, agents and connectors: Pando's one shape for each file, the rules a change must keep, reading the repo and the commit an admin's *Commit to plugin* runs) · `lib/mcp/call-reasons.ts` (why a call did not answer — the codes `mcp_calls.reason` takes; labels in `lib/admin/labels.ts`) · `lib/server/mcp/unavailable.ts` (`unavailable(text)`: a tool answer that an outside service did not answer, logged as a failure) · `lib/mcp/tool-names.ts` (every Pando MCP tool and whether it writes — the server registers from it; `ownToolName` — a tool's name without the connection's part) · `lib/admin/line-diff.ts` (a line diff for the admin) · digest candidates (20 Nov): `datesMiss` / `candidatesForGroup` / `withCandidates` in `lib/digest.ts`, `approvedCandidates` in `lib/server/repo/digest.ts` ·
                       `web/lib/server/repo/mcp.ts` (clients, codes, tokens, the switch, `mcp_calls`) ·
                       `mcp-read.ts` (totals and records with no names, `impactTotals`, `JOIN_CHANNELS` — sign-ups by channel, a record's trust labels) · `mcp-contributors.ts` (`contributorLoad`: contributor load by the send layer's own rules, 26 Nov) · `lib/messages-summary.ts` + `lib/server/mcp/messages.ts` (Twilio's record of the messages beside `message_log`, counts and SIDs only; 27 Nov) · `lib/budget.ts` (the monthly SMS and AI budgets: `readBudget`, `budgetStatus` — spend against each, the pace for the month; 26 Nov) · `mcp-proposals.ts` · `mcp-sources.ts` (the sources & partners list, 23 Nov) · `rateBlocked` in `lib/server/rate-limit.ts` (over a limit without counting the request) · the
                       `proposal.*` / `mcp.*` cases in `admin-write.ts` · `/admin/connect`,
                       `/admin/proposals`, `/admin/mcp`. A new tool goes through `tool()` in server.ts.
`web/lib/server/db.ts` — the one connection (`getDb`, `withDb`, a pool of 15); `readWithRetry` runs a **read** once more when its connection was lost (`isTransientDbError` tells a lost socket from a statement's own error) — never a write (24 Nov).
`web/lib/questions.ts` — the profile questionnaire (order, gating, weights, P3–P14).
`web/lib/home-places.ts` — where a parent lives: her §5 place list and the
                       ZIPs that reach it. A ZIP names a place only
                       sometimes — 15 of 62 are shared — so the resolution
                       is many-to-many both ways. Pure; `places:sync` puts
                       the same places into `market_options`.
`web/lib/geo.ts` — reading what Google said about a place **or an establishment**,
                       and **refusing to
                       type it**: `locality` cannot tell an incorporated city
                       from an unincorporated one, and 16 of her 52 places are
                       unincorporated. Pure, so `npm run test:geo` loads it.
`web/lib/server/geocode.ts` — the **only** place Pando talks to Google Maps (speech
                       is `google-speech.ts`), and since
                       16 Sep it makes **two** requests: Geocoding for a town or a
                       ZIP, Places Text Search for a named school, class, club or
                       place of worship. One caller, `fetch`, no SDK; the cost guard and the cache
                       live here, and no key answers `not_configured` rather
                       than an empty result. Since 30 Nov also `findListings` for Pando
                       MCP's `find_places` (a day's memory, `mcp_places` server-wide ceiling);
                       `web/lib/place-listing.ts` reads the listing — never a phone or a rating.
`web/lib/demand.ts` — D1 routing: what Pando says back to which kind of question.
`web/lib/server/demand-body.ts` — `demandFromBody`: a D1 request body → what may be stored (classified server-side, sensitive ones only with permission). Every route taking a D1 uses it.
`web/lib/seed-gate.ts` — link-only access: the marker cookie, and which screens
                       need it. `proxy.ts` issues it on `/join` and enforces it
                       on the rest. Not authentication — see [decisions.md](../decisions.md).
`web/lib/caregiver-invite.ts` — the message the parent sends themselves (C11).
`web/lib/server/repo/parent-delete.ts` · `app/api/seed/delete/route.ts` — the
                       **one** "remove me", reached by the web control *and*
                       by texting DELETE since 14 Sep. —
                       a parent removing their own profile (§1). One
                       `delete from people`: the person cascades, what they
                       contributed is detached and stays. The phone comes
                       from the verification; there is no request body.
`web/lib/server/repo/referral.ts` — a parent's own link, and who referred whom.
                       A `personal` `invites` row rather than a table of its
                       own, so it inherits attribution, the cache and the funnel.
`web/components/seed/ProfileDepth.tsx` — how full a profile is, and why filling it
                       in is worth a parent’s time. Measured by `profileDepth`,
                       which is **not** the stored `profileCompleteness` — see
                       [decisions.md](../decisions.md).
`web/components/seed/ReferralInvite.tsx` — that link on screen: the popup over
                       `/share`, the panel on `/done`, one icon copy button.
`web/components/seed/SignIn.tsx` · `web/app/api/seed/me/route.ts` — coming back
                       with a number and a code. The phone is read from the
                       verification the server recorded, never from the request.
`web/lib/caregiver-flow.ts` — 2C: the caregiver's own questions (G1–G10), as data.
`web/lib/caregiver-options.ts` — the option lists **both** caregiver surfaces share.
`web/lib/server/repo/caregiver.ts` — 2C: writing a claim, in one transaction,
                       and `deleteCaregiverClaim` — the **one** copy of the
                       cascade both the admin button and DELETE run.
`web/components/admin/Standing.tsx` — M14.4. Counters, response rate, tier and
                       limits. A third view on the contributors page, and the
                       first thing that ever read `lib/tiers.ts`.
`web/app/(admin)/admin/impact/page.tsx` — M14.6. 9.1 joined to 9.2, so "helped
                       but never thanked" is visible at all.
`web/app/(admin)/admin/freshness/page.tsx` — M14.9. Retire it, or keep it
                       marked old. The two write actions the flag never had.
`web/lib/outreach-policy.ts` — M8. The four contributor-protection rows as pure
                       rules: the 48-hour gap, the 5/10/as-relevant ceiling, the
                       25%/30-day governor, the ping limits, and the SETTINGS
                       exchange. No runtime imports, so `test:outreach` loads it
                       in plain node — and most of its checks assert a refusal.
`web/lib/server/repo/outreach.ts` `marketZoneOf` — a person's market time zone as a
                       SQL fragment, from the registry. Any "today" or "this month"
                       about a parent in SQL goes through it, never `now()::date`.
`web/lib/analytics.ts` `scrubAnalyticsEvent` · `scrubAnalyticsUrl` — what PostHog may
                       see of a URL; the provider's `before_send`. A new secret in a
                       URL, or a new private route, is added here.
`web/scripts/stage-outreach.mjs` — `npm run stage:outreach` — the rows that make
                       the gap and the governor fire, so they can be walked
                       without waiting a month. Asserts nothing: every
                       judgement is left to production code.
`web/lib/recent-activity.ts` — what one recent recommendation may say about
                       itself on `/join` (town only past 3 verified parents,
                       coarse category, time bucket, never a caregiver). Pure;
                       the query is `lib/server/repo/recent-activity.ts`.
`web/lib/rate-limits.ts` — M15.4. How often one caller may hit each public
                       endpoint, and **which `X-Forwarded-For` entry is
                       actually theirs**. Pure; imports nothing.
`web/lib/admin/request-guard.ts` — `refuseForeignAdminWrite(request, route)`:
                       the first line of every admin POST/PUT/PATCH/DELETE —
                       refuses another site's Origin/Referer (403) and a body
                       that is not JSON (415). Pure; `test:security` pins it.
`web/lib/server/rate-limit.ts` — the counters, and the one line a route adds.
                       In-process, which is honest about needing to move the day
                       there are two containers.
`web/lib/sms-segments.ts` — M13.3. What a message actually costs to send, and
                       where it breaks. One character outside GSM-7 halves the
                       budget; this measures and never rewrites registered copy.
`web/lib/sms-rich.ts` — RCS quick replies. The nine kinds (button sets), their
                       titles and ids, the env var that switches each on, `tapText`
                       (a tap's id → its word), and the Content Template an operator
                       creates. Pure; `test:rich` pins it. Used through
                       `sendSms({ rich: { kind, card } })`; card texts live beside the
                       SMS texts they shorten.
`web/lib/rcs-typing.ts` — "Pando is typing…" on RCS: when the dots start, repeat and
                       stop (`createTyping`), and `inboundChannel` (RCS or SMS from
                       `ChannelMetadata`). Pure; `test:rich` pins it. Used through
                       `startTyping` / `resumeTyping` in `lib/server/sms.ts`, which
                       makes the Twilio request; every `sendSms` stops the dots.
`web/lib/server/welcome.ts` — `welcomeOnce`: the opt-in welcome (`welcomeSms`), once per person,
                       read from `message_log`; called by a first text and a web join (2 Dec).
`web/lib/server/repo/retry.ts` — M13.4. Which failed messages are worth sending
                       again, and rebuilding the three that can be.
`web/app/(admin)/admin/blasts/page.tsx` — M14.3. The Ask, its pool before it
                       goes out, and the verbs nobody could reach: release it, mark
                       it answered. Nothing on it is priced.
`web/lib/pending-question.ts` — what Pando says when it cannot read a
                       message, how much of the exchange it remembers, and when
                       to stop asking and fetch a person. Pure.
`web/lib/server/repo/pending-question.ts` — the turns themselves
                       (`drizzle/0035`), the only place SMS conversation text
                       is kept.
`web/lib/server/agent/` — the conversational agent (11 Dec, behind `app_settings.pando_agent`):
                       `agent.ts` (`runAgentTurn` — the loop, reviewer, fallback;
                       `agentAnswer` — queue, state, send), `tools.ts` (`AGENT_TOOLS`,
                       `TurnRegistry` refs p1/w1/e1/g1, the four lookups). Pure halves:
                       `web/lib/agent-profile.ts` (`saidIn`, `childrenInWords`, `bornFrom`, `profileNow`,
                       `profileOwed`, `asksName` — getting to know a new parent, 14 Dec),
                       `web/lib/agent-voice.ts` (`AGENT_SYSTEM`, `JANET_EXAMPLES`,
                       `renderContext`, `readAgentState`) and `web/lib/agent-guard.ts`
                       (`checkReply`, `tidyReply`, `endsOnAskOffer`, `questionCount`).
                       Rows: `web/lib/server/repo/agent.ts` (`agentEnabled`,
                       `agentConversation`, `saveAgentState`, `upcomingEvents`).
                       Test-case run: `web/scripts/agent-replay.mts` + `agent-cases.json`.
`web/lib/server/web-search.ts` — what is generally known about a question,
                       from the open web. Public labels only, never a person,
                       never for a question about care, off by default.
`web/lib/public-info.ts` — reading what came back. Pure, so a node test can
                       load it; every branch drops rather than repairs.
                       `npm run probe:web-search` is the live matrix behind it
                       — ten questions across contexts, through the real pipeline.
`web/lib/seed-chat/subcategories.ts` — the client's 11 sub-categories, which button
                       each sits under, labels and classifier hints (9 Oct).
`web/lib/seed-chat/assist.ts` — `conversationOf` (a card's chat for the model, name as the token), `nameAllowed` / `NAMES_PER_CARD`, `PREFETCH_MAX_OPTIONS`, `worthAskingAhead` / `ASK_AHEAD_*` (an unsent answer asked ahead), `turnNeeds` / `isFixedStep` (what the model writes on a turn); `NAME_TOKEN` / `readName` / `fillName` / `nameThisTurn`: the parent's first name in model text without the model ever seeing it (12 Oct). Reuse for any other model wording that should address the parent.
`web/lib/seed-chat/assist.ts` · `web/lib/server/assist.ts` — `/api/seed/assist`:
                       classify a card into its sub-category and reword the rest
                       (Haiku); the pure half refuses anything off-list or unsafe.
`web/lib/seed-chat/follow-up.ts` — `followUpFor`: one follow-up per required or
                       descriptive answer that is empty or thin (replaced confirm-back).
`web/lib/provider-check.ts` · `web/lib/server/provider-check.ts` — is the doctor a
                       parent named real (8 Oct): the NPPES NPI Registry API since
                       9 Oct (`npiQuery` / `readNpiResults`; DCA before), then
                       the web.
                       The pure half refuses any claimed match whose URL the
                       search did not return, or whose name does not carry the
                       typed one's words (`test:provider-check`). A failed search
                       writes nothing — "could not check" is never "not found".
`web/components/site/ShareQr.tsx` — the QR code that opens https://pando.is, as one
                       SVG path (no QR library); how to regenerate it is in its header.
`web/lib/contact-details.ts` — 28 Oct. `maskContactDetails` / `hasContactDetail`: a phone number (ten or more digits, any US format) or an email typed into prose, masked as `[number]` / `[email]`. Used wherever text that may describe a person is written — the SMS capture's answers, a caregiver card's fields, a flag's excerpt (invariant 13). Pure; `test:capture` pins it.
`web/lib/matching.ts` `firstNamesIn` / `maskNames` — 18 / 23 Nov. The child a question is for, read from the sentence's shape (*for Jasper*, *my son Jasper*, *Ella is 4*, *Jasper loves…*), never from a list of names; `maskNames` turns each into `[name]`, also mid-text, accented, hyphenated and lowercase after *my son…*. Use after `maskContactDetails` before quoting a parent's words anywhere outside the admin (Pando MCP's `unanswered_questions` and `get_record`). Errs toward masking; a lowercase name after *for*, an all-capitals one or one in no shape is not caught, so a sensitive or caregiver question is counted, never quoted. Pure; `test:matching` pins it.
`web/lib/server/verify.ts` `endVerifiedSessions` · `web/lib/storage.ts` `forgetThisDevice` · `web/lib/analytics.ts` `forgetAnalyticsIdentity` — 24 Nov. Signing a number out for good: every confirmed session of the number ends on the server (expired, not deleted — the send ceiling counts on the rows); every `pando.` key leaves local and session storage; posthog gets a fresh anonymous id. The parent's own delete uses all three (`deleteParentByPhone`, `DeleteProfile`); a future "sign out" should too. `test:profile-delete` pins them.
`web/lib/account-sync.ts` + `web/components/seed/useAccountSync.ts` + `AccountNoticeNote` — 24 Nov. The phone's copy against the database: `claimsAccount` (is there an account to check), `reconcile` (pure: the copy and `/api/seed/me` → draft · in_step · signed_out · erased · offline), `signInHref` / `safeNext` (where a sign-in returns — ours only). Any new screen that shows a saved profile calls `useAccountSync` with its own session state and holds its content until `checked`; `/signin` merges through `reconcile` too. `test:account-sync` pins them.

`web/lib/media-note.ts` + `web/lib/server/media-note.ts` + `web/lib/server/repo/media-notes.ts` — 3 Nov. A voice note, video, picture or PDF over MMS/RCS: `inboundMediaFrom` picks it from Twilio's webhook fields (Twilio URLs only; spoken words first, then a picture, then a PDF), `readInboundMedia` fetches it with the account credentials and reads it (Deepgram for speech, Claude for a picture or PDF), `mediaConfirmSms`/`mediaConfirmCard` read it back, `media_notes` (drizzle/0063) holds the words and the media URL until the person answers, and `deleteTwilioMedia` removes the media at Twilio then. Wired in `inbound.ts` (`mediaNoteStep`, `mediaReplyStep`) before every other step. `test:media`.
`web/lib/server/google-speech.ts` — 4 Nov. Google Speech-to-Text v2 (`chirp_3`, `us`) hearing the same voice note as Deepgram, at the same time, for comparison: a service-account JWT traded for an OAuth token (cached), plain `fetch`, no SDK; without one, a console API key on the older v1 API (`transcribeV1`, AMR/Opus/WAV/FLAC only). Whatever was heard is then tidied by `tidyTranscript` in `media-note.ts` (Claude, told the market's places from `marketAreas`) before it is read back. `hear` in `media-note.ts` picks whose words are read back (`SPEECH_PRIMARY`, Deepgram by default; the other when the first heard nothing) and logs `[media] compared`.

`erasePersonIn` in `web/lib/server/repo/parent-delete.ts` — 3 Nov. The one definition of erasing a person, inside the caller's transaction: the parent's DELETE keeps their recommendations, an admin's `person.reset` takes them and any place or caregiver nobody else has a word about. `profileErasedOnServer` / `joinAgainHref` in `web/lib/api-client.ts`: a device whose saved profile is gone on the server drops its copy. `test:reset`.

`web/lib/digest-cohorts.ts` — 4 Nov. The digest's groups: `familyFeatures`, `likeness` (weighted Jaccard), `groupFamilies` (the number of groups from the families), `cohortProfile` (what each group's search is told), `joinDrawn` (a later sign-up joins the day's drawn group it is like; `drawnCohorts` in `repo/digest.ts` reads them), `stageWithAges`. Read by `runWeeklyDigest` (`repo/jobs.ts`).
`web/lib/conversation-memory.ts` + `web/lib/server/repo/conversation-memory.ts` — 12 Nov. A parent's older SMS exchanges as a structured memory: `mayFold` (what may be filed), `readMemoryAsks` / `validMemory` (only allowed values — `MEMORY_TOPICS`, market areas, `MEMORY_WHEN`, `MEMORY_REACTIONS`; no free text, no names), `mergeMemory`, `memoryLine` (what the classifier sees); `memoryFor` / `foldMemory` / `forgetMemory` / `expireMemory` the records (`conversation_summaries`, drizzle/0066). `test:memory`.
**Interests (25 Nov):** `MEMORY_TOPIC_WORDS` / `topicsIn` / `touchesInterest` (a text read for a `MEMORY_TOPICS` value, whole words), `familyInterests` (a family's topics: the week's unheld questions, then the memory; at most 3), `interestsBriefLine` (the web search's lean); `familyInterestsFor(personIds)` reads them for any number of people in two queries. Used by an open question (`isOpenQuestion` in `web/lib/matching.ts`) and the weekly digest (`ASKED_AFFINITY` / `askedTopics` in `web/lib/digest-cohorts.ts`, the `leans` order in `pickForPerson`).
`web/lib/onboarding.ts` `profileFirst` (what to ask before answering: the access model — free first question, then the ages and the area, in `nextQuestion`'s order), `ageFirstQuestion` / `ageFirstCard` / `areaFirstQuestion` (its copy), `homeAreaPhrase` ("we live in …") + `web/lib/server/repo/onboarding.ts` `rememberHomeArea` (into an empty profile only) + `web/lib/server/repo/answers.ts` `hasAskedBefore` — 25 Nov. `test:onboarding`.
`web/lib/onboarding.ts` `ownChildAges` + `web/lib/server/repo/onboarding.ts` `rememberChildAges` — 25 Nov.
Who a request is for — 25 Nov: `FOR_WHOM` / `IntentResult.for_whom` in `web/lib/intent.ts` (from the classifier), `forWhomQuestion`, `whereQuestion` and `stillMissing` (a clarifying question is open while its fact is missing) in `web/lib/onboarding.ts`, `sentTemplateWithin` in `web/lib/server/repo/onboarding.ts` (a non-`clarify_*` question at most once a week); `selectPool({ topics, forSelf })` in `web/lib/server/repo/blast.ts`.
Digest details — 25 Nov: `itemDetails` (a found item's price / about / popular, kept only as its page bears them out) in `web/lib/digest.ts`; `detailsSms` / `reminderDeclinedSms` in `web/lib/digest-followup.ts`; `markDetailsShown` / `lastDetailsItem` / `clearPick` in `web/lib/server/repo/digest-followup.ts`; `hasDigestDetails` / `detailColumns` in `web/lib/server/repo/digest.ts` (drizzle/0081, read only once applied). The ages a question states for the parent's own children ("my 8 year old", "my son is 6"), kept only into a profile with no child and no "no kids"; `insertChildren` is the one write of `children` rows from SMS. `test:onboarding`.

`web/lib/digest.ts` + `web/lib/server/digest-agent.ts` + `web/lib/server/repo/digest.ts` — 3 Nov. The weekly digest: `atSameVenue` (one venue, not one town, chain or library system — one item per venue in `pickForPerson`, 11 Nov), `digestDue` (Saturday 9–20 on a market clock), `readAgentItems` (what of the agent's findings may be sent — a link to a page its search returned or it read, the item named on a page it read (`onPage` over `notePageBlocks`, 10 Nov), a link it never opened moved to a page it read that names the item (`pageNaming`, 11 Nov), dates in the window, one per thing (`sameThing`), the stated dates on the page read (`datesOnPage` / `textDates`, 12 Nov)), `poolForFamily` (other groups' items for a family's other children), `ageFits` / `pickForPerson`, `composeDigest`, `digestCommand` (DIGEST / DIGEST OFF); `findDigestItems` is the agent; `digestEdition` / `digestRecipients` / `recordDigestSend` / `setDigestConsent` the records. The job body is `runWeeklyDigest(now, isTest)` in `repo/jobs.ts`. `test:digest`.

`web/app/(admin)/admin/digests/page.tsx` + `digestRows` in `web/lib/server/repo/admin-read.ts` — 12 Nov. The admin's weekly digests: weeks → groups → items, picks and the texts families were sent (rebuilt with `composeDigest` from `digest_sends.item_ids`); `DIGEST_EDITION_STATUS` / `DIGEST_ITEM_KIND` in `lib/admin/labels.ts`. `Select` in `components/admin/kit.tsx` is the admin's own listbox (options with `detail` / `tag`); `Disclosure row` in `components/admin/ui.tsx` is one record of a long list that opens.
Digest approval — 19 Nov. `digestPrepFor` (`lib/digest.ts`: Friday from `DIGEST_PREP_FROM_HOUR`, and Saturday's window) · `hasDigestApproval` / `unapprovedEditionsOfDay` and `DigestEdition.approved` (`lib/server/repo/digest.ts`: the drizzle/0069 columns, read only once applied; removed items never read for sending) · the `digest.*` / `digest_item.*` cases in `lib/server/repo/admin-write.ts` · `Review` in the digests page.
Digest for one number — 19 Nov. `nextDigestDate` (`lib/digest.ts`) · `digestFamilyByPhone` / `auditDigestOne` (`lib/server/repo/digest.ts`; the audience and the one-number lookup share `familyRows`) · `prepareDigestFor` / `sendDigestTo` (`lib/server/repo/jobs.ts`) · `app/api/admin/digest-one/route.ts` · `OneNumber` in the digests page.

`web/lib/digest-followup.ts` + `web/lib/server/repo/digest-followup.ts` — 11 Nov. The digest answered: `readPicks` / `picksOutOfRange` (a reply of numbers), `editionOfTap` / `editionVariable` / `ID_WITH_EDITION` (in `lib/sms-rich.ts`: the edition a digest button's id carries), `readFeedback` (the three buttons) / `readFeedbackPhrase` (only words that can be nothing but feedback), `remindOn` / `feedbackOn` (which day), `startTime` (the first clock time a `when_text` states), `zonedTime` (a wall-clock time in a market's zone as UTC, summer time included), `remindAt` / `askAt` (the exact moments), the texts (`detailsSms`, `reminderSetSms`, `reminderSms`, `feedbackAskSms`); the repo keeps what each family's numbers meant (`lastDigestSent`), a pick set or taken off (`togglePick`; its answer `pickReplySms`, `sayMoment`), what is due (`dueReminders`, `dueFeedback` by each row's moment, DIGEST OFF respected), `lastOutboundTemplates` (what a reply answers, under the sweeps' own texts), claim-before-send (`claimFollowup`) and `recordFeedback`. Read by `digestReplyStep` in `inbound.ts` and the `digest_reminders` / `digest_feedback` jobs.

`web/lib/named-person.ts` — M11.4. Is this record's *name* a person? Pure, two
                       thresholds, and measured against all 588 real records.
`web/lib/seed-chat/scripts.ts` — the capture conversations.
`web/lib/onboarding.ts` — M5.4/5.9. What the SMS asks next (age → area →
                       first name → participation) and the narrow readers for
                       each answer: `parseAges` (every child), `parseFirstName`,
                       `parseNeighborhood`. Pure, no runtime imports.
`web/lib/deep-dive.ts` — Deep Dive: triggers, copy, distance estimate,
                       `checkProse` (every model sentence), the report layout and
                       its SMS parts. Pure. Server half: `lib/server/deep-dive.ts`;
                       rows: `lib/server/repo/deep-dives.ts`.
`web/lib/introductions.ts` — Introductions (parent ↔ parent): triggers, the
                       offer's words, statuses and the moves an admin may make
                       (`INTRO_MOVES`). Pure. Server: `lib/server/introductions.ts`;
                       rows: `lib/server/repo/introductions.ts`.
`web/lib/markets.ts` `marketConfig` · `DEFAULT_MARKET_ID` · `isQuietHoursIn` — everything
                       a market is (clock, state, search area, local crisis lines,
                       quiet hours, its Messaging Service variable; `ONE_SENDER`).
                       Pure; never write a market fact anywhere else.
`web/lib/models.ts` `MODELS` · `MODEL_PRICES` — which model each role uses, and
                       its price. Never write a model id anywhere else.
`web/lib/answer-voice.ts` `acceptVoice` — refuses a warm rewrite of an answer
                       unless every fact survives it (and every parent's quote
                       stays quoted). Server half: `lib/server/answer-voice.ts`.
`web/lib/intent.ts` `ownRequestNotAnAnswer` — is a message inside an Ask's
                       window the parent's own request rather than their answer
                       (another topic, or a child's health)? Pure.
`web/lib/matching.ts` `subjectWords` — what a question names once the asking,
                       the child, the time and its place are gone; `readTopic`
                       carries it as `unknown` for questions with no topic.
`web/lib/more-options.ts` `publicNamesIn` — the web places an answer text
                       already sent, by name (never a parent's words).
`web/lib/public-info.ts` `inAnotherState` — a web finding plainly in another US
                       state than the one asked about.
`web/lib/place-in-question.ts` `searchPlacePhrase` — what a web search is told the
                       question is about: district, its city, state (30 Oct).
`web/lib/public-info.ts` `sameDeepPlace` — two deep findings are one place: `sameName`,
                       unless the names say different kinds (School vs Academy),
                       or the same site. `sameName` stays the record/page guard.
`web/lib/deep-dive.ts` `sameProgram` — two findings for one place under session
                       names ("… Summer Camp" / "… Camps").
`web/lib/admin/labels.ts` `allowanceLabel` — how many asks a parent agreed to,
                       in the admin's words ("Not chosen" is never five).
`web/lib/trust-labels.ts` — M5.6. The approved wording, verbatim, plus the
                       freshness ladder and the guard that public information
                       never wears a parent label. Pure.
`web/lib/server/repo/retrieval.ts` — M5.5. What could answer a question, with
                       invariant 1's four conditions in the WHERE clause.
`web/lib/server/trace.ts` — **traces to PostHog** from the server (27 Oct; `traceSensitive` withholds a sensitive or caregiver turn's words, 12 Nov): `withTrace` (one per
                       inbound text or job), `span` (a step), `tracedFetch(purpose)` (every
                       Anthropic call as `$ai_generation`: model, tokens, cost, latency),
                       `traceEvent`, and the house log lines forwarded as `pando_log`.
                       `safeProps` is invariant 7's second net. Reuse it for any new step
                       or model client: `new Anthropic({ …, fetch: tracedFetch("…") })`.
`web/lib/server/inbound.ts` — what Pando does with an inbound message, whatever
                       carried it. Extracted from `/api/sms/inbound` when the
                       Slack relay gave it a second door; the transports keep
                       only the signature check and "which number is this".
                       Since 27 Oct a list of steps in a fixed order (keywordStep …
                       routeStep); a new kind of text is a new step in that list,
                       and a step that answered returns HANDLED.
`web/lib/inbound-burst.ts` — 4 Nov. Texts sent in a row are one message: `gatherBurst`
                       (5 s of quiet, 20 s at most), `combineBurst` (lines joined, a
                       picture or voice note takes the texts as its words),
                       `oneAtATime` (a number's turns in order), `splitBurst` (a bare
                       reply leading a burst is its own turn; thanks set aside),
                       `endTurns` (DELETE/STOP). In the process's
                       memory — one web process. Wired in `handleInboundMessage`.
                       The conversation before the last exchange is
                       `earlierExchangesFor` (`repo/deep-dives.ts`, 12 over 7 days).
`web/lib/server/ping-read.ts` — 6 Nov. `readPingReplyByModel`: a sentence in reply to a freshness ping read as still_good / no_longer / not_sure / other (`PingReading`, `pingReadingOf` in `lib/vouch.ts`); the exact words of `readPingReply` are read first.
`web/lib/answer-fit.ts` + `web/lib/server/answer-fit.ts` — 4 Nov. Whether each parent
                       record serves the question (`judgeFit`: fits / unknown /
                       mismatch, and the want), what an answer keeps (`applyFit`) and
                       the line that says nobody has mentioned it (`unmetLine`).
`web/lib/admin/action-names.ts` `ADMIN_ACTION_NAMES` · `isAdminActionName` — every admin
                       action's name; the route, `AdminAction` and admin-write's
                       switch are compiled against it. A new action starts here.
`web/lib/admin/types.ts` `AdminResourceRows` — what each admin resource answers; the
                       readers, the route's empty/sample answers and `useAdminRows`
                       all take their type from it. A new resource starts here.
`web/lib/slack-text.ts` — what Slack's event `text` actually contains, undone:
                       tel links, labels, entities, and the address prefix. Pure,
                       imports nothing, and tested — the regex used to live in the
                       route with a **copy** of itself in the suite.
`web/lib/server/slack.ts` · `web/lib/slack-signature.ts` — the **temporary**
                       test transport standing in for Twilio, and its signature.
                       One channel, threads as addresses, verification excluded.
`web/lib/server/repo/relay.ts` — who a relay message is for and which thread it
                       belongs in. Resolves by phone when there is no person id,
                       because that is how SMS addresses everything.
`web/lib/matching.ts` — M6. The two-layer scorer, and the **only** copy of the age
                       ladder. Pure, and deliberately free of *runtime* imports so
                       `npm run test:matching` can load it in plain node.
`web/lib/server/repo/matching.ts` — the one query that feeds it. Weights from the
                       table every call; the pool bounded by the asker's edges.
`web/app/(admin)/admin/matching/page.tsx` — 6.7. The harness: who Pando would
                       ask, why, and at what weights — the coefficients are
                       editable here since 2 Sep (`matching.weight`, audited).
                       Still cannot send: config, never outreach. Each row is
                       the arithmetic behind its own score.
`web/lib/admin/url-state.ts` — the filter a page is on, in the address bar. What
                       makes a worklist row able to point at a *tab*.
`web/components/admin/QuickFind.tsx` — `/` from anywhere: find a parent and open
                       their page. Ranks with `lib/admin/person-search.ts`.
`web/components/admin/PersonPicker.tsx` — finding one parent among hundreds. A
                       real combobox, because a search box on top of a `<select>`
                       is two controls doing one job.
`web/lib/admin/person-search.ts` — what counts as a match and what ranks above
                       what. Pure, because a search rule fails silently
                       (`npm run test:person-search`).
`web/components/admin/ui.tsx` — the admin's *look*: `ResultNote`/`ErrorNote` (the
                       one way a page reports what an action did — nine
                       hand-written copies before, and none of them announced),
                       `Badge` (with `hint`, the reachable replacement for a
                       `title`), `Toolbar`, `Explainer` (closed since 3 Sep — hover peeks, a click pins), and `controlClass` vs
                       `inputClass` — one look, with and without a width.
`web/components/admin/kit.tsx` — the admin's *mechanics*, on platform primitives
                       rather than a component library: `Hint` · `Select` ·
                       `Calendar` (a month in a popover, days marked) ·
                       `Checkbox` · `Radio` · `NumberField` ·
                       `SegmentedFilter` (`track`: one raised option on a track) ·
                       `Menu` · `Dialog`. `Select bare` / `Calendar bare` drop
                       their border to sit in a joined control (the digests
                       week navigator). In `ui.tsx`: `StatStrip` (figures as
                       one strip of `Stat` cells) and `actionsClass` (a row of
                       buttons that are one width once they wrap); `TableWrap`
                       stacks its rows as labelled blocks below 46rem of its
                       own width; `rowLinkClass` makes a row open as a whole.
                       `AccountMenu` (kit) — the signed-in user's button and
                       popover: name, Change password, Sign out. No native control on
                       the admin (12 Nov) — a new one is built here. See [decisions.md](../decisions.md) for
                       what that swap cost and what it bought.
`web/components/admin/Record.tsx` — the admin's second layout, for the queues a
                       table cannot hold: `RecordCard` · `FactGrid`/`Fact` ·
                       `SpecList`/`Spec` · `Quote` · `RecordGroup` ·
                       `RecordDrawer`. Which one a page uses is a property of
                       its data, never a preference — see [decisions.md](../decisions.md).
`web/components/ui/OptionPicker.tsx` — the searchable dropdown the circles
                       questions use. Which control a question gets is a
                       property of its options: a directory here, a short closed
                       set in `ChipGroup`.
`web/components/ui/TextAction.tsx` — the quiet 44px action beside the loud one,
                       and `InlineAction` for a link inside a sentence. One box
                       for `<button>` and `<a>` alike, which is the whole point.
`web/components/ui/Panel.tsx` — the block on a flow screen. `tone` is what it
                       means, `raised` is the one card the screen is about.
`web/lib/contribution-quality.ts` — is a contribution complete? Qualifies / needs follow-up / too thin, with the exact gap. Pure, no imports; read by the admin (`lib/admin/quality.ts`), the chat and `test:quality`.
`web/lib/admin/contribution-edit.ts` — what an admin may change on a contribution and how a patch is cleaned (route and write share it).
`web/lib/server/repo/founding-count.ts` — how many complete contributions each parent has, handed to the Founding SQL as arrays (one TypeScript rule, no migration).
`web/lib/rewards.ts` — the Founding rules and the chat's progress copy (`foundingProgressLine`).
`web/components/ui/Screen.tsx` — the app shell (phone + desktop).
`web/components/site/Shell.tsx` — the public-site shell.

Adding a question should touch one data file and nothing else.
