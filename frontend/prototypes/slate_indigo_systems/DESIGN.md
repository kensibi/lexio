---
name: Slate & Indigo Systems
colors:
  surface: '#f8f9ff'
  surface-dim: '#cbdbf5'
  surface-bright: '#f8f9ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#eff4ff'
  surface-container: '#e5eeff'
  surface-container-high: '#dce9ff'
  surface-container-highest: '#d3e4fe'
  on-surface: '#0b1c30'
  on-surface-variant: '#464555'
  inverse-surface: '#213145'
  inverse-on-surface: '#eaf1ff'
  outline: '#777587'
  outline-variant: '#c7c4d8'
  surface-tint: '#4d44e3'
  primary: '#3525cd'
  on-primary: '#ffffff'
  primary-container: '#4f46e5'
  on-primary-container: '#dad7ff'
  inverse-primary: '#c3c0ff'
  secondary: '#565e74'
  on-secondary: '#ffffff'
  secondary-container: '#dae2fd'
  on-secondary-container: '#5c647a'
  tertiary: '#7e3000'
  on-tertiary: '#ffffff'
  tertiary-container: '#a44100'
  on-tertiary-container: '#ffd2be'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#e2dfff'
  primary-fixed-dim: '#c3c0ff'
  on-primary-fixed: '#0f0069'
  on-primary-fixed-variant: '#3323cc'
  secondary-fixed: '#dae2fd'
  secondary-fixed-dim: '#bec6e0'
  on-secondary-fixed: '#131b2e'
  on-secondary-fixed-variant: '#3f465c'
  tertiary-fixed: '#ffdbcc'
  tertiary-fixed-dim: '#ffb695'
  on-tertiary-fixed: '#351000'
  on-tertiary-fixed-variant: '#7b2f00'
  background: '#f8f9ff'
  on-background: '#0b1c30'
  surface-variant: '#d3e4fe'
typography:
  display-lg:
    fontFamily: Inter
    fontSize: 36px
    fontWeight: '700'
    lineHeight: 44px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  label-md:
    fontFamily: Geist
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.02em
  code-md:
    fontFamily: Geist
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 20px
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  unit: 4px
  container-max: 1440px
  gutter: 24px
  margin-sm: 16px
  margin-md: 32px
  panel-width: 320px
---

## Brand & Style

This design system is built for high-utility, technical environments where clarity and efficiency are paramount. The aesthetic is **Corporate Modern** with a lean towards **Technical Minimalism**. It prioritizes function over decoration, using precise alignment and a restrained palette to manage the cognitive load inherent in prompt engineering and LLM orchestration.

The interface should evoke a sense of "productive calm"—reliable, predictable, and expert. It avoids trendy flourishes in favor of a sturdy, developer-centric framework that makes complex data comparisons feel manageable.

## Colors

The palette is anchored by **Indigo** (Primary) and **Slate** (Neutral). 

- **Primary (Indigo-600):** Used for primary actions, active states, and focus indicators. It provides a technical, "app-like" energy.
- **Slate (900-50):** The foundation of the UI. Slate 900 is used for high-contrast text, while Slate 50-200 provides the tonal layering for sidebars, cards, and code blocks.
- **Success/Error/Warning:** Use standard semantic greens, reds, and ambers, but desaturated slightly to fit the Slate environment.
- **Code Highlighting:** Use a specialized sub-palette of Slate 900 for backgrounds and soft pastels for syntax to maintain readability during long-form prompt editing.

## Typography

The system utilizes **Inter** for all UI elements to ensure maximum legibility across dense data tables and nested configuration panels. Its high x-height and neutral character support a professional, "tool-first" experience.

**Geist** (Monospace) is introduced for code snippets, prompt variables, and metadata labels. This visual distinction helps users immediately separate "content" (the prompt) from "infrastructure" (the UI controls).

For mobile devices, `display-lg` should scale down to 28px/34px to maintain readability without excessive wrapping.

## Layout & Spacing

The layout follows a **Fixed-Fluid Hybrid** model. Navigation and configuration sidebars are fixed-width (320px) to provide a stable anchor for controls, while the main workspace (the "Stage") is fluid to accommodate side-by-side prompt comparisons.

- **The 8px Grid:** All spacing between elements follows a strict 8px increment (4px for tight internal component padding).
- **Comparison View:** When comparing outputs, the layout splits into equal columns with a 1px vertical divider.
- **Breakpoints:**
  - **Desktop (1280px+):** Full 3-column view (Nav, Editor, Inspector).
  - **Tablet (768px - 1279px):** Inspector collapses into a drawer; Nav remains.
  - **Mobile (<767px):** Single column stack; sidebars become full-screen overlays.

## Elevation & Depth

This design system uses **Tonal Layering** supplemented by **Low-Contrast Outlines**. Rather than heavy shadows, depth is communicated through background color shifts.

- **Level 0 (Background):** `Slate 50` - The base canvas.
- **Level 1 (Cards/Panels):** `White` with a `1px` border in `Slate 200`. No shadow.
- **Level 2 (Dropdowns/Popovers):** `White` with a soft ambient shadow (0px 4px 12px, 5% opacity Slate 900) to indicate temporary overlay.
- **Level 3 (Modals):** `White` with a more pronounced shadow and a `Slate 900` backdrop at 40% opacity.

Interactive elements use a subtle 1px internal "ring" on focus rather than a drop shadow to maintain the crisp, flat aesthetic.

## Shapes

The design uses a **Soft (0.25rem)** roundedness level to maintain a professional, architectural feel. 

- **Inputs & Buttons:** 4px (0.25rem) radius for a precise, "buttoned-up" look.
- **Cards & Large Containers:** 8px (0.5rem) radius to softly frame large blocks of text.
- **Status Pills:** Fully rounded (pill-shaped) to distinguish them from interactive buttons.

## Components

### Buttons
- **Primary:** Solid Indigo 600, White text.
- **Secondary:** White background, Slate 200 border, Slate 700 text.
- **Ghost:** No background or border, Indigo text. Used for secondary actions in dense toolbars.

### Input Fields
- Use a persistent 1px border (`Slate 300`). On focus, the border transitions to `Indigo 600` with a 2px outer glow of `Indigo 100`.
- Labels are always top-aligned in `Slate 600` using the `label-md` type scale.

### Prompt Editor
- The primary workspace. Use a slightly larger `body-lg` font size for the prompt text area to reduce eye strain.
- Syntax highlighting for variables should use the `Indigo 600` color with a light `Indigo 50` background tint.

### Data Tables & Comparisons
- Use `Slate 50` for table headers.
- Vertical lines are omitted; use subtle horizontal `Slate 100` rules for row separation.
- For "Diff" views, use `Emerald 50` for additions and `Rose 50` for deletions, ensuring text remains dark Slate for readability.

### Chips
- Used for model tags (e.g., "GPT-4", "Claude-3").
- Small, 12px text, 2px radius, light Slate background.