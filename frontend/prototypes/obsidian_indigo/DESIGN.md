---
name: Obsidian Indigo
colors:
  surface: '#051424'
  surface-dim: '#051424'
  surface-bright: '#2c3a4c'
  surface-container-lowest: '#010f1f'
  surface-container-low: '#0d1c2d'
  surface-container: '#122131'
  surface-container-high: '#1c2b3c'
  surface-container-highest: '#273647'
  on-surface: '#d4e4fa'
  on-surface-variant: '#c7c4d7'
  inverse-surface: '#d4e4fa'
  inverse-on-surface: '#233143'
  outline: '#908fa0'
  outline-variant: '#464554'
  surface-tint: '#c0c1ff'
  primary: '#c0c1ff'
  on-primary: '#1000a9'
  primary-container: '#8083ff'
  on-primary-container: '#0d0096'
  inverse-primary: '#494bd6'
  secondary: '#bec6e0'
  on-secondary: '#283044'
  secondary-container: '#3f465c'
  on-secondary-container: '#adb4ce'
  tertiary: '#b9c7e0'
  on-tertiary: '#233144'
  tertiary-container: '#8392a9'
  on-tertiary-container: '#1c2a3d'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#e1e0ff'
  primary-fixed-dim: '#c0c1ff'
  on-primary-fixed: '#07006c'
  on-primary-fixed-variant: '#2f2ebe'
  secondary-fixed: '#dae2fd'
  secondary-fixed-dim: '#bec6e0'
  on-secondary-fixed: '#131b2e'
  on-secondary-fixed-variant: '#3f465c'
  tertiary-fixed: '#d5e3fd'
  tertiary-fixed-dim: '#b9c7e0'
  on-tertiary-fixed: '#0d1c2f'
  on-tertiary-fixed-variant: '#3a485c'
  background: '#051424'
  on-background: '#d4e4fa'
  surface-variant: '#273647'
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
    fontWeight: '600'
    lineHeight: 40px
    letterSpacing: -0.01em
  headline-lg-mobile:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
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
  body-sm:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  label-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 20px
    letterSpacing: 0.01em
  label-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: 0.05em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  base: 4px
  xs: 0.25rem
  sm: 0.5rem
  md: 1rem
  lg: 1.5rem
  xl: 2.5rem
  gutter: 1.5rem
  margin-mobile: 1rem
  margin-desktop: 2rem
---

## Brand & Style
The design system transitions into a sophisticated, high-performance dark aesthetic tailored for technical environments and premium SaaS platforms. The brand personality is precise, authoritative, and focused, utilizing a "Deep Tech" style that blends minimalism with subtle glassmorphism. 

The emotional response should be one of calm control and reliability. By utilizing deep slate foundations paired with electric indigo accents, the UI recedes to let user data and complex workflows take center stage. The aesthetic is defined by "low-light" ergonomics, reducing eye strain while maintaining high legibility through intentional contrast and sharp, geometric arrangements.

## Colors
The palette is rooted in a deep "Midnight Navy" base (`#020617`), creating a void-like canvas for technical information. 

- **Primary (Indigo):** Used exclusively for high-priority actions, active states, and focus indicators.
- **Surface Scale:** Layers move from the base Slate-950 up through Slate-900 and Slate-800 to indicate hierarchy and depth.
- **Accents:** Success, warning, and error colors should be desaturated to avoid "vibration" against the dark background, favoring pastel-adjacent tones of emerald and rose.
- **Contrast:** Text colors must strictly adhere to WCAG AAA for body content, utilizing Slate-200 for primary text and Slate-400 for secondary metadata.

## Typography
This design system utilizes **Inter** across all roles to maintain a systematic, utilitarian feel. 

For the dark theme, font weights are slightly adjusted; avoid "Thin" or "Light" weights on dark backgrounds as they can appear to "bleed" or lose legibility. Use Medium (500) for labels to ensure they remain crisp. 

- **Headlines:** Use tighter letter spacing for large display text to create a compact, modern editorial look.
- **Body:** Maintain a generous line height (1.5x) to ensure long-form technical documentation remains readable.
- **Labels:** Use uppercase and slight tracking for the `label-sm` role to differentiate it from body text in navigation and table headers.

## Layout & Spacing
The layout follows a strict 8px spacing rhythm for structural elements and a 4px rhythm for internal component alignment.

- **Grid:** A 12-column fluid grid is used for desktop (min-width: 1280px), moving to an 8-column grid for tablets (768px - 1279px) and a 4-column grid for mobile.
- **Sectioning:** Vertical rhythm is established through `xl` spacing blocks to prevent visual clutter in dense technical UIs.
- **Alignment:** Components should be edge-aligned to the grid, but use internal padding (`md` or `lg`) to ensure content is never cramped against the borders of its container.

## Elevation & Depth
Depth in this dark theme is conveyed through **Tonal Layering** and **Glassmorphism**, rather than traditional shadows.

- **Surface Levels:** 
    - Level 0: Midnight Navy (`#020617`) - Main background.
    - Level 1: Slate-900 (`#0F172A`) - Sidebars, cards, and secondary containers.
    - Level 2: Slate-800 (`#1E293B`) - Modals, popovers, and hovered states.
- **Glassmorphism:** Modals and navigation overlays should use a 20px backdrop blur with a 10% opacity Indigo/Slate tint.
- **Outlines:** Use a "Ghost Border" technique. Surfaces should have a 1px solid border (`Slate-800` or `Slate-700`) to define edges where contrast between background colors is low. Avoid drop shadows unless used for floating "Level 3" elements (e.g., context menus), where a large, 0% blur spread is preferred for a "hard shadow" technical look.

## Shapes
The shape language is "Rounded" (0.5rem base) to balance the technical nature of the typography with a modern, approachable feel.

- **Buttons & Inputs:** Use the standard 0.5rem (`rounded-md`).
- **Cards & Modals:** Use 1rem (`rounded-lg`) to create a clear container distinction.
- **Status Tags/Chips:** Use full rounded (`pill`) shapes to differentiate them from interactive buttons.
- **Focus States:** Focus rings should have a 2px offset and use the primary indigo color with a 3px radius.

## Components
- **Buttons:** 
  - Primary: Indigo background, white text. No gradient. 
  - Secondary: Slate-800 background, Slate-200 text, subtle border.
  - Ghost: Transparent background, Indigo text, Slate-800 border on hover.
- **Input Fields:** Darker than the surface they sit on. Border becomes Indigo on focus with a subtle outer glow (0px 0px 8px Indigo-500/20).
- **Cards:** No shadow. 1px Slate-800 border. Use a slight Indigo top-border (2px) to signify "active" or "featured" cards.
- **Lists:** Alternating row highlights (zebra striping) are discouraged. Use a 1px bottom border (`Slate-900`) and a Slate-800 hover state for the entire row.
- **Chips/Badges:** Low-saturation backgrounds (e.g., Indigo-900 at 30% opacity) with high-saturation text to maintain readability on dark surfaces.
- **Data Tables:** Headers should be Slate-400, uppercase, using `label-sm`. Data should be Slate-200.