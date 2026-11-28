import type { Metadata } from "next";
import Link from "next/link";
import { LegalLayout, Section, ContactLink } from "@/components/legal/LegalLayout";

export const metadata: Metadata = {
  title: "Privacy Policy – Lexio",
  description: "How Lexio collects, uses and protects your personal data.",
};

export default function PrivacyPage() {
  return (
    <LegalLayout title="Privacy Policy">
      <Section title="1. Who we are">
        <p>
          Lexio (&quot;Lexio&quot;, &quot;we&quot;, &quot;us&quot;) provides a prompt management, versioning and
          evaluation platform at lexio.studio and api.lexio.studio, together with related SDKs. This policy explains
          what personal data we handle when you use the service and what we do with it. Questions can be sent
          to <ContactLink />.
        </p>
      </Section>

      <Section title="2. What we collect">
        <ul>
          <li>
            <strong>Account data.</strong> If you sign in with email and password we receive your email address (your
            password is handled by Supabase Auth and is not readable by us). If you sign in with Google or GitHub we
            receive your name, email address and profile picture (avatar) from that provider.
          </li>
          <li>
            <strong>Content you provide.</strong> Prompt templates, variables and versions, comparison definitions and
            their results, evaluation criteria, and organisation and team settings.
          </li>
          <li>
            <strong>Credentials you provide.</strong> Lexio API keys you create, and, if you choose to bring your own
            key (BYOK), the API keys for the LLM providers you want to use.
          </li>
          <li>
            <strong>Usage and audit logs.</strong> Actions taken in your organisation, timestamps, API request
            activity, and token usage.
          </li>
          <li>
            <strong>Technical data.</strong> Standard request information handled by our hosting provider (such as IP
            address) and rate-limiting counters.
          </li>
        </ul>
      </Section>

      <Section title="3. Cookies">
        <p>
          We use only the cookies needed to keep you signed in (Supabase authentication session cookies), and browser
          storage for interface preferences such as theme. We do not use advertising or tracking cookies, and we do not
          run third-party analytics or advertising scripts on the site.
        </p>
      </Section>

      <Section title="4. How we use your data">
        <ul>
          <li>To create and identify your account and authenticate you. Name, email and avatar received from Google or GitHub are used only for this purpose.</li>
          <li>To provide the service: store and serve your prompts, run the comparisons you request, and show you results.</li>
          <li>To send transactional email (for example sign-in confirmation, password reset and account notifications).</li>
          <li>To enforce rate limits and quotas, keep audit trails, and secure and debug the service.</li>
        </ul>
        <p>We do not sell your personal data and we do not use it for advertising.</p>
      </Section>

      <Section title="5. Sharing and service providers">
        <p>We share data only with the infrastructure providers needed to run Lexio, and with LLM providers at your direction:</p>
        <ul>
          <li><strong>Supabase</strong> – database, authentication and encrypted secret storage (Vault).</li>
          <li><strong>Vercel</strong> – hosting, background job queues and the AI Gateway.</li>
          <li><strong>Upstash</strong> – Redis for rate limits, quotas and cache.</li>
          <li><strong>Resend</strong> – delivery of transactional email.</li>
          <li><strong>Google and GitHub</strong> – only if you choose them to sign in.</li>
          <li>
            <strong>LLM providers you select.</strong> When you run a comparison, the prompt text and variables
            you submit are sent to the provider you chose, using your own API key. Their handling of that data is
            governed by their own terms and privacy policy.
          </li>
          <li>
            <strong>LLM-as-judge scoring.</strong> When you request evaluation criteria, model outputs (and the related
            prompt context needed to score them) may be sent through the Vercel AI Gateway to a judge model for scoring.
          </li>
        </ul>
        <p>We may also disclose data if required by law.</p>
      </Section>

      <Section title="6. Security">
        <ul>
          <li>Prompt templates are stored AES-256 encrypted in Supabase Vault.</li>
          <li>LLM provider keys you supply (BYOK) are stored encrypted in Vault and used only to run the requests you ask for.</li>
          <li>Lexio API keys are stored only as SHA-256 hashes; the full key is shown once when created.</li>
          <li>Access to organisation data is restricted by role and by database row-level security. Traffic is served over HTTPS.</li>
        </ul>
        <p>No system is perfectly secure, and we cannot guarantee absolute security.</p>
      </Section>

      <Section title="7. Retention">
        <p>
          We keep your data while your account is active. The raw text of model outputs from comparison runs is
          deleted automatically once it is older than your organisation&apos;s retention period (90 days by default).
          Scores, usage and cost metadata, and audit logs are kept as part of operating the service. You can ask us to delete your account and associated data at any time (see section 8).
          Backups and logs held by our providers may persist for a limited period after deletion.
        </p>
      </Section>

      <Section title="8. Your rights">
        <p>
          You can ask us to access, correct, export or delete the personal data we hold about you, or to object to or
          restrict certain processing, by emailing <ContactLink />. Depending on where you live, you may also have the
          right to complain to your local data-protection authority. You can revoke Lexio&apos;s access to your Google or
          GitHub account at any time from that provider&apos;s account settings.
        </p>
      </Section>

      <Section title="9. Children">
        <p>Lexio is not intended for anyone under 16, and we do not knowingly collect data from children under 16. If you believe a child has given us personal data, contact us and we will delete it.</p>
      </Section>

      <Section title="10. Changes to this policy">
        <p>We may update this policy from time to time. The effective date above shows when it last changed; material changes will be reflected on this page.</p>
      </Section>

      <Section title="11. Contact">
        <p>Email <ContactLink />. See also our <Link href="/terms" style={{ color: "var(--primary)" }}>Terms of Service</Link>.</p>
      </Section>
    </LegalLayout>
  );
}
