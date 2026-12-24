# Saathi web UI refresh: build plan

Status: design ready for `frontend-dev`. Owner of this plan: `frontend-architect`. Date: 2026-12-24.

Founder decisions this plan follows (final): "Bold & playful" look with confetti on a match; dark mode in dark purple with neon accents, following the phone by default with a System / Light / Dark switch in Settings that is remembered on the device; the bottom tab "Matches" becomes "Chats" with a red unread badge.

Scope is the web app only (`saathi/web`) plus three end-to-end specs in `saathi/e2e`. **No API change is needed.** No new dependencies. The CSP in `web/vite.config.ts` does not change.

## 1. What exists today (evidence)

- Tokens: `web/src/index.css:3-28` has one light `@theme` (orange `brand-*`, pink `accent`, `canvas`, `ink`). Shared classes `.btn`, `.btn-secondary`, `.field`, `.card`, `.hint`, `.error`, `.photo-fallback` are in `@layer components` (`index.css:39-66`). Focus ring is global (`index.css:34-36`).
- Pages also use raw palette classes: about 200 uses across 17 files (`bg-white` 16, `text-stone-600/700` 27, `border-stone-*` 22, `text-brand-800/900` 26, `bg-brand-*` 20, `amber-*` 7). Chat (22) and SwipeCard (11) have the most. That is why dark mode needs semantic tokens, not `dark:` classes on every element.
- Tailwind 4.3.5 (from `node_modules/tailwindcss/package.json`). There is no `dark:` usage today.
- Shell: `web/src/App.tsx:36-58` tab bar (`Tab`), `App.tsx:79` the Matches tab (`current={onChat}` keeps it marked inside a chat), `App.tsx:23-34` the bell, which already shows `useRealtime().notifications.unreadCount` with the accessible name `Notifications, N unread`.
- Unread data, already live:
  - `GET /notifications` returns `{ items, unreadCount }` (`api/src/requests/notifications.service.ts:23-45`). The only notification types are `MATCH` and `MESSAGE` (`web/src/realtime.tsx:8`), so **every unread notification is chat activity**. Messages are merged: one `MESSAGE` notification per unread stretch per chat (`api/src/requests/requests.service.ts:122-127`), so the count means "chats with something new", not "messages".
  - `RealtimeProvider` loads it on login, on every socket `notification` event and on reconnect (`web/src/realtime.tsx:53-58, 80-95`).
  - Opening a chat marks that chat's notifications read on the server (`requests.service.ts:105`), and `Chat.tsx:118` then calls `reloadNotifications()`.
- Match celebration: `Search.tsx:209-220` uses `Dialog variant="celebrate"` (`components.tsx:105-155`), which already has `motion-safe:animate-fade-in` and `motion-safe:animate-pop`.
- CSP: `script-src 'self'` (no inline scripts); `style-src 'self' 'unsafe-inline'` (React `style` attributes are allowed). The policy ships only in built pages.
- Settings page: `web/src/pages/Settings.tsx:102-117` (sections with `h2` headings). Local storage keys use the `saathi.` prefix (`api.ts:2`).
- No screenshots of the current screens were taken for this plan (it is based on reading the source only). QA takes before and after screenshots (section 9).

## 2. Decision

Semantic colour tokens in `@theme`, with dark values that override the same CSS variables. A custom `dark` variant follows the phone setting through a CSS media query, and a `data-theme` attribute on `<html>` overrides it. Shared classes pick up the new look. Pages get a one-time, mechanical swap from raw palette classes to tokens. The Chats badge reuses `notifications.unreadCount`. Confetti is a small CSS and DOM effect inside the celebrate dialog.

