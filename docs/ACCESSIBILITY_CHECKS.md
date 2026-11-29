# Accessibility self-check record (Week 13)

Scope: `/`, `/reports`, `/reports/:reference`, `/reports/new`, `/sign-in`, `/register`, `/my-reports`, `/messages`.

## Four required manual tests

| Test | How | Result | Evidence / note |
|---|---|---|---|
| Keyboard-only main task | Unplug mouse; Tab → skip link → search → type → Enter → open result → focus comment box | Pass on current Chrome | Skip link in `views/partials/head.ejs`; focus style at `style.css:90` |
| Visible focus and order | Tab through sign-in and report form; confirm ring and DOM order | Pass | `:focus-visible` rule; each input has an explicit `<label for>` |
| 200% zoom | Browser zoom 200% on home and report list | Pass | Responsive grid collapses at 860 px; no horizontal scroll on 360 px layout |
| Greyscale status | Apply greyscale filter to report cards | Pass | Status is text (`Still missing`, `Matched`, `Returned`) plus colour |

## POUR evidence

- **Perceivable:** alt text on item photos, decorative SVGs `aria-hidden`, `role="status"` flash, `role="alert"` errors, `aria-live` chat.
- **Operable:** keyboard reachable controls, visible focus, no keyboard trap, 24×24 minimum target size, no unfair time limit.
- **Understandable:** plain-language labels and field-adjacent errors; gender-fair wording; `novalidate` lets the server give consistent text errors.
- **Robust:** `<!doctype html>`, `lang="en"`, semantic `main`/`nav`/`table` with `th scope`, EJS escaping.

## Known limits (state these at defence)

No external WCAG 2.2 AA audit, no NVDA/JAWS/VoiceOver matrix, and dense admin tables are not screen-reader tested end-to-end. Third-party integration is limited to the Google Accounts **link** and optional Brevo email; both have logged failure paths and keys in `.env`.
