---
name: Obsidian Technical
colors:
  surface: '#11131c'
  surface-dim: '#11131c'
  surface-bright: '#373943'
  surface-container-lowest: '#0c0e17'
  surface-container-low: '#191b24'
  surface-container: '#1d1f29'
  surface-container-high: '#282933'
  surface-container-highest: '#32343e'
  on-surface: '#e1e1ef'
  on-surface-variant: '#c4c5d9'
  inverse-surface: '#e1e1ef'
  inverse-on-surface: '#2e303a'
  outline: '#8e90a2'
  outline-variant: '#434656'
  surface-tint: '#b8c3ff'
  primary: '#b8c3ff'
  on-primary: '#002388'
  primary-container: '#2e5bff'
  on-primary-container: '#efefff'
  inverse-primary: '#124af0'
  secondary: '#d0bcff'
  on-secondary: '#3c0091'
  secondary-container: '#571bc1'
  on-secondary-container: '#c4abff'
  tertiary: '#ffb59b'
  on-tertiary: '#5b1a00'
  tertiary-container: '#c24100'
  on-tertiary-container: '#ffece6'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#dde1ff'
  primary-fixed-dim: '#b8c3ff'
  on-primary-fixed: '#001356'
  on-primary-fixed-variant: '#0035be'
  secondary-fixed: '#e9ddff'
  secondary-fixed-dim: '#d0bcff'
  on-secondary-fixed: '#23005c'
  on-secondary-fixed-variant: '#5516be'
  tertiary-fixed: '#ffdbcf'
  tertiary-fixed-dim: '#ffb59b'
  on-tertiary-fixed: '#380d00'
  on-tertiary-fixed-variant: '#812800'
  background: '#11131c'
  on-background: '#e1e1ef'
  surface-variant: '#32343e'
typography:
  display-lg:
    fontFamily: Inter
    fontSize: 48px
    fontWeight: '700'
    lineHeight: 56px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: '700'
    lineHeight: 40px
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
  body-lg:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '400'
    lineHeight: 28px
  body-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  label-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '600'
    lineHeight: 20px
    letterSpacing: 0.01em
  label-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
  headline-lg-mobile:
    fontFamily: Inter
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 36px
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
  gutter: 24px
  margin-mobile: 16px
  margin-desktop: 64px
---

## Brand & Style

This design system is engineered for technical precision and professional clarity. It targets developers, founders, and data-driven professionals who value high-fidelity interfaces that prioritize function and structural integrity.

The aesthetic is **Corporate Modern with a Technical Edge**. It balances the efficiency of a utility-first interface with the premium feel of a well-crafted enterprise tool. By utilizing a deep "Obsidian Indigo" base, the system establishes an authoritative environment where high-contrast accents and crisp borders define the user's path. The emotional response is one of reliability, focus, and sophisticated power.

## Colors

The palette is centered around **Obsidian Indigo**, a deep, multi-layered dark theme that avoids pure blacks to maintain depth and reduce eye strain.

- **Primary (Electric Blue):** Used for primary actions, active input states, and critical progress indicators. It provides a sharp contrast against the dark background.
- **Secondary (Vivid Violet):** Used for accents, secondary badges, or to differentiate data categories.
- **Surface & Backgrounds:** The background uses a deep navy-black, while surfaces (cards, modals, inputs) use slightly lighter "Obsidian" tones to create visual hierarchy through tonal layering.
- **Neutrals:** A scale of cool grays (Slate) manages typography and borders, ensuring that structural elements remain visible but unobtrusive.

## Typography

This design system utilizes **Inter** exclusively to achieve a systematic, utilitarian aesthetic. The typography relies on clear scale and weight differentiation rather than decorative shifts.

- **Headlines:** Use Bold (700) or SemiBold (600) weights with slightly tightened letter spacing to maintain a compact, "technical" feel in large displays.
- **Body:** Standardized at 16px for optimal readability in data-dense environments.
- **Labels:** Labels for form fields and navigation items use SemiBold weights at smaller sizes to ensure they remain legible even when secondary to the content.
- **Numerical Data:** For dashboards, ensure tabular figures are used to keep data columns aligned.

## Layout & Spacing

The layout is built on a **12-column fluid grid** for desktop, transitioning to a **4-column grid** for mobile. 

- **Grid System:** Use 24px gutters to allow technical content enough "breathing room" while maintaining a high density of information.
- **Spacing Rhythm:** All spacing (padding, margins, gap) must be multiples of the 4px base unit. 
- **Containers:** Content is housed in structured containers that use 24px or 32px internal padding to mirror the professional, airy feel of the reference image's modal structure. 
- **Alignment:** Strict vertical alignment is required for form fields and text blocks to reinforce the sense of order and precision.

## Elevation & Depth

Hierarchy is achieved through **Tonal Layering** and **Low-Contrast Outlines** rather than heavy shadows.

- **Surface Tiers:** Backgrounds are the darkest (`#0F111A`), while interactive surfaces like cards or inputs are one step lighter (`#161925`).
- **Borders:** Every container and input field is defined by a 1px solid border. Use subtle borders (`#2D3142`) for inactive states and primary-colored borders for active/focus states.
- **Depth:** High-priority elements (like modals) use a very soft, large-radius ambient shadow (0px 20px 50px rgba(0,0,0,0.5)) to separate from the background, but the primary visual cue is the border and value shift.

## Shapes

The shape language is defined as **Rounded**, striking a balance between the rigidity of a technical tool and the modern friendliness of high-end SaaS.

- **Standard Radius:** 0.5rem (8px) for buttons and input fields.
- **Large Radius:** 1rem (16px) for cards, modals, and major layout containers.
- **Consistency:** All interactive elements must share the same corner radius to create a unified visual signature.

## Components

### Buttons
- **Primary:** Solid Electric Blue background with White text. 8px radius.
- **Secondary:** Transparent background with a 1px Slate border.
- **Sizing:** Large buttons (48px height) for primary actions; medium (40px) for standard interface tasks.

### Form Fields
- **Inputs:** Darker surface background with a 1px border. On focus, the border shifts to Primary Blue with a subtle 2px glow.
- **Labels:** Positioned strictly above the input field using `label-md`.
- **Validation:** Errors use a crisp Red (#FF4D4D) border and small helper text below the field.

### Cards & Modals
- Use the `rounded-lg` (16px) radius. 
- Modals should feature a header section with a clear "X" close icon and a distinct footer for primary actions, separated by subtle horizontal dividers.

### Chips & Tags
- Small, 24px height, with a 4px radius.
- Use low-opacity primary/secondary colors for the background (e.g., Blue at 10% opacity) with high-contrast text for high readability.