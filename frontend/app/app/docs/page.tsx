"use client";

import { useState, useCallback } from "react";
import { Check, Copy, Terminal, Zap, GitBranch, Shield, ChevronRight } from "lucide-react";

// ── Types ─────────────────────────────────────────────────────────────────────

type Lang = "ts" | "py";

interface Section {
  id: string;
  label: string;
  subsections?: { id: string; label: string }[];
}

// ── Nav structure ─────────────────────────────────────────────────────────────

const sections: Section[] = [
  {
    id: "getting-started",
    label: "Getting Started",
    subsections: [
      { id: "installation", label: "Installation" },
      { id: "authentication", label: "Authentication" },
    ],
  },
  {
    id: "core-client",
    label: "Core Client",
    subsections: [
      { id: "get-prompt", label: "getPrompt" },
      { id: "list-prompts", label: "listPrompts" },
      { id: "run-tests", label: "runTests" },
      { id: "comparisons", label: "Comparisons" },
      { id: "quota", label: "Quota & Entitlement" },
    ],
  },
  {
    id: "regression-ci",
    label: "Regression CI",
    subsections: [
      { id: "check-regression", label: "checkRegression" },
      { id: "check-pr-commit", label: "checkPRCommit" },
      { id: "pipeline-tollgate", label: "checkPipelineTollgate" },
    ],
  },
  {
    id: "error-handling",
    label: "Error Handling",
  },
];

// ── Primitive components ──────────────────────────────────────────────────────

function CodeBlock({ code, lang = "ts" }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(() => {
    navigator.clipboard.writeText(code.trim());
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }, [code]);

  return (
    <div className="relative group rounded-xl overflow-hidden border border-border/30 my-4">
      <div className="flex items-center justify-between px-4 py-2 border-b border-border/20" style={{ background: "#0c0e17" }}>
        <span className="text-[10px] font-mono font-bold tracking-wider uppercase text-muted-foreground/50">{lang}</span>
        <button
          onClick={copy}
          className="flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
        >
          {copied
            ? <><Check className="w-3 h-3 text-green-400" /><span className="text-green-400">Copied</span></>
            : <><Copy className="w-3 h-3" /><span>Copy</span></>
          }
        </button>
      </div>
      <pre
        className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono text-foreground/90"
        style={{ background: "#0c0e17" }}
      >
        <code>{code.trim()}</code>
      </pre>
    </div>
  );
}

