import type { Metadata } from "next";
import { DocShell } from "@/components/site/DocShell";

export const metadata: Metadata = {
  title: "Text messaging terms",
  description:
    "How Pando's opt-in text messaging works: consent, frequency, rates, STOP and HELP.",
};

/**
 * 17 Dec: what the carriers' reviewer asked for (brand, message types, frequency, rates, HELP/STOP, a
 * link to the Privacy Policy) — "Pando Text Messaging Program" is the client's draft for the Twilio
 * resubmission, verbatim, with "Privacy Policy" as the link. "What you'll receive" is gone: it named
 * replies and requests only, and the program text names every kind of message.
 */
const TERMS = [
  {
    lead: "Consent.",
    body: "You receive texts from Pando only if you opt in — either by texting Pando first, or by providing your phone number and agreeing to receive messages during signup. Consent is not a condition of any purchase.",
  },
  {
    lead: "Rates.",
    body: "Message and data rates may apply. Carriers are not liable for delayed or undelivered messages.",
  },
  {
    lead: "Opting out.",
    body: "Reply STOP at any time to stop all messages. You’ll receive one final confirmation text.",
  },
];

/** Ported verbatim from terms.html, plus the program text (17 Dec). See the note in privacy/page.tsx about `.legal`. */
export default function TermsPage() {
  return (
    <DocShell title="Text messaging terms">
      <p className="text-ink-soft!">
        Pando is an opt-in service. Here’s exactly how messaging works.
      </p>

      <h2 id="program">Pando Text Messaging Program</h2>
      <p>
        By opting in, you agree to receive SMS and/or RCS messages from Pando
        Systems, Inc. (“Pando”) according to your selected messaging preferences.
      </p>
      <p>
        Messages may include responses to your questions, local recommendations,
        follow-up questions, requests to share firsthand experiences and, if
        separately selected, our weekly What’s On guide.
      </p>
      <p>
        Conversational message frequency varies depending on your interactions and
        preferences. What’s On is sent once per week.
      </p>
      <p>
        Message and data rates may apply. Reply <strong>STOP</strong> to cancel or{" "}
        <strong>HELP</strong> for help. You may also contact{" "}
        <a href="mailto:hello@pando.is">hello@pando.is</a> for assistance.
      </p>
      <p>
        Consent to receive recurring messages is voluntary and is not a condition of
        purchase.
      </p>
      <p>
        Please review our <a href="/privacy">Privacy Policy</a> for information about
        how we collect and use your personal information.
      </p>

      <div className="mt-5 overflow-hidden rounded-2xl border border-bark bg-card">
        <ul className="m-0! list-none!">
          {TERMS.map((term) => (
            <li
              key={term.lead}
              className="mb-0! border-b border-bark-soft px-5 py-4 sm:px-7"
            >
              <strong>{term.lead}</strong> {term.body}
            </li>
          ))}
          <li className="mb-0! px-5 py-4 sm:px-7">
            <strong>Help.</strong> Reply <strong>HELP</strong> for help, or email{" "}
            <a href="mailto:hello@pando.is">hello@pando.is</a>.
          </li>
        </ul>
      </div>
    </DocShell>
  );
}