Rejected:
- Adding `dark:` classes to every element: about 200 edits that must be repeated for every new screen, and easy to miss.
- Redefining Tailwind's `stone-*`, `white` and `brand-*` variables in dark mode: `text-white` and `bg-brand-800` mean different things in different places (white text on a photo versus a card background), so contrast would break in random places.
- A new `unreadChats` API field or a `/requests` poll: the notifications count already means unread chat activity and refreshes live.
- An inline theme script before paint: the CSP blocks it. A separate `public/theme-init.js` file was also rejected: it adds a render-blocking request and needs its GitHub Pages base-path rewrite checked, and it would only help people who chose the opposite of their phone setting (see 3.3).

## 3. Design tokens and theming

### 3.1 Tokens (`@theme`, light values)

| Token (Tailwind name) | Light | Dark | Use |
|---|---|---|---|
| `canvas` | `#FFF8F0` | `#140A26` | page background |
| `surface` | `#FFFFFF` | `#1F1238` | header, tab bar, cards, dialogs, fields, other person's chat bubble |
| `surface-muted` | `#F5EEFF` | `#2A1A4A` | chips, quiet panels, disabled buttons |
| `line` | `#E9DDF5` | `#3B2763` | decorative borders and dividers |
| `line-strong` | `#8A78A6` | `#8C78B8` | field and secondary-button borders (non-text 3:1) |
| `ink` | `#1E1033` | `#F6F0FF` | body text |
| `muted` | `#5B4B70` | `#C4B5E0` | secondary text (replaces stone 600 to 800) |
| `primary` | `#7C3AED` | `#FF4FD8` (neon pink) | `.btn`, active states |
| `primary-hover` | `#6D28D9` | `#FF7AE2` | hover |
| `on-primary` | `#FFFFFF` | `#1A0B2E` | text on `primary` |
| `primary-soft` | `#EDE4FF` | `#3A1F5E` | selected tab pill, "Verified" chip, soft highlights |
| `link` | `#6D28D9` | `#FF8AE6` | text links and icon buttons (replaces `text-brand-800/900`) |
| `focus` | `#6D28D9` | `#5EEAD4` (neon cyan) | global focus ring |
| `badge` | `#E11D48` | `#E11D48` | red unread badges, always white text |
| `danger` | `#B91C1C` | `#FF8A9B` | `.error` text |
| `warn-soft` / `warn-line` | `#FFF4D6` / `#D97706` | `#3A2A12` / `#F59E0B` | draft, warning and safety notes (border is decorative) |
| `pop-from` / `pop-to` | `#6D28D9` / `#BE185D` | same | playful gradient: logo, own chat bubble, Like and Send buttons, celebrate background, photo fallback, LIKE stamp; always white text |
| `confetti-1..4` | `#FF5A1F`, `#FACC15`, `#22D3EE`, `#EC4899` | same | confetti pieces only (decorative) |

The `shadow-card` and `shadow-fab` tokens get a dark override (`rgb(0 0 0 / 0.6)`) so cards still lift off the dark canvas.

Measured contrast (WCAG 2 formula): light `ink` on `canvas` 16.9, `muted` on `canvas` 7.4, `link` on `primary-soft` 5.8, white on `primary` 5.7, white on `badge` 4.7, `danger` on `canvas` 6.1, `line-strong` on `surface` 3.95. Dark `ink` on `canvas` 17.1, `muted` on `surface-muted` 8.2, `link` on `primary-soft` 6.5, `on-primary` on `primary` 6.5, `danger` on `surface` 7.8, `focus` on `canvas` 12.9, `line-strong` on `surface` 4.6, `badge` against `surface` 3.7. White on `pop-from` / `pop-to` is 7.1 / 6.0. Every text pair passes AA (4.5:1). White text on dark `primary` would be 2.85, which is why dark mode uses `on-primary`.

After the swap, the old `brand-*` and `accent` tokens are deleted. A grep check (see section 8) proves nothing still uses them.

### 3.2 How the dark variant is driven (`index.css`)

```css
@custom-variant dark {
  &:where([data-theme=dark], [data-theme=dark] *) { @slot; }
  @media (prefers-color-scheme: dark) {
    &:where(:root:not([data-theme=light]), :root:not([data-theme=light]) *) { @slot; }
  }
}
@layer base {
  :root {
    color-scheme: light;
    @variant dark { color-scheme: dark; --color-canvas: #140A26; /* ...every dark value from 3.1 */ }
  }
}
```