function Badge({ children, color = "primary" }: { children: React.ReactNode; color?: "primary" | "green" | "amber" | "muted" }) {
  const styles = {
    primary: "bg-primary/10 text-primary border-primary/20",
    green:   "bg-green-500/10 text-green-400 border-green-500/20",
    amber:   "bg-amber-500/10 text-amber-400 border-amber-500/20",
    muted:   "bg-layer-high/60 text-muted-foreground border-border/30",
  }[color];
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border font-mono ${styles}`}>
      {children}
    </span>
  );
}

function MethodSignature({ name, params, returns }: { name: string; params?: string; returns?: string }) {
  return (
    <div className="rounded-lg px-4 py-3 border border-border/30 my-4 font-mono text-[13px]" style={{ background: "#0c0e17" }}>
      <span className="text-primary">{name}</span>
      <span className="text-muted-foreground">({params ?? ""})</span>
      {returns && <span className="text-muted-foreground/60"> → {returns}</span>}
    </div>
  );
}

function ParamTable({ rows }: { rows: Array<{ name: string; type: string; required?: boolean; description: string }> }) {
  return (
    <div className="rounded-xl border border-border/30 overflow-hidden my-4">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-border/20" style={{ background: "#191b24" }}>
            <th className="text-left px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/60">Parameter</th>
            <th className="text-left px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/60">Type</th>
            <th className="text-left px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/60">Required</th>
            <th className="text-left px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/60">Description</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.name} className={`border-b border-border/10 ${i % 2 === 0 ? "" : ""}`} style={{ background: i % 2 === 0 ? "#1d1f29" : "#191b24" }}>
              <td className="px-4 py-2.5 font-mono text-primary/90 text-[12px]">{r.name}</td>
              <td className="px-4 py-2.5 font-mono text-[12px] text-secondary/80">{r.type}</td>
              <td className="px-4 py-2.5">
                {r.required
                  ? <Badge color="amber">required</Badge>
                  : <Badge color="muted">optional</Badge>}
              </td>
              <td className="px-4 py-2.5 text-muted-foreground/80">{r.description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SectionHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="text-[20px] font-bold text-foreground mt-12 mb-2 flex items-center gap-2 scroll-mt-6">
      {children}
    </h2>
  );
}

function SubHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h3 id={id} className="text-[15px] font-bold text-foreground/90 mt-8 mb-1 font-mono scroll-mt-6">
      {children}
    </h3>
  );
}

function Prose({ children }: { children: React.ReactNode }) {
  return <p className="text-[14px] text-muted-foreground leading-relaxed mb-3">{children}</p>;
}

// ── Language-aware code pair ──────────────────────────────────────────────────

function DualCode({ ts, py, lang }: { ts: string; py: string; lang: Lang }) {
  return lang === "ts"
    ? <CodeBlock code={ts} lang="typescript" />
    : <CodeBlock code={py} lang="python" />;
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function DocsPage() {
  const [lang, setLang] = useState<Lang>("ts");

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="flex min-h-full">
      {/* Section nav */}
      <aside className="w-52 flex-shrink-0 sticky top-0 h-screen overflow-y-auto py-8 px-4 border-r border-border/20 hidden lg:block">
        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground/50 mb-4 px-2">On this page</p>
        <nav className="space-y-1">
          {sections.map(s => (
            <div key={s.id}>
              <button
                onClick={() => scrollTo(s.id)}
                className="w-full text-left px-2 py-1.5 text-[12px] font-semibold text-foreground/80 hover:text-primary transition-colors rounded-md hover:bg-primary/5"
              >
                {s.label}
              </button>
              {s.subsections?.map(sub => (
                <button
                  key={sub.id}
                  onClick={() => scrollTo(sub.id)}
                  className="w-full text-left pl-5 pr-2 py-1 text-[11px] font-mono text-muted-foreground hover:text-primary transition-colors rounded-md hover:bg-primary/5"
                >
                  {sub.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
      </aside>

      {/* Main content */}
      <div className="flex-1 min-w-0 p-8 max-w-4xl animate-fade-in">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground mb-4">
            <Terminal className="w-3.5 h-3.5" />
            <span>SDK Reference</span>
            <ChevronRight className="w-3 h-3 opacity-40" />
            <span className="text-foreground/70">{lang === "ts" ? "TypeScript / Node.js" : "Python"}</span>
          </div>
          <h1 className="text-[28px] font-bold tracking-tight text-foreground mb-2">SDK Documentation</h1>
          <p className="text-[15px] text-muted-foreground leading-relaxed max-w-2xl">
            Use the Lexio SDK to fetch prompts, run multi-model tests, and block deployments when a
            prompt regresses — all from your own codebase or CI pipeline.
          </p>
        </div>

        {/* Language toggle — sticky */}
        <div className="sticky top-0 z-10 flex items-center gap-1 mb-8 py-3 -mx-8 px-8 border-b border-border/20 backdrop-blur-md" style={{ background: "rgba(17,19,28,0.92)" }}>
          <span className="text-[12px] text-muted-foreground/60 mr-3 font-medium">Language</span>
          {(["ts", "py"] as const).map(l => (
            <button
              key={l}
              onClick={() => setLang(l)}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-bold transition-all ${
                lang === l
                  ? "bg-primary/15 text-primary border border-primary/25"
                  : "text-muted-foreground hover:text-foreground hover:bg-layer-high/60 border border-transparent"
              }`}
            >
              {l === "ts" ? "TypeScript" : "Python"}
            </button>
          ))}
        </div>

        {/* ── GETTING STARTED ─────────────────────────────────────────────── */}
        <SectionHeading id="getting-started">
          <Zap className="w-5 h-5 text-primary" /> Getting Started
        </SectionHeading>
        <div className="h-px bg-border/20 mb-6" />

        <SubHeading id="installation">Installation</SubHeading>
        <DualCode lang={lang}
          ts={`npm install @kenlexio/sdk\n# or\npnpm add @kenlexio/sdk`}
          py={`pip install lexio-sdk`}
        />
        <Prose>Requires {lang === "ts" ? "Node.js ≥ 18. Ships as ESM with CJS fallback and full TypeScript types." : "Python ≥ 3.11. The only runtime dependency is httpx."}</Prose>

        <SubHeading id="authentication">Authentication</SubHeading>
        <Prose>
          All requests are authenticated with a Lexio API key. Create one in{" "}
          <span className="text-primary font-medium">Settings → API Keys</span>.
          The recommended approach is the environment variable — the client picks it up automatically.
        </Prose>
        <DualCode lang={lang}
          ts={`export LEXIO_API_KEY="lx_live_..."\n\n# Or pass explicitly\nconst client = new LexioClient({ apiKey: "lx_live_..." });`}
          py={`import os\nos.environ["LEXIO_API_KEY"] = "lx_live_..."\n\n# Or pass explicitly\nclient = LexioClient(api_key="lx_live_...")`}
        />

        {/* ── CORE CLIENT ─────────────────────────────────────────────────── */}
        <SectionHeading id="core-client">
          <Terminal className="w-5 h-5 text-primary" /> Core Client
        </SectionHeading>
        <div className="h-px bg-border/20 mb-6" />
        <Prose>
          <code className="font-mono text-primary text-[13px]">LexioClient</code> handles prompt retrieval,
          A/B comparisons, and usage tracking. Available as sync and async in Python.
        </Prose>
        <DualCode lang={lang}
          ts={`import { LexioClient } from '@kenlexio/sdk';\nconst client = new LexioClient();`}
          py={`from lexio import LexioClient, AsyncLexioClient\nclient = LexioClient()`}
        />

        {/* getPrompt */}
        <SubHeading id="get-prompt">getPrompt</SubHeading>
        <MethodSignature
          name={lang === "ts" ? "client.getPrompt" : "client.get_prompt"}
          params={lang === "ts" ? "slug, variables?, label?" : "slug, *, variables?, tag?, version?"}
          returns={lang === "ts" ? "Promise<PromptResponse>" : "PromptResult"}
        />
        <Prose>
          Fetches the active stable version of a prompt and interpolates variables into the template.
          Results are cached in-memory (60 s default) to minimise latency in high-throughput apps.
        </Prose>
        <ParamTable rows={[
          { name: lang === "ts" ? "slug" : "slug", type: "string", required: true, description: "The prompt's unique slug" },
          { name: lang === "ts" ? "variables" : "variables", type: "Record<string, string>", required: false, description: "Variable values to interpolate into {{placeholders}}" },
          { name: lang === "ts" ? "label" : "tag", type: "string", required: false, description: "Named label to fetch (defaults to 'stable')" },
          { name: lang === "ts" ? "—" : "version", type: "int", required: false, description: "Fetch a specific version number" },
        ]} />
        <DualCode lang={lang}
          ts={`const prompt = await client.getPrompt('customer-support', {
  customer_name: 'Alice',
  issue: 'Late delivery',
});

console.log(prompt.text);          // interpolated, ready to send to any LLM
console.log(prompt.versionNumber); // 3
console.log(prompt.label);         // "stable"

// Fetch a specific tag or version
const draft = await client.getPrompt('customer-support', {}, 'v2-candidate');
const pinned = await client.getPrompt('customer-support', {}, 'stable');`}
          py={`prompt = client.get_prompt(
    "customer-support",
    variables={"customer_name": "Alice", "issue": "Late delivery"},
)

print(prompt.text)     # interpolated and ready
print(prompt.version)  # 3
print(prompt.tag)      # "stable"

# Fetch by tag or version
draft  = client.get_prompt("customer-support", tag="v2-candidate")
pinned = client.get_prompt("customer-support", version=5)`}
        />

        {/* listPrompts */}
        <SubHeading id="list-prompts">listPrompts</SubHeading>
        <MethodSignature
          name={lang === "ts" ? "client.listPrompts" : "client.list_prompts"}
          params={lang === "ts" ? "options?" : "*, tags?, page?, page_size?"}
          returns={lang === "ts" ? "Promise<PromptSummary[]>" : "PaginatedList"}
        />
        <Prose>Lists all prompts available to the API key with optional tag filtering and pagination.</Prose>
        <DualCode lang={lang}
          ts={`// All prompts
const prompts = await client.listPrompts();

// Filter by tags + paginate
const page2 = await client.listPrompts({ tags: ['support'], limit: 20, offset: 20 });
prompts.forEach(p => console.log(p.slug, p.name));`}
          py={`# All prompts
result = client.list_prompts()
for p in result.data:
    print(p.slug, p.latest_version)

# Filter and paginate
result = client.list_prompts(tags=["support"], page=2, page_size=20)
print(result.total)  # total count across all pages`}
        />

        {/* runTests */}
        <SubHeading id="run-tests">runTests</SubHeading>
        <MethodSignature
          name={lang === "ts" ? "client.runTests" : "client.run_tests"}
          params={lang === "ts" ? "config" : "config: RunTestsConfig"}
          returns={lang === "ts" ? "Promise<TestRunResult>" : "TestRunResult"}
        />
        <Prose>
          Runs a prompt × model matrix. Matrices of ≤ 4 total invocations are executed synchronously
          and results returned in the same response. Larger matrices — or when{" "}
          <code className="font-mono text-primary text-[12px]">async: true</code> — are enqueued and
          return a <code className="font-mono text-primary text-[12px]">run_id</code> for polling.
        </Prose>
        <DualCode lang={lang}
          ts={`import { LexioClient } from '@kenlexio/sdk';
const client = new LexioClient();

// Sync (≤ 4 total calls) — results returned immediately
const result = await client.runTests({
  prompts: [{ slug: 'customer-support', variables: { customer_name: 'Alice' } }],
  modelIds: ['claude-haiku-4-5-20251001', 'gpt-4o-mini'],
  evaluator: true,                     // score each output with LLM judge
  referenceAnswer: 'Acknowledge and offer to help.',
});

for (const r of result.results) {
  console.log(\`\${r.modelId}: score=\${r.compositeScore?.toFixed(2)}\`);
}

// Async — large matrix, returns run_id immediately
const pending = await client.runTests({
  prompts: [{ slug: 'customer-support' }],
  modelIds: ['claude-sonnet-4-6', 'gpt-4o', 'gemini-pro'],
  async: true,
});

// Poll until complete
const done = await client.waitForResult(pending.runId, { pollInterval: 2000, timeout: 120000 });
console.log(done.status); // "complete"`}
          py={`from lexio import LexioClient, RunTestsConfig, PromptEntry

client = LexioClient()

# Sync — results returned immediately
result = client.run_tests(RunTestsConfig(
    prompts=[PromptEntry(slug="customer-support", variables={"customer_name": "Alice"})],
    models=["claude-haiku-4-5-20251001", "gpt-4o-mini"],
    evaluator=True,
    reference_answer="Acknowledge and offer to help.",
))

for r in result.results:
    score = r.evaluator_score.composite_score if r.evaluator_score else None
    print(f"{r.model_id}: {score:.2f}" if score else f"{r.model_id}: no score")

# Async — large matrix
pending = client.run_tests(RunTestsConfig(
    prompts=[PromptEntry(slug="customer-support")],
    models=["claude-sonnet-4-6", "gpt-4o", "gemini-pro"],
    async_mode=True,
))

done = client.wait_for_result(pending.run_id, poll_interval=2.0, timeout=120.0)
print(done.status)  # "complete"`}
        />

        {/* Comparisons */}
        <SubHeading id="comparisons">Comparisons</SubHeading>
        <Prose>Submit a one-off A/B comparison job and retrieve results later.</Prose>
        <DualCode lang={lang}
          ts={`// Submit
const cmp = await client.submitComparison({
  promptVersionId: 'pv_abc123',
  variableValues: { customer_name: 'Alice' },
  modelIds: ['claude-haiku-4-5-20251001', 'gpt-4o-mini'],
});
console.log(cmp.comparisonId); // "cmp_xyz"

// List recent comparisons
const history = await client.listComparisons({ promptSlug: 'customer-support', limit: 10 });
history.forEach(c => {
  c.results.forEach(r => console.log(\`\${r.modelId}: score=\${r.compositeScore}\`));
});`}
          py={`# Submit
cmp = client.submit_comparison(
    prompt_version_id="pv_abc123",
    variable_values={"customer_name": "Alice"},
    model_ids=["claude-haiku-4-5-20251001", "gpt-4o-mini"],
)
print(cmp.comparison_id)  # "cmp_xyz"

# List recent comparisons
history = client.list_comparisons(prompt_slug="customer-support", limit=10)
for c in history:
    print(c["id"], c["status"])`}
        />

        {/* Quota */}
        <SubHeading id="quota">Quota &amp; Entitlement</SubHeading>
        <Prose>Check your plan, token usage, BYOK status, and rate-limit headroom.</Prose>
        <DualCode lang={lang}
          ts={`const q = await client.getQuotaStatus();
console.log(q.plan);                        // "pro"
console.log(q.tokensUsedThisMonth);         // 1_450_000
console.log(q.monthlyTokenLimit);           // 10_000_000
console.log(q.requestsRemainingThisMinute); // 58`}
          py={`status = client.check_entitlement()
print(status.plan)              # "pro"
print(status.remaining_tokens)  # 8_550_000
print(status.byok_enabled)      # True`}
        />

        {/* ── REGRESSION CI ───────────────────────────────────────────────── */}
        <SectionHeading id="regression-ci">
          <GitBranch className="w-5 h-5 text-primary" /> Regression CI
        </SectionHeading>
        <div className="h-px bg-border/20 mb-6" />
        <Prose>
          <code className="font-mono text-primary text-[13px]">LexioRegressionClient</code> is a
          separate, self-contained client for CI/CD quality gates. It calls the{" "}
          <code className="font-mono text-secondary/80 text-[12px]">/prompt-regression</code> endpoint,
          which runs both the stable baseline and a candidate version of your prompt against test cases,
          scores each output with the LLM judge, and returns a normalised pass/fail verdict.
          Scores are normalised to 0–1. <code className="font-mono text-primary/80 text-[12px]">delta</code>{" "}
          is always <em>candidate − baseline</em> — negative means regression.
        </Prose>
        <DualCode lang={lang}
          ts={`import { LexioRegressionClient } from '@kenlexio/sdk';\nconst client = new LexioRegressionClient();`}
          py={`from lexio import LexioRegressionClient, AsyncLexioRegressionClient\nclient = LexioRegressionClient()`}
        />

        {/* checkRegression */}
        <SubHeading id="check-regression">checkRegression</SubHeading>
        <MethodSignature
          name={lang === "ts" ? "client.checkRegression" : "client.check_regression"}
          params={lang === "ts" ? "options: RegressionOptions" : "slug, test_cases, *, ..."}
          returns={lang === "ts" ? "Promise<RegressionResult>" : "RegressionResult"}
        />
        <Prose>
          Core primitive. Runs the stable baseline and a candidate version against every test case,
          scores both with the LLM judge, and returns a detailed pass/fail verdict with per-case breakdown.
        </Prose>
        <ParamTable rows={[
          { name: lang === "ts" ? "promptSlug" : "prompt_slug", type: "string", required: true, description: "Slug of the prompt to test" },
          { name: lang === "ts" ? "candidateLabel" : "candidate_label", type: "string", required: false, description: "Label on the candidate version (e.g. 'v2-candidate')" },
          { name: lang === "ts" ? "candidateVersion" : "candidate_version", type: "number", required: false, description: "Explicit version number. Use instead of label" },
          { name: lang === "ts" ? "testCases" : "test_cases", type: "RegressionTestCase[]", required: true, description: "1–20 test cases with inputs and optional reference answers" },
          { name: lang === "ts" ? "evalCriteria" : "eval_criteria", type: "array", required: false, description: "Custom scoring criteria. Defaults to a single 'quality' criterion" },
          { name: lang === "ts" ? "modelId" : "model_id", type: "string", required: false, description: "Inference model. Defaults to the first active model in your org" },
          { name: "threshold", type: "number", required: false, description: "Min allowed delta. Default 0 (candidate must match or beat baseline). Use -0.05 for 5% slack" },
        ]} />
        <DualCode lang={lang}
          ts={`import { LexioRegressionClient } from '@kenlexio/sdk';

const client = new LexioRegressionClient();

const result = await client.checkRegression({
  promptSlug: 'customer-support',
  candidateLabel: 'v2-candidate',
  testCases: [
    {
      inputs: { customer_name: 'Alice', issue: 'Late delivery' },
      referenceAnswer: 'Apologise and offer to track the shipment.',
    },
    {
      inputs: { customer_name: 'Bob', issue: 'Wrong item received' },
      referenceAnswer: 'Apologise and arrange a replacement.',
    },
  ],
  evalCriteria: [
    { name: 'helpfulness', description: 'Does the response directly address the issue?' },
    { name: 'tone',        description: 'Is the tone empathetic and professional?' },
  ],
  threshold: 0,    // candidate must match or beat baseline
});

console.log(result.passed);           // true / false
console.log(result.baselineScore);    // 0.84
console.log(result.candidateScore);   // 0.87
console.log(result.delta);            // +0.03

// Per-case breakdown
for (const r of result.results) {
  const arrow = r.delta >= 0 ? '↑' : '↓';
  console.log(\`\${arrow} \${(r.delta * 100).toFixed(1)}%\`);
}

if (!result.passed) process.exit(1);`}
          py={`from lexio import LexioRegressionClient, RegressionTestCase

client = LexioRegressionClient()

result = client.check_regression(
    "customer-support",
    candidate_label="v2-candidate",
    test_cases=[
        RegressionTestCase(
            inputs={"customer_name": "Alice", "issue": "Late delivery"},
            reference_answer="Apologise and offer to track the shipment.",
        ),
        RegressionTestCase(
            inputs={"customer_name": "Bob", "issue": "Wrong item received"},
            reference_answer="Apologise and arrange a replacement.",
        ),
    ],
    eval_criteria=[
        {"name": "helpfulness", "description": "Does the response address the issue?"},
        {"name": "tone",        "description": "Is the tone empathetic?"},
    ],
    threshold=0.0,
)

print(f"Passed: {result.passed}")
print(f"Baseline  v{result.baseline_version}: {result.baseline_score:.1%}")
print(f"Candidate v{result.candidate_version}: {result.candidate_score:.1%}")
print(f"Delta: {result.delta:+.1%}")

for r in result.results:
    arrow = "↑" if r.delta >= 0 else "↓"
    print(f"  {arrow} {r.delta:+.1%}")

if not result.passed:
    raise SystemExit(1)`}
        />

        {/* Threshold callout */}
        <div className="rounded-xl border border-border/30 p-4 my-4" style={{ background: "#1d1f29" }}>
          <p className="text-[12px] font-bold text-foreground/80 mb-2">Threshold guide</p>
          <div className="grid grid-cols-2 gap-2 text-[12px]">
            {[
              ["PR commit check", "-0.05 (5% slack)"],
              ["Staging deployment", "0 (no regression)"],
              ["Production deployment", "0 or +0.02"],
              ["Emergency hotfix", "-0.10 (10% tolerance)"],
            ].map(([ctx, val]) => (
              <div key={ctx} className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-border/20" style={{ background: "#282933" }}>
                <span className="text-muted-foreground">{ctx}</span>
                <code className="font-mono text-primary/80 text-[11px]">{val}</code>
              </div>
            ))}
          </div>
        </div>

        {/* checkPRCommit */}
        <SubHeading id="check-pr-commit">checkPRCommit</SubHeading>
        <MethodSignature
          name={lang === "ts" ? "client.checkPRCommit" : "client.check_pr_commit"}
          params={lang === "ts" ? "options: PRCommitOptions" : "slug, pr_number, test_cases, *..."}
          returns={lang === "ts" ? "Promise<PRCommitResult>" : "PRCommitResult"}
        />
        <Prose>
          Wrapper designed for PR webhook scripts. Automatically forms{" "}
          <code className="font-mono text-primary/80 text-[12px]">candidateLabel = pr-&lt;prNumber&gt;</code>.
          Default threshold is <code className="font-mono text-primary/80 text-[12px]">-0.05</code> (5% slack).
          Returns <code className="font-mono text-primary/80 text-[12px]">statusLine</code> — a single string
          ready to log, post to Slack, or set as a GitHub commit status description.
        </Prose>
        <DualCode lang={lang}
          ts={`// scripts/check-regression.mjs
import { LexioRegressionClient } from '@kenlexio/sdk';

const client = new LexioRegressionClient();
const result = await client.checkPRCommit({
  promptSlug: 'customer-support',
  prNumber: parseInt(process.env.PR_NUMBER, 10),  // candidateLabel = "pr-42"
  testCases: [
    { inputs: { customer_name: 'Alice', issue: 'Late delivery' } },
    { inputs: { customer_name: 'Bob',   issue: 'Wrong item' } },
  ],
});

console.log(result.statusLine);
// ✓ PASS customer-support: +2.3% vs stable (v3)
// ✗ FAIL customer-support: -6.1% vs stable (v3) — threshold: -5.0%

console.log(result.candidateLabel); // "pr-42"
process.exit(result.passed ? 0 : 1);`}
          py={`import os, sys
from lexio import LexioRegressionClient, RegressionTestCase

client = LexioRegressionClient()

result = client.check_pr_commit(
    "customer-support",
    pr_number=int(os.environ["PR_NUMBER"]),  # candidate_label = "pr-42"
    test_cases=[
        RegressionTestCase(inputs={"customer_name": "Alice", "issue": "Late delivery"}),
        RegressionTestCase(inputs={"customer_name": "Bob",   "issue": "Wrong item"}),
    ],
)

print(result.status_line)
# ✓ PASS customer-support: +2.3% vs stable (v3)
# ✗ FAIL customer-support: -6.1% vs stable (v3) — threshold: -5.0%

if not result.passed:
    sys.exit(1)`}
        />
        <Prose>Wire this in a GitHub Actions step:</Prose>
        <CodeBlock lang="yaml" code={`# .github/workflows/prompt-ci.yml
name: Prompt CI
on: [pull_request]
jobs:
  regression:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npm ci
      - name: Prompt regression check
        env:
          LEXIO_API_KEY: \${{ secrets.LEXIO_API_KEY }}
          PR_NUMBER: \${{ github.event.number }}
        run: node scripts/check-regression.mjs`} />

        {/* checkPipelineTollgate */}
        <SubHeading id="pipeline-tollgate">checkPipelineTollgate</SubHeading>
        <MethodSignature
          name={lang === "ts" ? "client.checkPipelineTollgate" : "client.check_pipeline_tollgate"}
          params={lang === "ts" ? "options: TollgateOptions" : "prompts, *, model_id?, threshold?, environment?"}
          returns={lang === "ts" ? "Promise<TollgateResult>" : "TollgateResult"}
        />
        <Prose>
          Deployment gate. Checks <em>multiple prompts in parallel</em> (TypeScript / Python async) or
          sequentially (Python sync). Never throws on individual failures — every prompt is checked and
          results are always collected. Default threshold is <code className="font-mono text-primary/80 text-[12px]">0</code> — zero regression tolerance.
          Use <code className="font-mono text-primary/80 text-[12px]">result.summary</code> as a log message.
        </Prose>
        <DualCode lang={lang}
          ts={`import { LexioRegressionClient } from '@kenlexio/sdk';

const client = new LexioRegressionClient();

const gate = await client.checkPipelineTollgate({
  environment: 'staging',
  modelId: 'claude-haiku-4-5-20251001',
  threshold: 0,    // zero tolerance (default)
  prompts: [
    {
      slug: 'customer-support',
      candidateLabel: 'staging',
      testCases: [
        { inputs: { customer_name: 'Alice', issue: 'Late delivery' } },
        { inputs: { customer_name: 'Bob',   issue: 'Wrong item' } },
      ],
    },
    {
      slug: 'order-summary',
      candidateLabel: 'staging',
      testCases: [
        { inputs: { order_id: 'ORD-001' }, referenceAnswer: 'Shipped on Jan 5.' },
      ],
      evalCriteria: [{ name: 'accuracy', description: 'Are all order details correct?' }],
    },
  ],
});

console.log(gate.passed);      // false
console.log(gate.passedCount); // 1
console.log(gate.failedCount); // 1
console.log(gate.summary);
// "1 of 2 prompts failed regression check (staging)."

// Drill into per-prompt results
gate.results.forEach(r => {
  const icon = r.passed ? '✓' : '✗';
  console.log(\`\${icon} \${r.slug}: \${(r.delta * 100).toFixed(1)}%\`);
});

if (!gate.passed) process.exit(1);`}
          py={`import sys
from lexio import LexioRegressionClient, RegressionTestCase, TollgatePromptSpec

client = LexioRegressionClient()

gate = client.check_pipeline_tollgate(
    prompts=[
        TollgatePromptSpec(
            slug="customer-support",
            candidate_label="staging",
            test_cases=[
                RegressionTestCase(inputs={"customer_name": "Alice", "issue": "Late delivery"}),
                RegressionTestCase(inputs={"customer_name": "Bob",   "issue": "Wrong item"}),
            ],
        ),
        TollgatePromptSpec(
            slug="order-summary",
            candidate_label="staging",
            test_cases=[
                RegressionTestCase(
                    inputs={"order_id": "ORD-001"},
                    reference_answer="Shipped on Jan 5.",
                ),
            ],
            eval_criteria=[{"name": "accuracy", "description": "Are all order details correct?"}],
        ),
    ],
    environment="staging",
    threshold=0.0,
)

print(gate.summary)
# "1 of 2 prompts failed regression check (staging)."

for r in gate.results:
    icon = "✓" if r.passed else "✗"
    print(f"  {icon} {r.slug}: {r.delta:+.1%}")

if not gate.passed:
    sys.exit(gate.summary)`}
        />

        {/* ── ERROR HANDLING ───────────────────────────────────────────────── */}
        <SectionHeading id="error-handling">
          <Shield className="w-5 h-5 text-primary" /> Error Handling
        </SectionHeading>
        <div className="h-px bg-border/20 mb-6" />
        <Prose>All SDK errors extend a base <code className="font-mono text-primary text-[13px]">LexioError</code>. The SDK automatically retries on 429 with exponential backoff (250 ms → 500 ms → 1 s) before raising <code className="font-mono text-primary/80 text-[12px]">LexioRateLimitError</code>.</Prose>

        <div className="rounded-xl border border-border/30 overflow-hidden my-4">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-border/20" style={{ background: "#191b24" }}>
                <th className="text-left px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/60">Error class</th>
                <th className="text-left px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/60">HTTP status</th>
                <th className="text-left px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/60">When thrown</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["LexioAuthenticationError",      "401", "Invalid or missing API key"],
                ["LexioRateLimitError",            "429", "Rate limit hit after all retries; has retryAfterMs"],
                ["LexioQuotaExceededError",        "402", "Monthly token quota exhausted"],
                ["LexioPromptNotFoundError",       "404", "Prompt slug not found or no stable version"],
                ["LexioNetworkError",              "—",   "Network failure or unexpected API response"],
                ["LexioEntitlementError",          "403", "Feature not available on your plan"],
                ["LexioVariableInterpolationError","—",   "Required template variable not provided"],
              ].map(([cls, status, when], i) => (
                <tr key={cls} style={{ background: i % 2 === 0 ? "#1d1f29" : "#191b24" }}>
                  <td className="px-4 py-2.5 font-mono text-primary/80 text-[12px]">{cls}</td>
                  <td className="px-4 py-2.5 font-mono text-[12px] text-muted-foreground/60">{status}</td>
                  <td className="px-4 py-2.5 text-muted-foreground/80 text-[13px]">{when}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <DualCode lang={lang}
          ts={`import {
  LexioClient,
  LexioAuthenticationError,
  LexioPromptNotFoundError,
  LexioRateLimitError,
  LexioQuotaExceededError,
} from '@kenlexio/sdk';

try {
  const prompt = await client.getPrompt('customer-support', { customer_name: 'Alice' });
} catch (err) {
  if (err instanceof LexioAuthenticationError) {
    console.error('Check your LEXIO_API_KEY.');
  } else if (err instanceof LexioPromptNotFoundError) {
    console.error(\`Prompt not found: \${err.slug}\`);
  } else if (err instanceof LexioRateLimitError) {
    console.error(\`Rate limited. Retry after \${err.retryAfterMs}ms.\`);
  } else if (err instanceof LexioQuotaExceededError) {
    console.error('Monthly token quota exceeded.');
  } else {
    throw err;
  }
}`}
          py={`from lexio import (
    LexioClient,
    LexioAuthenticationError,
    LexioPromptNotFoundError,
    LexioRateLimitError,
    LexioQuotaExceededError,
    LexioVariableInterpolationError,
)

try:
    prompt = client.get_prompt("customer-support", variables={"customer_name": "Alice"})
except LexioAuthenticationError:
    print("Check your LEXIO_API_KEY.")
except LexioPromptNotFoundError as e:
    print(f"Prompt not found: {e}")
except LexioRateLimitError as e:
    print(f"Rate limited. Retry after {e.retry_after_ms}ms.")
except LexioQuotaExceededError:
    print("Monthly token quota exceeded.")
except LexioVariableInterpolationError as e:
    print(f"Missing variables: {e}")`}
        />

        <div className="h-16" />
      </div>
    </div>
  );
}
