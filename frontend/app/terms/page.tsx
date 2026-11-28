import type { Metadata } from "next";
import Link from "next/link";
import { LegalLayout, Section, ContactLink } from "@/components/legal/LegalLayout";

export const metadata: Metadata = {
  title: "Terms of Service – Lexio",
  description: "The terms that govern your use of the Lexio prompt management platform.",
};

export default function TermsPage() {
  return (
    <LegalLayout title="Terms of Service">
      <Section title="1. Acceptance">
        <p>
          These terms govern your use of Lexio (lexio.studio, api.lexio.studio and our SDKs). By creating an account or
          using the service you agree to them and to our{" "}
          <Link href="/privacy" style={{ color: "var(--primary)" }}>Privacy Policy</Link>. If you use Lexio on behalf of
          an organisation, you confirm you have authority to bind it. You must be at least 16 years old.
        </p>
      </Section>

      <Section title="2. The service">
        <p>Lexio lets you store, version and deliver prompts, compare outputs across LLM providers, and evaluate results. Features may change over time.</p>
      </Section>

      <Section title="3. Accounts and API keys">
        <ul>
          <li>Provide accurate information and keep your sign-in credentials secure.</li>
          <li>You are responsible for activity under your account and for the Lexio API keys you create. Keep them secret and revoke any that are exposed.</li>
          <li>Tell us promptly if you suspect unauthorised access.</li>
        </ul>
      </Section>

      <Section title="4. Your content">
        <p>
          You retain all rights to the prompts, variables, outputs and other content you submit (&quot;Customer
          Content&quot;). You grant us a limited licence to store, process and transmit it solely to operate and provide
          the service to you, including sending it to the LLM providers and judge model you direct us to use. You
          confirm you have the rights needed to submit it.
        </p>
      </Section>

      <Section title="5. Bring your own key and third-party providers">
        <ul>
          <li>You may supply your own LLM provider API keys. You are responsible for those keys, for having the right to use them, and for all charges the provider makes for requests run with them.</li>
          <li>Your use of any third-party model or provider is subject to that provider&apos;s own terms and policies, which you must follow.</li>
          <li>Model outputs can be inaccurate or inappropriate. You are responsible for how you use them.</li>
        </ul>
      </Section>

      <Section title="6. Acceptable use">
        <p>You agree not to:</p>
        <ul>
          <li>break the law or infringe others&apos; rights, or submit content you have no right to submit;</li>
          <li>use the service to generate or distribute malware, abuse, or other harmful content;</li>
          <li>probe, disrupt or attempt to bypass the security, rate limits or quotas of the service;</li>
          <li>access another customer&apos;s data, or resell or share access in ways we have not agreed to;</li>
          <li>reverse engineer the service except as permitted by law.</li>
        </ul>
        <p>We may suspend access that we reasonably believe breaches these rules.</p>
      </Section>

      <Section title="7. Availability and changes to the service">
        <p>We work to keep Lexio available but do not promise uninterrupted or error-free operation. We may modify or discontinue features, and apply usage limits and quotas.</p>
      </Section>

      <Section title="8. Termination">
        <p>
          You may stop using Lexio and request deletion of your account at any time by contacting <ContactLink />. We
          may suspend or terminate your access if you breach these terms or if needed to protect the service or other
          users. Sections that by their nature should survive termination will do so.
        </p>
      </Section>

      <Section title="9. Disclaimer of warranties">
        <p>The service is provided &quot;as is&quot; and &quot;as available&quot;, without warranties of any kind, express or implied, including merchantability, fitness for a particular purpose and non-infringement, to the fullest extent permitted by applicable law.</p>
      </Section>

      <Section title="10. Limitation of liability">
        <p>To the fullest extent permitted by applicable law, Lexio will not be liable for any indirect, incidental, special, consequential or punitive damages, or for lost profits, data or goodwill, arising from your use of the service. Our total liability for any claim relating to the service is limited to the amount you paid us for the service in the 12 months before the claim (or, if you paid nothing, a nominal amount). Nothing in these terms excludes liability that cannot be excluded by law.</p>
      </Section>

      <Section title="11. Governing law">
        <p>These terms are governed by applicable law.</p>
      </Section>

      <Section title="12. Changes to these terms">
        <p>We may update these terms. The effective date above shows the latest version. Continued use of the service after changes take effect means you accept them.</p>
      </Section>

      <Section title="13. Contact">
        <p>Questions about these terms: <ContactLink />.</p>
      </Section>
    </LegalLayout>
  );
}
