# Hallmark Anti-AI-Slop Design Guidelines (Adapted from Nutlope/hallmark)

This workspace adheres strictly to Hallmark's design rules to prevent formulaic, generic "AI slop" interfaces and maintain human-grade frontend craft.

## 1. The Floor (Non-Negotiable)
- **No `transition: all`**: Never write `transition: all`. Explicitly enumerate composite properties (`transform`, `opacity`, `border-color`, `background-color`, `color`, `box-shadow`).
- **Reduced Motion**: All continuous loops, particles, and canvas animations must respect `@media (prefers-reduced-motion: reduce)`.
- **Focus Rings**: Never remove outline without replacement. All interactive components (`<a>`, `<button>`, `<input>`) must feature intentional, high-contrast `:focus-visible` styling.
- **Physical Feel & Micro-Interactions**: Interactive elements must feature tactile `:active` states (e.g. `transform: scale(0.98)` or crisp compression) to feel tangible, not floaty.
- **Mobile Touch Budget**: Touch targets must have minimum 44px hit-box or adequate touch padding on mobile viewports.
- **Horizontal Stability**: No layout overflows or horizontal scrolling (`overflow-x: hidden / clip` on root/body). Never use raw `100vw` without factoring scrollbars.
- **Contrast Integrity**: Secondary and tertiary typography must strictly pass WCAG AA contrast (minimum 4.5:1) against dark/glass backgrounds.

## 2. Typography & Hierarchy
- **Tracked Capitals**: When `text-transform: uppercase` is used, always provide deliberate tracking (`letter-spacing: 0.05em` to `0.1em`). Lowercase and body text must never have loose tracking.
- **Font Rendering**: Enable `-webkit-font-smoothing: antialiased` and `-moz-osx-font-smoothing: grayscale` on the root.
- **Authentic Copy**: Avoid generic AI marketing clichés ("Revolutionize your experience", "Seamlessly connect", etc.). Keep copy factual, personal, and concise.

## 3. Materials & Depth
- Maintain an intentional, consistent elevation model (ambient glow, surface borders, blur filters). Avoid slapping arbitrary border opacities and box-shadows.