- No attribute means System: the media query decides. `data-theme="light"` or `"dark"` forces the theme. The dark values are written once.
- `color-scheme` makes native controls (date pickers, scrollbars, checkboxes) match the theme.
- The same `dark:` variant works on any element in the rare case a page needs it. None should need it after the swap.
- Build check (step A1): `npm run build`, then grep the built CSS for `prefers-color-scheme:dark` and `[data-theme=dark]`. If Tailwind does not expand `@variant` inside `:root`, write the dark block twice (once under the media query with `:root:not([data-theme=light])`, once under `:root[data-theme=dark]`). That is the only fallback.

### 3.3 Theme preference storage, and avoiding a flash

New file `web/src/theme.ts` (about 20 lines, no React context, because Settings is the only consumer):

- `type ThemeChoice = 'system' | 'light' | 'dark'`, key `saathi.theme` in `localStorage`.
- `readThemeChoice()`: returns the stored value, or `'system'` when it is missing or not one of the three.
- `applyTheme(choice)`: `'system'` removes `document.documentElement.dataset.theme`; otherwise sets it.
- `saveThemeChoice(choice)`: writes or removes the key, then calls `applyTheme`.

`main.tsx` calls `applyTheme(readThemeChoice())` on its first line, before `createRoot().render`.

Flash analysis: Vite extracts CSS into a render-blocking `<link>` in `<head>`, so System users (the default) always get the right theme on first paint, with no JavaScript. Only someone who chose the opposite of their phone setting can see the empty canvas in the other colour for the moment between the HTML parsing and the module script running, before any content renders. We accept that. No CSP change.

`index.html`: add `<meta name="color-scheme" content="light dark">` and replace the single `theme-color` with two: `#7C3AED` with `media="(prefers-color-scheme: light)"` and `#140A26` with `media="(prefers-color-scheme: dark)"`. `vite.config.ts` manifest: `theme_color: '#7C3AED'`, `background_color: '#FFF8F0'` (the PWA splash screen supports one value only). Known limit: if someone forces a theme opposite to their phone, the Android status bar keeps the phone's colour.

### 3.4 Settings switch (`Settings.tsx`)

A new first section, "Appearance" (`h2`), containing `<fieldset>` with `<legend>Theme</legend>` and three native radio buttons: System, Light, Dark. Each one is a pill `label` at least 44px tall, styled with `has-[:checked]:bg-primary has-[:checked]:text-on-primary` and a focus ring through `has-[:focus-visible]:outline-focus`. Hint text: "System follows your phone's setting. Saved on this device." State is `useState(readThemeChoice)`, and `onChange` calls `saveThemeChoice`. Native radios give arrow-key navigation and screen-reader roles without extra work.

## 4. Shared classes and shell (most of the visible change)

`index.css @layer components` (one edit changes every page):
- `.btn`: `bg-primary text-on-primary hover:bg-primary-hover`, `font-bold`, `motion-safe:transition motion-safe:active:scale-95`; disabled becomes `bg-surface-muted text-muted`.
- `.btn-secondary`: `bg-surface border-2 border-line-strong text-ink hover:bg-surface-muted`.
- `.field`: `bg-surface border-line-strong text-ink placeholder:text-muted`.
- `.card`: `bg-surface border-line rounded-3xl shadow-card` (rounder and bolder).
- `.hint` becomes `text-muted`, `.error` becomes `text-danger`, and `.photo-fallback` uses `from-pop-from to-pop-to`.
- Base: `body` keeps `bg-canvas text-ink`; the focus ring uses `outline-focus`.
- New keyframes `--animate-confetti` (see section 6).

