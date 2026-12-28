# ta13.online: project contract

Personal link hub for Tarek AboElftouh. Static frontend plus Vercel functions and Upstash Redis.
Design rules live in `.gemini/rules/hallmark.md` and apply in full.

## Architecture

| Path | Purpose |
|---|---|
| `index.html` | Vite entry: head metadata, JSON-LD, semantic shell |
| `src/` | Vanilla TypeScript modules and `@layer` CSS |
| `public/` | Files served unchanged at the site root |
| `api/*.js` | Vercel functions, CommonJS |
| `api/_lib/*.js` | Shared server code; the `_` prefix keeps Vercel from routing it |
| `data/links.json` | Single source of truth for links |
| `tests/` | Vitest unit tests and Playwright end-to-end tests |
| `scripts/` | Local Steam sync and the design linter |

- Do not add `"type": "module"` to `package.json`: `api/` and `scripts/` are CommonJS.
- Look up library APIs with Context7 (`.mcp.json`) before using them.

## Hard rules

**Files**
- At most 240 lines per hand-written file. Exempt: lockfiles and binaries.
- Never delete, move or edit `7e9f3b8c1a4d2e5f8a0b3c4d5e6f7a8b.txt` (IndexNow key).
- No secrets in the repo. Add variable names to `.env.example`, values only in Vercel.
- No personal data beyond what the live page already publishes.

**Security**
- Never pass untrusted data to `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write`.
  Untrusted means anything from an API, Redis, Discord, Steam, Spotify, storage or the URL.
  Use `textContent` and `createElement`.
- Strict CSP: no inline scripts, inline handlers (`onclick=`), `style=""` attributes, `eval`,
  or third-party scripts. JSON-LD data blocks are allowed.
- Link URLs must parse with `new URL()` and use `https:` or `mailto:`. Check on server and client.
- External links that open a new tab carry `rel="noopener noreferrer"`.
- Secrets travel only in the `Authorization` header or an HttpOnly cookie, never in a query
  string or log. Compare them in constant time.
- Validate every write on the server. Rate-limit every public write.

**Accessibility**
- WCAG 2.2 AA: text at least 4.5:1, control boundaries and focus rings at least 3:1.
- Touch targets at least 44x44px on mobile viewports.
- Everything works by keyboard, with a visible `:focus-visible` ring.
- Never convey status by color alone.

**Visual and motion**
- Base `#030607`, accent `#00f5d4`. Accent means live, focused or primary; nothing else.
- `#7fffd4` is the light in the brand mark and its icons, and appears nowhere else.
- Native OS cursor. No custom cursor, particle canvas, 3D tilt, glow stacks or glass blur.
- Never `transition: all`. Animate only `transform` and `opacity`; color may change on
  hover, focus and press in 150ms or less.
- Respect `prefers-reduced-motion`. No infinite animations.
- Use CSS logical properties (`margin-inline`, `inset-inline-start`) so RTL stays possible.

**Network**
- No polling faster than 30s. Pause while the tab is hidden and back off after errors.

**SEO**
- Keep the JSON-LD `Person` and `ProfilePage` graph, its `@id` values and `sameAs` links.

## Quality commands

All must pass before merging. Playwright tests the output of the build, so run it last:

```
npm run typecheck      # tsc --noEmit
npm test               # Vitest
npm run lint:design    # design linter
npm run build          # Vite production build
npx playwright test    # Playwright and axe against the build
```

## Git

- Stage exact paths. Never `git add -A` or `git add .`, and never stage `.handoff/`.
- Commit or push only when the user asks.
- One owner per file when tracks run in parallel; ownership is in `.handoff/task_plan.md`.

## Handoff protocol

`.handoff/` is local, untracked working state:

- `task_plan.md`: phases, ownership and contracts. Change a contract here before changing code.
- `findings.md`: decisions with reasons, and known defects.
- `progress.md`: log, newest first.

Start by reading the top of `progress.md`, then your part of `task_plan.md`.
Finish by prepending an entry to `progress.md` that opens with a two-line summary:
line 1 what is now true, line 2 what is next or blocked. Then list files changed, the checks
you ran with their results, and anything you did not verify.
