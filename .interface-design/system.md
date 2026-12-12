# PRTS Desktop Terminal — Interface Design System (Arknights Light)

## Direction & Feel
- **Atmosphere**: Authentic Arknights (明日方舟) Rhodes Island Light Tactical Terminal — bright architectural concrete-white surfaces (`#edf0f4` / `#ffffff`), crisp cool-steel borders, high-contrast charcoal-ink typography (`#181c22`), bold graphic black micro-tags, and iconic Rhodes Island Cyan (`#0098dc`) primary accents.
- **Signature**: Clean white + deep charcoal + Rhodes cyan graphic tension, 45° chamfered tactical corners, indexed section codes (`// 01`), blueprint drafting grid + corner reticles on the live Spine stage, and left-edge rarity stripes on operator dossier cards.

## Color Tokens (Light Architectural Concrete + Rhodes Cyan)
- `--rhodes-canvas`: `#edf0f4` (Window base canvas with subtle blueprint grid)
- `--rhodes-sidebar`: `#f6f8fa` (Sidebar chassis)
- `--rhodes-surface`: `#ffffff` (Elevated panel & card surface)
- `--rhodes-surface-hover`: `#f1f5f9` (Interactive card hover)
- `--rhodes-inset`: `#e5eaf0` (Recessed inputs, search bar, Spine stage cavity)
- `--rhodes-line`: `rgba(24, 28, 34, 0.10)` (Standard hairline border)
- `--rhodes-line-strong`: `rgba(24, 28, 34, 0.20)` (Interactive border hover)
- `--prts-ink`: `#181c22` (Primary text, >14:1 on white)
- `--prts-ink-2`: `#475262` (Secondary text, >7:1 on white)
- `--prts-ink-3`: `#647082` (Tertiary metadata, ≥4.8:1 on white)
- `--prts-carbon`: `#1f242c` (Graphic structural badge / deployed tag background)
- `--rhodes-cyan`: `#0098dc` (Primary Rhodes Island accent / active / CTA)
- `--rhodes-cyan-hover`: `#0082bd` (Primary hover)
- `--rhodes-cyan-soft`: `rgba(0, 152, 220, 0.10)` (Active fill tint)
- `--rhodes-cyan-line`: `rgba(0, 152, 220, 0.45)` (Active border)
- `--signal-live`: `#0d9488` (Live telemetry / online LED)
- `--signal-warn`: `#ea580c` (Pomodoro focus / countdown)
- `--signal-danger`: `#dc2626` (Enemy tag / stop action)

## Depth, Spacing & Radius
- **Depth Strategy**: Subtle light-mode layered elevation (`0 1px 2px rgba(15,23,42,0.05), 0 4px 12px rgba(15,23,42,0.04)`) + crisp 1px borders.
- **Spacing Base Unit**: `4px` grid (`4 / 8 / 12 / 16 / 20 / 24px`).
- **Radius Scale**: `2px` micro tags · `4px` buttons/inputs/chips · `6px` cards · `8px` panels.