Tab bar (`App.tsx`): icons go from `size-6` to `size-7`. On a phone the active tab's icon sits in a `bg-primary-soft` pill and its label uses `text-link`. The header, tab bar and footer use `bg-surface border-line`. The logo uses `from-pop-from to-pop-to`.

## 5. Chats tab and badge

- `App.tsx:79`: label `Chats` (route `/requests` and `current={onChat}` stay). Icon: the existing speech bubble (rename the `matches` key in `TAB_ICONS` to `chats`).
- `Tab` gets an optional `badge?: number`. The Chats tab passes `useRealtime().notifications?.unreadCount ?? 0`, the same source as the bell.
- When the count is above 0: `aria-label="Chats, N unread"` on the link (the same pattern as the bell), and a red dot with the number on the icon's top-right corner (`bg-badge text-white text-xs font-bold`, `aria-hidden`, at least 20px wide). When it is 0, there is no badge and the name is plain `Chats`. The bell and the per-chat "N new" pill in `Requests.tsx:42` move to `bg-badge` too, so all unread markers match.
- Refresh: already live through `RealtimeProvider` (login, socket `notification`, reconnect, opening a chat). The Notifications page "mark all read" reloads it too.
- **One gap to fix (small, no API change):** while a chat is open, a new message from the other person creates a fresh `MESSAGE` notification on the server. The socket then reloads the count, so the Chats tab (highlighted, because you are in that chat) would show "1" until you leave and come back. The bell has the same problem today. Fix in `Chat.tsx`: `useSocketEvent('notification', ({ requestId }) => requestId === id && loaded.current && loadLatest().catch(() => {}))`. `loadLatest` refetches the newest page (deduplicated by `mergeMessages`), which marks the chat read on the server, then calls `reloadNotifications()`. The request counter in `realtime.tsx:54-57` makes sure the later, already-read count wins. Cost: one extra `GET /requests/:id/messages` per incoming message while the chat is open. Limit: a chat left open in a background tab counts as read, the same as opening a chat does today.
- Naming consistency (assumption, cheap to reverse): the page heading in `Requests.tsx:69` and the two "Back to Matches" links (`Chat.tsx:280, 354`) become "Chats" and "Back to Chats", so the tab and the page it opens share one name. "No matches yet." and other informative text stay. If the founder wants the page to stay "Matches", undo these three strings and their tests.
- Product note for the founder (not in scope): the bell and the Chats badge will show the same number, because today every notification is chat activity. Both stay, because removing the bell count would change existing behaviour.

## 6. Confetti on a match

- New `Confetti` component inside `components.tsx`, rendered by `Dialog` only when `variant === 'celebrate'`. It is a container (`pointer-events-none absolute inset-0 overflow-hidden`, `aria-hidden="true"`, `motion-reduce:hidden`) holding 24 `<span>` pieces.
- Each piece takes its position, delay, drift and rotation from its index (no `Math.random`, so renders stay pure and tests stay stable). These values go in through a `style` attribute holding CSS variables (`--x`, `--delay`, `--drift`, `--spin`), which `style-src 'unsafe-inline'` already allows. The colour cycles through `bg-confetti-1..4`.
- Keyframes `confetti`: fall from above the top to below the bottom with drift and rotation, about 1.6s, `ease-in`, played once with `animation-fill-mode: forwards`, applied as `motion-safe:animate-confetti`. Under reduced motion the container is hidden, and the existing `motion-safe` fade and pop already stop.
- The celebrate background becomes `from-pop-from to-pop-to`. "Start chatting" becomes `bg-white text-pop-from`. Text, focus order and the live announcement (`Search.tsx:97`) do not change.

## 7. Page token swap (mechanical)

Apply in every listed file. Photo overlays (`from-black/*`, `text-white` on photos, `bg-white/20` chips on photos, `ring-white`, the SKIP stamp `bg-stone-800`) stay as they are, because they sit on images in both themes.

