import "server-only";

import { sql } from "drizzle-orm";
import { withDb } from "@/lib/server/db";
import { sendSms } from "@/lib/server/sms";
import { SMS_TEMPLATE_VERSION, welcomeSms } from "@/lib/sms-templates";

/**
 * The welcome, once per person, whichever way they came in (2 Dec, the client: *"Can we make any opt in
 * method message the same … so text and web"*).
 *
 * - **By text:** the first message from a number Pando had never seen (`inbound.ts`, a new person).
 * - **On the web:** the first saved profile with the SMS box ticked (`/api/seed/profile`).
 * - **START** is Twilio's to answer, with the same words (`optInConfirmationSms`).
 *
 * Once, because the two doors meet: a parent who texted first and joins on the web later already has
 * it. Read from `message_log` (the welcome's own template), so it needs no column of its own. An
 * unreadable log sends nothing — a missed welcome is better than a second one, and the next way in
 * tries again.
 *
 * Through `sendSms` like every text (invariant 6): opt-out first. It is `transactional` — the direct
 * answer to the person's own opt-in — so quiet hours do not hold it.
 */
export async function welcomeOnce(input: { personId: string; phone: string; via: "text" | "web" }): Promise<"sent" | "already" | "skipped"> {
  const prior = await withDb(async (db) =>
    (await db.execute(sql`
      select 1 from message_log
       where person_id = ${input.personId}::uuid and direction = 'out' and template = 'welcome'
       limit 1
    `)) as unknown as unknown[],
  );
  if (!prior.persisted) return "skipped";
  if (prior.data.length > 0) return "already";
  await sendSms({
    to: input.phone,
    body: welcomeSms(),
    category: "transactional",
    personId: input.personId,
    template: "welcome",
    templateVersion: SMS_TEMPLATE_VERSION,
  });
  /* Counts and enums only (invariant 7). */
  console.info("[sms:welcome] sent", { via: input.via });
  return "sent";
}
