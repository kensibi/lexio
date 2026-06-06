# Lexio Frontend Design Analysis

## 1. Overview and Core Philosophy
Lexio’s frontend is explicitly designed to mirror **Supabase's design language**. The core philosophy is to create a UI that feels immediately familiar to developers. It prioritizes information density, clear typography, and a utilitarian layout over excessive whitespace or marketing fluff.

## 2. Visual Design System

### 2.1. Color Palette
The color scheme creates a high-contrast environment typical of developer tools:
* **Sidebar:** Near-black (`#1c1c1c`) - anchors the navigation and provides strong contrast against the main content.
* **Main Content Area:** Light grey (`#f8f9fa`) - reduces eye strain compared to pure white while making content cards pop.
* **Content Cards:** Pure white (`#ffffff`) with a subtle 1px border (`#e5e7eb`) and 4px border-radius.
* **Accent Color:** Emerald Green (`#3ecf8e`) - Supabase's signature color. Used for primary action buttons, active navigation states, and success indicators.
* **Destructive:** Red (`#cc4b4b`) - used sparingly for deletions and critical errors.

### 2.2. Typography
Typography is strictly utilitarian:
* **UI Text:** `Inter` - Highly legible, modern sans-serif used for all standard UI elements.
* **Code & Technical Data:** `JetBrains Mono` - Used for model IDs, prompt slugs, API keys, variables, and JSON outputs to ensure character clarity and alignment.
* **Sizing:** Compact (13px body, 12px secondary, 11px table content) to maximize data density.

> **⚠️ Implementation Note — px vs rem in shadcn/ui:**
> The font sizes above are specified in `px`. shadcn/ui uses `rem` by default. Mixing the two within a single Tailwind project will cause browser zoom and accessibility scaling to behave inconsistently. The resolution is to configure the Tailwind theme in `tailwind.config.ts` to override `fontSize` with explicit `px` mappings:
> ```ts
> // tailwind.config.ts
> fontSize: {
>   'xs':  ['11px', { lineHeight: '16px' }],
>   'sm':  ['12px', { lineHeight: '18px' }],
>   'base': ['13px', { lineHeight: '20px' }],
> }
> ```
> All shadcn component CSS variables that reference `text-sm`, `text-xs`, etc. will then resolve to these explicit px values, keeping the design spec consistent throughout.

## 3. Application Layout Architecture

### 3.1. Sidebar Navigation
A fixed, 240px wide dark sidebar serves as the global anchor.
* **Active States:** Highlighted with a green left border and a slightly lighter background (a classic Supabase pattern).
* **Information Architecture:** Grouped logically into Context (Org switcher), Main Navigation (Dashboard, Prompts, Compare, Usage), and Settings (API Keys, Team, Billing).

### 3.2. Content Area & Page Headers
The main content sits to the right of the sidebar on desktop.
* **Headers:** Consistent across all pages: Large semi-bold title, smaller grey subtitle, and a primary action button aligned to the right.
* **Containers:** Content is enclosed in cards with consistent 24px padding.
* **Tables:** Compact row height, alternating shading, and monospace fonts for identifiers.

## 4. Component Library & Implementation
The application will leverage **Next.js 15 App Router** and **shadcn/ui**.
* **Why shadcn/ui?** It provides unstyled, accessible components that can be heavily customized via CSS variables in `globals.css` to exactly match the Lexio/Supabase color palette without fighting a rigid design system.

### 4.1. CodeMirror 6 — Prompt Editor (Flagged Engineering Task)
The prompt editor on `/app/prompts/new` and `/app/prompts/[slug]` uses **CodeMirror 6** with a custom extension for highlighting `{{variable_name}}` syntax.

> **⚠️ Non-Trivial Engineering Task:** This is **not a drop-in feature**. Building a correct CodeMirror 6 syntax highlighting extension for `{{...}}` variables requires:
> 1. **Authoring a Lezer grammar** — CodeMirror 6 uses the [Lezer](https://lezer.codemirror.net/) incremental parser system. The `{{variable}}` tokens must be defined as a custom language grammar (`.grammar` file compiled via `lezer-generator`).
> 2. **Decorations API** — Lezer nodes are styled using CodeMirror's `Decoration.mark()` API. The variable highlighting layer must be composed carefully to not conflict with any base Markdown/plaintext highlighting.
> 3. **Variable extraction** — A second CodeMirror `ViewPlugin` must walk the syntax tree on each document update to extract all `{{variable}}` tokens and sync them to React state for the variable sidebar panel.
>
> **Recommended approach:**
> - Use `@lezer/common` + `lezer-generator` to define the grammar
> - Use `@codemirror/language` to wrap it into a `LanguageSupport` object
> - Use `@codemirror/view`'s `Decoration` and `ViewPlugin` for the highlighting layer
> - Estimated effort: **3–5 days** for a frontend engineer unfamiliar with Lezer, **1–2 days** for someone with prior CodeMirror 6 experience
>
> This should be treated as a dedicated sprint task and not bundled with the general UI build.

## 5. Rate Limiting UX
A standout feature of the frontend design is its proactive rate limit UX.
* **Approaching Limit (80%):** Yellow dismissible banners alert the user before a hard block occurs.
* **Limit Hit (100%):** Buttons are disabled with lock icons, tooltips explain the restriction, and a modal provides a clear upgrade path. This ensures developers are never confused by sudden 429 errors.

## 6. Authentication Minimalism
Auth is stripped down to the bare essentials for developers:
* **GitHub OAuth:** The primary method.
* **Email/Password:** The fallback.
* **Omissions:** No Google, Microsoft, or Magic Links. The UI is a centered, pure-function card on a dark background with no marketing distractions.

## 7. Signup Race Condition — Frontend Responsibility
When a new user signs up (GitHub OAuth or email), Supabase Auth issues a valid JWT immediately. However, the `on-user-signup` Edge Function (which creates the `organisation` and `users` records in PostgreSQL) fires asynchronously. This means the user's JWT can be valid before their org record exists.

**Frontend Handling Strategy:**
* After any successful login or signup redirect, the frontend middleware (`middleware.ts`) calls `validate-request` to confirm org membership before rendering `/app/dashboard`.
* If `validate-request` returns a `404` or null org, the middleware renders a `/app/provisioning` loading page instead of crashing.
* The `/app/provisioning` page polls `validate-request` every 1.5 seconds with exponential back-off (max 15s total).
* Once the org is confirmed, it performs a `router.replace('/app/dashboard')`.
* If provisioning exceeds 15 seconds, an error screen with a "Contact Support" link is shown.