| Old | New |
|---|---|
| `bg-white` (surfaces) | `bg-surface` |
| `bg-stone-50/100/200` | `bg-surface-muted` |
| `border-stone-200/300` | `border-line` |
| `border-stone-400/500` | `border-line-strong` |
| `text-stone-600/700/800` | `text-muted` |
| `text-stone-900`, `text-ink` | `text-ink` |
| `text-brand-800/900`, `border-brand-700/800`, `outline-brand-800` | `text-link`, `border-primary`, `outline-focus` |
| `bg-brand-50/100`, `hover:bg-brand-50/100` | `bg-primary-soft` |
| `bg-brand-700/800` with white text, as an action | `bg-primary text-on-primary` |
| `bg-brand-800` as an unread count | `bg-badge text-white` |
| `bg-brand-700` LIKE stamp, `from-brand-* to-accent` gradients | `bg-pop-from` / `from-pop-from to-pop-to`, keeping `text-white` |
| `accent-brand-700` (checkbox) | `accent-primary` |
| `bg-amber-50`, `border-amber-300/400/600` | `bg-warn-soft`, `border-warn-line` |
| `via-canvas`, `from-canvas` | unchanged (they flip on their own) |

No layout, spacing, copy or structure changes on pages beyond this table and the named items above.

## 8. Build split: two parallel `frontend-dev` lanes with separate files, one combined PR

Both lanes use the token names in section 3.1 exactly, so they can work at the same time. They land together in one draft PR with one reviewer on the combined diff.

**Lane A: theme, tokens, Settings, confetti, all other pages**
Files: `web/index.html`, `web/vite.config.ts` (manifest colours only), `web/src/index.css`, `web/src/main.tsx`, new `web/src/theme.ts` and `web/src/theme.test.ts`, `web/src/components.tsx` (Dialog, Confetti, token swap) and a components or Search test for confetti, `web/src/pages/Settings.tsx` and `Settings.test.tsx`, plus the token swap in `CityPicker.tsx`, `ReportDialog.tsx`, `pages/Home.tsx`, `Landing.tsx`, `Login.tsx`, `Legal.tsx`, `Notifications.tsx`, `Profile.tsx`, `Verify.tsx`, `pages/admin/*.tsx`, `pages/trips/*.tsx`.
Sequence:
1. Tokens, custom variant, dark block, `color-scheme`, shared classes. Check: `npm run build` passes, and the built CSS contains both dark selectors.
2. `theme.ts`, `main.tsx`, `index.html` metas, manifest colours. Check: `theme.test.ts` red, then green.
3. Settings Appearance section. Check: Settings tests red, then green.
4. Confetti and celebrate colours. Check: confetti test, and the existing Search match-dialog tests still green.
5. Page token swap. Check: the full suite is green, then the grep gate below on Lane A files.
6. After Lane B is merged into the branch: delete `brand-*` and `accent` from `@theme`. Check: `grep -rnE "brand-|\baccent\b|stone-|bg-white\b|amber-" web/src --include='*.tsx' | grep -v '\.test\.'` returns only the allowed photo-overlay lines from section 7, then build and the full suite.

**Lane B: Chats tab, badge, chat read fix**
Files: `web/src/App.tsx`, `web/src/App.test.tsx`, `web/src/pages/requests/Requests.tsx` and `Requests.test.tsx`, `web/src/pages/requests/Chat.tsx` and `Chat.test.tsx`, `web/src/pages/Notifications.test.tsx`, `e2e/tests/04-request-chat.spec.ts`, `05-unverified-request.spec.ts`, `06-block.spec.ts`. The token swap and tab bar styling in these three source files are included.
Sequence:
1. Tab rename and badge. Check: App tests red, then green.
2. `Chat.tsx` notification refetch. Check: new Chat test red, then green.
3. Heading and back-link rename, token swap. Check: Requests and Chat tests green, then the full suite.
4. Update the e2e specs (strings only). Check: run them against the e2e stack if it is available; otherwise say so in the PR.

