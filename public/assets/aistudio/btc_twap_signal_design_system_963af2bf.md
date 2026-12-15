---
name: "BTC TWAP Signal"
description: "Precision dark-mode cryptocurrency signal terminal with solid charcoal surfaces, electric green UP, strong red DOWN, and soft cyan live telemetry."
---

## Overview

BTC TWAP Signal is a high-precision institutional cryptocurrency monitoring tool built for 5-minute BTCUSDT Time-Weighted Average Price (TWAP) tracking. The interface is designed for active traders who need immediate, unambiguous legibility under pressure: a pure black canvas, solid charcoal cards with hairline borders, and strict semantic color coding where electric green means UP, strong red means DOWN, and soft cyan marks live benchmark data.

### Do's and Don'ts
- **Do** use solid surface fills only (`#0A0A0B` ground, `#141416` cards, `#1B1B1E` elevated interactive states).
- **Do** pair every semantic signal color with an explicit text label (`UP`, `DOWN`, `WAITING`, `TRIGGERED`) and `tabular-nums` alignment on all numeric figures.
- **Don't** use gradients, glassmorphism (`backdrop-blur`), translucent overlays, or neon glow shadows anywhere in the interface.
- **Don't** add decorative charts, clutter, or unrequested secondary navigation.

## Colors

The palette is strictly dark-first and solid. Deep pure black (`#0A0A0B`) eliminates visual noise behind dark charcoal cards (`#141416`) separated by subtle `#26262B` borders. Semantic accents are reserved exclusively for market direction and live telemetry: electric green (`#00FF88`) for UP signals and positive delta, strong red (`#FF3B3B`) for DOWN signals and negative delta, and soft cyan (`#00D4FF`) for live TWAP benchmarks.

```yaml
colors:
  surface: "#0A0A0B"
  on-surface: "#F5F5F7"
  on-surface-variant: "#A1A1AA"
  surface-container-low: "#101012"
  surface-container: "#141416"
  surface-container-high: "#1B1B1E"
  outline: "#6E717A"
  outline-variant: "#26262B"
  primary: "#00FF88"
  on-primary: "#05140C"
  primary-container: "#0A2417"
  on-primary-container: "#00FF88"
  secondary: "#00D4FF"
  on-secondary: "#051318"
  secondary-container: "#08222B"
  on-secondary-container: "#00D4FF"
  error: "#FF3B3B"
  on-error: "#0A0A0B"
  error-container: "#291012"
  on-error-container: "#FF6B6B"
  neutral-container: "#1C1C20"
  on-neutral-container: "#A1A1AA"
```

## Typography

A three-font technical hierarchy balances scannable headings with ultra-legible tabular telemetry. **Hanken Grotesk** drives section titles and directional badges, **Inter** handles UI labels and status copy, and **JetBrains Mono** renders all prices, countdown timers, and timestamps with fixed-width numeric clarity.

```yaml
typography:
  display-lg:
    fontFamily: "JetBrains Mono"
    fontSize: 56px
    fontWeight: 700
    lineHeight: 64px
    letterSpacing: -1.5px
  display-lg-mobile:
    fontFamily: "JetBrains Mono"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.75px
  display-md:
    fontFamily: "Hanken Grotesk"
    fontSize: 44px
    fontWeight: 700
    lineHeight: 50px
    letterSpacing: -1px
  display-md-mobile:
    fontFamily: "Hanken Grotesk"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "JetBrains Mono"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 40px
    letterSpacing: -0.5px
  headline-md:
    fontFamily: "Hanken Grotesk"
    fontSize: 22px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: -0.25px
  title-lg:
    fontFamily: "Hanken Grotesk"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  title-md:
    fontFamily: "Hanken Grotesk"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.25px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Hanken Grotesk"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.5px
  label-md:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.5px
  label-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.75px
```

## Layout & Spacing

Desktop uses a centered 1120px max-width container with 24px horizontal padding and a 12-column CSS Grid where live telemetry and signal cards sit side-by-side in equal 2-column rows. Mobile uses a single-column stacked layout with 16px horizontal padding and 44px+ touch targets on all interactive controls. All spacing adheres to a strict 4px/8px grid.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 24px
```

## Elevation & Depth

Depth is achieved exclusively through **Low-contrast outlines** and solid surface stepping (`#0A0A0B` canvas → `#141416` cards → `#1B1B1E` nested sub-panels) with crisp `1px` `#26262B` borders. Drop shadows, ambient glows, and backdrop blurs are strictly omitted to preserve a sharp, zero-distraction trading terminal aesthetic.

## Shapes

Cards and primary action buttons use controlled, sharp-modern corner radii (`12px` for primary cards, `8px` for buttons and nested stat boxes, `6px` for directional badges, `9999px` for status indicator dots).

```yaml
rounded:
  sm: 6px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  full: 9999px
```

## Motion & Micro-interaction

Motion is minimal, crisp, and strictly functional. Button hovers and state transitions resolve in `120ms`. Numeric updates and signal triggers use a brief opacity/color transition (`180ms`) without layout shifts or continuous pulsing loops.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  signal-trigger:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

Copy is terse, factual, and institutional. Headings and status labels use uppercase tracking (`CURRENT WINDOW`, `TARGET TWAP`, `SIGNAL 1`, `FINAL RESULT`) while secondary helper text uses sentence case. All prices format to two decimal places with thousands separators (`$98,420.50`), deltas carry explicit `+` or `-` signs, and timestamps use IST (`03:25 PM – 03:30 PM IST`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
