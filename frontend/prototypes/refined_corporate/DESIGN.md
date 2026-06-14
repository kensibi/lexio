---
name: Refined Corporate
colors:
  surface: '#f8f9f9'
  surface-dim: '#d9dada'
  surface-bright: '#f8f9f9'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f3f4f4'
  surface-container: '#edeeee'
  surface-container-high: '#e7e8e8'
  surface-container-highest: '#e1e3e3'
  on-surface: '#191c1c'
  on-surface-variant: '#424752'
  inverse-surface: '#2e3131'
  inverse-on-surface: '#f0f1f1'
  outline: '#727784'
  outline-variant: '#c2c6d4'
  surface-tint: '#005db8'
  primary: '#0057ae'
  on-primary: '#ffffff'
  primary-container: '#2370d1'
  on-primary-container: '#f6f6ff'
  inverse-primary: '#aac7ff'
  secondary: '#5e5e5e'
  on-secondary: '#ffffff'
  secondary-container: '#e2e2e2'
  on-secondary-container: '#646464'
  tertiary: '#535a63'
  on-tertiary: '#ffffff'
  tertiary-container: '#6b727b'
  on-tertiary-container: '#f4f7ff'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#d6e3ff'
  primary-fixed-dim: '#aac7ff'
  on-primary-fixed: '#001b3e'
  on-primary-fixed-variant: '#00458d'
  secondary-fixed: '#e2e2e2'
  secondary-fixed-dim: '#c6c6c6'
  on-secondary-fixed: '#1b1b1b'
  on-secondary-fixed-variant: '#474747'
  tertiary-fixed: '#dce3ee'
  tertiary-fixed-dim: '#c0c7d1'
  on-tertiary-fixed: '#151c24'
  on-tertiary-fixed-variant: '#404750'
  background: '#f8f9f9'
  on-background: '#191c1c'
  surface-variant: '#e1e3e3'
typography:
  display-lg:
    fontFamily: Hanken Grotesk
    fontSize: 32px
    fontWeight: '700'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Hanken Grotesk
    fontSize: 20px
    fontWeight: '700'
    lineHeight: 28px
  body-lg:
    fontFamily: Hanken Grotesk
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Hanken Grotesk
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  label-bold:
    fontFamily: Hanken Grotesk
    fontSize: 14px
    fontWeight: '700'
    lineHeight: 18px
  label-sm:
    fontFamily: Hanken Grotesk
    fontSize: 12px
    fontWeight: '600'
    lineHeight: 16px
  display-lg-mobile:
    fontFamily: Hanken Grotesk
    fontSize: 24px
    fontWeight: '700'
    lineHeight: 32px
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 40px
  xxl: 64px
  gutter: 20px
  max-width: 1280px
---

## Brand & Style

This design system is anchored in a **Corporate Modern** aesthetic, emphasizing clarity, structural integrity, and professional reliability. It is designed for high-trust environments like SaaS, finance, and enterprise platforms where information density must be balanced with extreme readability.

The brand personality is authoritative yet approachable. It utilizes a "content-first" philosophy, where the UI recedes to highlight user data and institutional workflows. Key characteristics include:
- **Precision:** Perfect alignment and consistent spacing scales.
- **Clarity:** A high-contrast light theme that maximizes legibility.
- **Efficiency:** Streamlined multi-step flows that reduce cognitive load through generous whitespace and logical grouping.

## Colors

The palette is functional and restrained. The **Primary Blue** is used strictly for calls to action and active states, ensuring high visibility. The **Secondary Black** provides strong typographic contrast for headlines, while the **Tertiary Gray** is reserved for labels and secondary information.

The background system utilizes a "layered white" approach:
- **Base:** Pure white (`#FFFFFF`) for primary content containers.
- **Surface:** Subtle light gray (`#F2F3F3`) for page backgrounds to provide depth without heavy shadows.
- **Border:** Low-intensity gray (`#D5DBDB`) for structural definition.

## Typography

The system uses **Hanken Grotesk** to achieve a sharp, contemporary feel that maintains a professional edge. The type scale relies on a strict hierarchy:
- **Headlines:** Use heavy weights (700) and tighter letter spacing for a commanding presence.
- **Body Text:** Optimized for long-form reading with generous line heights.
- **Labels:** Small caps or bold weights are used for form field labels to ensure they remain legible even at smaller scales.

A key differentiator is the "Secondary Label" style (e.g., *optional* fields), which uses a lighter weight and the tertiary color to provide visual hints without distracting from the main form requirements.

## Layout & Spacing

The layout philosophy follows a **Fixed Grid** within a centered container for complex tasks, transitioning to a fluid layout for dashboard views. 

**Structural Logic:**
- **Modal/Task Containers:** Use a split-pane layout for multi-step processes. The left pane (approx. 40% width) provides context and progress, while the right pane (60%) contains the interactive form.
- **Padding:** A generous `40px` (xl) internal padding is applied to major containers to create the "premium" airy feel observed in the reference.
- **Form Density:** Inputs are stacked vertically with `24px` spacing. For horizontal groups (like City/Zip), use a 50/50 split with a `20px` gutter.

## Elevation & Depth

This design system prioritizes **Tonal Layers** over aggressive shadows. Depth is communicated through color shifts and crisp borders.

- **Level 0 (Background):** Light gray surface (`#F2F3F3`).
- **Level 1 (Card/Modal):** Pure white surface with a very subtle, large-radius ambient shadow (`0px 4px 20px rgba(0,0,0,0.05)`) and a `1px` solid border (`#D5DBDB`).
- **Interaction:** Active form fields receive a `2px` primary blue border and a soft glow to indicate focus, rather than a physical "lift."

## Shapes

The shape language is **Soft (0.25rem)**, leaning towards a sharp, professional look rather than a playful one. 
- **Buttons and Inputs:** Use a standard `4px` corner radius.
- **Checkmarks/Icons:** Encased in circular containers (`rounded-full`) to provide a visual counterpoint to the rectangular grid of the forms.
- **Modals:** Use a slightly larger radius of `8px` (rounded-lg) for the primary container to soften the overall interface.

## Components

### Buttons
- **Primary:** Solid `#2370D1` background, white text, bold weight. Height: `40px`.
- **Secondary:** White background, `#2370D1` border and text.
- **Navigation:** Used for footer actions (e.g., "Save and continue"), right-aligned to suggest forward momentum.

### Input Fields
- **Default State:** White background, `#879596` border, `40px` height.
- **Labels:** Positioned above the input, never inside as placeholders.
- **Selects:** Feature a custom chevron icon and distinct focus states that highlight the entire border in primary blue.

### Lists & Steps
- **Progress Indicators:** Use circular icons with success green (`#1D8102`) checkmarks to indicate completed phases.
- **Vertical Alignment:** Text in lists should be perfectly aligned with the cap-height of the accompanying icon.

### Cards
- Used for grouping related form sections. Cards should have no shadow but a clear `1px` border to separate them from the background.