### Existing tests that must change (Lane B, strings only)
- `web/src/App.test.tsx:105-135`: "Matches" becomes "Chats" in 4 places (tab list, `aria-current="page"`, `aria-current="true"` inside a chat, absent before profile complete). Test titles too.
- `web/src/pages/Notifications.test.tsx:45-48`: "Matches" becomes "Chats". If that test serves unread items, match the name `/^Chats/`.
- `web/src/pages/requests/Requests.test.tsx:15-21`: heading "Matches" becomes "Chats".
- `web/src/pages/requests/Chat.test.tsx:549, 575`: heading "Matches" becomes "Chats". Any assertion on "Back to Matches" becomes "Back to Chats".
- `e2e/tests/04-request-chat.spec.ts:34, 85`, `05-unverified-request.spec.ts:40`: link "Matches" becomes `/^Chats/` (the name gains ", N unread" when there is unread activity). `06-block.spec.ts:29`: heading becomes "Chats".
- No other of the 309 tests asserts colours or class names. The confetti and theme changes add elements but no text or roles, apart from the new Settings radios.

### Tests to add
| Risk | Test |
|---|---|
| Stored choice missing or invalid | `theme.test.ts`: `readThemeChoice` returns `'system'`; `saveThemeChoice('dark')` sets the key and `data-theme="dark"`; `'system'` removes both. Reset `localStorage` and the attribute in `afterEach`. |
| Settings switch | `Settings.test.tsx`: a "Theme" group with System, Light and Dark radios, System checked by default; choosing Dark checks it, sets `<html data-theme="dark">` and persists; after a re-render Dark is still checked. |
| Badge wrong or missing | `App.test.tsx`: `unreadCount: 3` gives the link `Chats, 3 unread`; 0 gives plain `Chats`; a socket `notification` with a new count updates the name. |
| Badge stuck while chatting | `Chat.test.tsx`: with `/chat/r1` open, emit `notification` for `r1`; expect a second `GET /requests/r1/messages`, and the tab name returns to `Chats` once `/notifications` serves 0. A `notification` for another chat does not refetch. |
| Confetti harms accessibility | Match dialog test: the confetti container is `aria-hidden`, the dialog name and buttons are unchanged, and focus still lands on "Start chatting". |

## 9. Acceptance checks (QA in a browser, after both lanes)

Run against a production build (`npm run build && npm run preview`), because the CSP exists only there. Use the Playwright browser at **390x844**, in both `colorScheme: light` and `dark` (`browser_emulate_media`), with before and after screenshots.
- Pages: landing, login, home, Find (deck and match dialog), Chats list with a badge, a chat, notifications, profile, ID check, settings, legal, admin verifications.
- Theme switch: with the phone set to dark and the choice on System, the page is dark. Choose Light: it turns light at once, stays light after a reload, and an emulated phone change does not switch it back. Choose System: it follows the phone again.
- Match: confetti plays once and then the pieces are gone; with `reducedMotion: reduce` there is no confetti, fade or pop; Tab and Escape still work in the dialog.
- Chats badge: a second user sends a message, the badge appears on the Chats tab and the bell; opening that chat clears both; a message arriving while the chat is open does not leave a badge.
- Accessibility: a visible focus ring on Tab in both themes (cyan in dark); tab bar targets at least 44px (`browser_evaluate` with `getBoundingClientRect`); spot-check computed colours of body text, muted text, links and buttons against the ratios in 3.1; native date and checkbox controls are dark in dark mode.
- Console: no CSP violations and no React warnings.
- Also take one 1024px screenshot per theme for the header row layout (the badge on the desktop Chats link).

## 10. Rollback

Revert the single PR. Nothing in the API or data changes. A leftover `saathi.theme` key in browsers is harmless (the old code never reads it). What would be lost: dark mode, the Chats name and badge, confetti, and the open-chat read fix.

## 11. Deliberately not done

Custom fonts, per-page layout redesigns, new illustrations, a dark PWA splash screen, syncing the theme to the account, and removing the bell count. Each one can be a later, separate change.
