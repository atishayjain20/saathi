# Saathi UI redesign spec

Status: design intent for `frontend-architect` / `frontend-dev`. Author: `product-designer`. Date: 2026-12-24.
Scope: web app (`saathi/web`), all pages. Replaces the visual direction in `docs/ui-refresh-plan.md` (the token names stay; the values and the gradient look change). No code in this file.

Evidence status: current screens were **read from source, not seen in a browser** (`web/src/pages/**`, `App.tsx`, `index.css`). The founder's "looks very bad" is a hypothesis about cause; likely causes found in source are listed in section 2. Reference sites: marketing pages are mostly text and lazy-loaded images, so layout and colour details below come from the page structure plus two public design write-ups, and are marked "inferred" where the source does not show them.

## 1. Principles taken from the references

Principles only. No logos, names, wordmarks, brand colours, illustrations or trade dress are reused.

| # | Principle | Source | What it means for Saathi |
|---|---|---|---|
| 1 | The person's photo is the interface. The card is mostly photo; name and one line of facts sit on a dark scrim at the bottom. Extra detail hides behind a tap. | Tinder (card stack; Smashing Magazine analysis of Tinder, Bumble, Hinge) | Full-bleed deck card, details in a profile sheet. |
| 2 | One gesture is the whole product (swipe), and the action merges with navigation. Keep a single interaction model; do not mix buttons and swipes with different rules. | Tinder; Bumble critique (Docherty) | Swipe or the two round buttons, same result. No second model. |
| 3 | Colour is an accent that points at the next step; photography carries the rest. Neutral surfaces, one strong action colour. | Tinder, Bumble (Smashing); Bumble high-contrast pairing (Docherty) | Warm neutral canvas, one teal action colour, one warm highlight. |
| 4 | Colours must belong to one system. A second, unrelated gradient reads as a different app. | Bumble critique (Docherty) | Remove the purple-to-pink gradient family everywhere. |
| 5 | Premium = bold short titles, generous spacing, soft rounded corners, clean backgrounds, few elements per screen. | Hinge (Docherty) | Large heading weights, 20px gutters, 24px card radius, one idea per section. |
| 6 | Prompts and short personal lines start conversations better than blank forms. Profile order puts the interesting items before the basics. | Hinge (Docherty) | Profile and trip note become "what I'm like to travel with" lines; chat empty state offers a starter. |
| 7 | Chat is simple: a clear status label per chat ("Your turn", "Start chat"), a menu for Report and Unmatch, no promotional items mixed into the list. | Hinge, Bumble (Docherty) | Chat rows show a status line; only real matches appear in the list. |
| 8 | A visible time limit can create urgency. | Bumble (Smashing) | Not adopted: no product rule exists for it. Listed in open decisions. |
| 9 | Bottom navigation, icons plus labels, fixed during core tasks (about half of users hold the phone with one thumb). | Smashing; Hinge's five-tab bar (Docherty) | Fixed five-tab bar with labels, thumb-reachable actions at the bottom. |
| 10 | Onboarding asks for the basics only, uses toggles and pickers instead of typing, and teaches once with a short tip on first use. | Smashing (Hinge, Clover) | Short login; one first-time swipe tip; chips instead of text where possible. |
| 11 | Confetti and celebration are reserved for rare, significant moments. | Bumble critique (Docherty) | Confetti on match only, nowhere else. |
| 12 | Warm, confident, short copy in second person; testimonials with first names add trust. Safety is stated calmly. | Hinge, Bumble, Tinder marketing pages (copy tone seen) | Short headings, reassuring safety wording; trust row on Landing. |
| 13 | Photos of real people in real places, not stock-looking posed shots; each image carries a short caption. | Bumble, Hinge marketing pages (alt text seen) | Real Indian destinations, captioned with the place name. |
| 14 | Scroll and overlay text need enough contrast over light photos. | Bumble critique (Docherty) | Fixed scrim rule below (text over photos at least 4.5:1 in the worst case). |

Not confirmed from sources (do not claim): exact typefaces, sizes and colour values of any reference app.

## 2. What looks bad today (from source)

- Violet-to-pink gradient is on the logo, Like/Send buttons, trip headers, avatar fallback, match background and tab icons. Too many places, no photography, so the app reads as a generic "template".
- Everything is a bordered white card with a heavy shadow (`.card`), including a card inside a card (My trips cover on a card). Flat lists (chats, notifications) look like forms.
- Headings are all the same `2xl bold`; no display weight, no hierarchy between page title and card title.
- Header on a phone carries wordmark plus ID check, Settings, Bell, Log out in the same row as the tab bar; navigation is split in two places.
- Deck card: 338px of chrome is subtracted from the viewport, the "About" `details` sits under the card, and Report/Block hide in a small menu.
- No photographs anywhere except user avatars; empty states are a grey card with a sentence.
- Dark mode (neon pink on violet) is loud and hard to read for long chats.

## 3. Design system

### 3.1 Colour (semantic tokens; names unchanged, values new; original palette "Deccan": teal, saffron, warm sand)

Token names stay (`canvas`, `surface`, `surface-muted`, `line`, `line-strong`, `ink`, `muted`, `primary`, `primary-hover`, `on-primary`, `primary-soft`, `link`, `focus`, `badge`, `danger`, `warn-soft`, `warn-line`). Changes: remove `pop-from` / `pop-to`; add `accent`, `on-accent`, `scrim`. All ratios below were computed with the WCAG 2 formula.

| Token | Light | Dark | Use |
|---|---|---|---|
| `canvas` | #FBF7F1 | #0E1514 | page background |
| `surface` | #FFFFFF | #16211F | tab bar, header, sheets, fields, other person's bubble |
| `surface-muted` | #F2ECE2 | #1F2D2A | chips, quiet panels, disabled buttons |
| `line` | #E6DDCF | #2C3E3A | hairline dividers (decorative) |
| `line-strong` | #80766A | #6F8A84 | field and secondary-button borders |
| `ink` | #17211F | #F1F5F3 | body and headings |
| `muted` | #4F5B58 | #A9BAB5 | secondary text |
| `primary` | #0B6B63 | #3FC1B0 | main buttons, own chat bubble, active tab |
| `primary-hover` | #095A53 | #6FD9CA | hover / pressed |
| `on-primary` | #FFFFFF | #06231F | text on `primary` |
| `primary-soft` | #DDF1EC | #17332F | selected chip, verified chip, quiet highlight |
| `link` | #0B6B63 | #6FD9CA | text links, icon buttons |
| `focus` | #0B6B63 | #FFC857 | focus ring (2px, 2px offset) |
| `accent` | #F2A33A | #F5B547 | match moment, "new" highlight; never a text colour |
| `on-accent` | #2A1700 | #2A1700 | text on `accent` |
| `badge` | #C2410C | #D92D20 | unread counts; white text |
| `danger` | #B42318 | #FF9C8F | error text |
| `warn-soft` / `warn-line` | #FFF3D6 / #B7791F | #2E2410 / #F59E0B | safety and draft notes |
| `scrim` | black at 0 to 75% (vertical) | same | behind text on photos only |
| `confetti-1..4` | #0B6B63 #F2A33A #E4572E #38BDF8 | same | match confetti only |

Measured ratios (text needs 4.5:1, non-text 3:1):
- Light: `ink` on `canvas` 15.5; `muted` on `canvas` 6.6, on `surface` 7.1, on `surface-muted` 6.0; `on-primary` on `primary` 6.4; `link` on `canvas` 6.0, on `primary-soft` 5.4; `danger` on `canvas` 6.2; `on-accent` on `accent` 8.3; white on `badge` 5.2; `line-strong` on `surface` 4.5 and on `canvas` 4.2 (field borders pass 3:1); `focus` on `canvas` 6.0.
- Dark: `ink` on `canvas` 16.8, on `surface` 15.0; `muted` on `canvas` 9.1, on `surface-muted` 7.1; `on-primary` on `primary` 7.5; `link` on `canvas` 11.0, on `primary-soft` 8.0; `danger` on `surface` 8.2; `on-accent` on `accent` 9.5; white on `badge` 4.8 (badge against `surface` 3.4, passes 3:1); `line-strong` on `surface` 4.4; `focus` on `canvas` 12.0.
- Text over photos: the scrim must reach at least 60% black behind any text. Worst case (white photo) is then white text on about #666, 5.7:1. Never put text on a photo without the scrim.

Dark mode follows the phone, with the existing System / Light / Dark switch in Settings. The values above replace the violet and neon dark palette (see open decisions).

### 3.2 Type

One family: a self-hosted variable sans with a friendly, geometric feel (suggested: Plus Jakarta Sans, OFL licence, latin subset, woff2, under 40KB), fallback `system-ui`. Needs `font-src 'self'` in the CSP (frontend to confirm). If the founder wants no font file, use `system-ui` and keep the same scale and weights.

| Role | Size / line | Weight | Notes |
|---|---|---|---|
| Display (Landing, match) | 36 / 40 | 800 | tracking -0.02em |
| H1 (page title) | 28 / 32 | 800 | tracking -0.01em |
| Card name on photo | 32 / 36 | 800 | white on scrim |
| H2 (section) | 20 / 26 | 700 | |
| H3 (row title) | 17 / 22 | 700 | |
| Body | 16 / 24 | 400 | never below 16 in inputs (stops iOS zoom) |
| Secondary | 14 / 20 | 500 | `muted` |
| Caption, chips | 12 / 16 | 600 | minimum size in the app |

### 3.3 Space, shape, depth

- 4px base unit. Page gutter 20px at 390px (16px minimum at 360px). Section gap 32px, item gap 12px, card padding 16px (20px on a sheet).
- Radius: cards and sheets 24px, fields 16px, chips and buttons full pill, photos 24px (deck card), avatars full.
- Depth: one soft shadow for floating things only (deck card, tab bar's top edge, sheets). Lists (chats, notifications, trips) are flat rows with a hairline `line` divider, not bordered cards.
- Touch targets 44px minimum; main buttons 52px high.
- Motion: 150 to 250ms ease-out; all of it behind `motion-safe`; with reduced motion, state changes are instant and no card tilt, pop or confetti.

### 3.4 Shared components

- Primary button: `primary` fill, `on-primary` text, 52px, full pill, weight 700; pressed scales to 0.97 (motion-safe). One per screen.
- Secondary button: `surface` fill, 1.5px `line-strong` border, `ink` text. Text button: `link`, underlined on hover.
- Field: 52px, radius 16, `surface` fill, `line-strong` border, label above (14/20, 600), hint below, error below in `danger` with an icon (never colour alone). Focus ring in `focus`.
- Chip: 32px high pill, `surface-muted`, 14/20 600. Selected chip: `primary` fill with a check icon.
- Verified marker: small check-in-circle icon plus the word "Verified" in `link` on `primary-soft`. Icon and word together, so it does not rely on colour.
- Avatar fallback: `surface-muted` disc with the initial in `muted`, no gradient.
- Skeleton: `surface-muted` blocks with a slow shimmer (motion-safe); replaces every bare "Loading…" paragraph. Keep `role="status"` and the text "Loading" for screen readers.
- Sheet (replaces the current dialog on a phone): slides up from the bottom, 24px top radius, grab handle, close button 44px top-right. Same focus rules as today's `Dialog` (focus in, Tab trapped, Escape closes, focus returns to the opener).
- Empty state: a 160px tall captioned photo or line illustration at the top, a H3 line, one sentence, one primary button. Never a bare grey card.
- Toast: bottom, above the tab bar, 4s, `role="status"`, dismissible.

### 3.5 Imagery

- Photos: realistic, licensed stock photos of Indian destinations (suggest Unsplash or Pexels licence, check each image's licence and credit before shipping). Self-hosted WebP, 800px wide for covers, under 150KB each, `loading="lazy"` except the Landing hero. CSP `img-src` must allow them (frontend to confirm).
- Starter library, 12 images, each captioned with the place name: Jaipur (Hawa Mahal street), Manali (snowy valley), Goa (beach at dusk), Rishikesh (Laxman Jhula and Ganga), Varanasi (ghats at dawn), Leh (Pangong road), Munnar or Alleppey (backwaters), Udaipur (lake palace), Darjeeling (tea slopes), Hampi (boulder temples), Kolkata or Mumbai (city street), plus one neutral "road trip, two backpacks seen from behind" image as the generic fallback.
- People in photos: only seen from behind or at a distance, so the app does not suggest a real member. Avoid faces of identifiable people on Landing.
- Illustration: none required. One simple line icon set (24px, 2px stroke, rounded caps; the current set already fits) with a filled variant for the active tab.
- Image alt text: place name only ("Jaipur, Hawa Mahal"); decorative repeats use `alt=""`.

## 4. App shell

Current: header with wordmark and 4 text links plus Bell and Log out; bottom bar with 4 tabs; footer with Privacy/Terms on every page.

Target at 390px:
- Header, 56px, `canvas` (no border, no shadow; hairline appears on scroll). Left: wordmark "Saathi" in solid `ink`, 22/800 (no gradient text). Right: Bell (44px target, unread count in `badge`) for members; "Log in" secondary pill for guests.
- Bottom tab bar, 64px plus the device safe-area inset, `surface`, 1px `line` top edge. Five tabs with icon (26px) and label (12/600): Home, Trips, Find, Chats, Profile. Active tab: filled icon, `ink` label, `primary` icon, a 4px `primary` dot above the icon (shape plus colour). Chats shows an unread count badge (`badge`, white, 20px min), accessible name "Chats, N unread" (as today).
- Guest tab bar: the same five positions. Slot 5 is "Log in" (person icon) instead of Profile. Find and Chats stay visible and open the "log in to see matches" screen (section 6.8), so guests see what they are missing.
- Landing (`/`) and Login have no tab bar. Landing has the header only.
- Footer: removed from app pages. Privacy and Terms move to Settings (and stay in the Landing and Login footers). ID check, Settings and Log out move out of the header into the Profile hub (section 6.12).
- Chat screen hides the tab bar (as the chat input needs the space) and uses its own top bar.

Wider (>= 768px): no bottom bar. Header becomes 64px with the wordmark, the five nav links as pill tabs (same labels, same active rule), Bell, and an avatar menu (Profile, ID check, Settings, Log out). Content column max 1040px, centred; pages below say how they use the width. Chats becomes two panes from 1024px.

## 5. Journey map (unchanged flow, clearer entry points)

Guest: Landing, Plan a trip (New trip), My trips (kept on this device), tap Find or Chats, "log in to see matches", Login, back to the place they were.
Member: Home, Find (deck), match, Chat; Trips, New trip; Profile hub, Edit profile, ID check, Settings.

## 6. Pages

Conventions for every page: H1 28/800 once; one primary button; skeleton for loading; every error has an icon, text and a next action; focus ring visible in both themes; keyboard order follows visual order.

### 6.1 Landing (`/`)

Today: heading, one paragraph, "Get started", three bordered "how it works" cards, one age line.
Target at 390px, top to bottom:
1. Hero photo, full width, 480px tall, Jaipur or Manali, with the 60%+ scrim at the bottom. Over it: Display "Don't travel alone. Travel together." (keep the idea; wording for the product owner), then the existing sentence: "Going from Jaipur to Manali on your own? Saathi connects you with other solo travellers making the same trip." Two buttons stacked: primary "Plan a trip" (goes to `/trips/new`, guest allowed), text-on-scrim button "Log in". Both on the hero.
2. "How it works": three rows, not cards. Each row: 48px round icon (`primary-soft` disc, `link` icon), H3 title, one line. Keep the three texts from today (route, verified people, you stay in control), unchanged.
3. Trust strip: "Everyone is ID-checked by hand" with the Verified icon, "Chat opens only after you match", "Your number stays private". These repeat the three texts in short form only if the founder wants a summary; otherwise drop this strip (it duplicates step 2). Default: drop it.
4. Destinations row: horizontal scroll of 6 captioned destination photos (160x200, radius 24), each opens New trip with that destination filled in. Heading "Where to?".
5. Closing block: H2 "Ready when you are", primary "Plan a trip", and the line "Saathi is free and for people aged 18 and over."
- Account-deleted notice (`notice` state) stays, as a toast-style banner at the top.
- Remove: the card wrappers, "Get started" label (replaced by two clear actions), the gradient look.
Wider: hero splits into two columns (text left, 3 overlapping tilted photo cards right), steps in three columns, destinations as a 6-up grid.
Empty/error: none (static). Reduced motion: no parallax or tilt.

### 6.2 Login (`/login`)

Today: a centred bordered card with a gradient circle icon, heading, phone field, OTP step, consent checkbox.
Target at 390px: full screen, no card.
- Top 40% of the screen: a destination photo (Goa dusk) with scrim and the wordmark; then a sheet-like `canvas` panel with 24px top radius overlapping the photo.
- Panel: H1 "Log in", secondary line "Use your mobile number. No password needed." (keep). Phone step: "+91" prefix block (52px) plus the field, hint "We will send a one-time code (OTP) by SMS.", primary "Send OTP". Code step: sent-to line with "Change number" text button, six code boxes (6 separate 48x56 boxes that behave as one field, paste and `one-time-code` autofill supported; if too costly, keep the single field with wide tracking), consent checkbox only when needed (as today), primary "Verify and log in", resend countdown "You can resend in N s" then secondary "Resend OTP".
- Terms/Privacy line stays at the bottom, 14px.
- Errors: inline under the field, icon plus text, `role="alert"`, focus stays on the field. All current error strings stay.
- Guest return: when the user arrived from a locked tab, show above the H1: "Log in to see travellers on your route" (so the reason is clear), then return them there after login.
Wider: photo left half, form right half (max 400px).

### 6.3 Home (`/home`)

Today: "Hi, name", a verification card, three stacked buttons (Post a trip, Find travellers, My trips).
Target (member) at 390px:
1. Greeting: H1 "Hi, {firstName}" and a 14px line "Where to next?".
2. Next-trip hero card (if the member has an open trip): 240px tall destination photo card, scrim, text "{from} → {to}", dates and mode chips, primary-on-photo button "Find companions" (white fill, `ink` text). If no open trip: same card shape with the generic photo, text "Plan your first trip", primary "Post a trip".
3. Verification status as one slim row under the hero, not a card: icon, the existing status sentence (the four texts stay), and for NONE or REJECTED a "Verify my ID" button (secondary, 44px). APPROVED shows the Verified marker and the row collapses to the single line "You are verified.".
4. Quick actions row: "Post a trip", "My trips" (two tiles, 88px, icon plus label). "Find travellers" is the tab; keep a tile only if no open trip.
5. "Popular routes" horizontal scroll of destination photos (same component as Landing).
Guest at 390px: greeting becomes H1 "Plan your trip"; hero card is the generic photo with primary "Post a trip" (works logged out); below it a slim row "Log in to see travellers going your way" with "Log in" button (the friendly prompt, section 6.8); My trips tile works; no verification row.
Wider: hero card spans 2/3, status and quick actions stack in the right 1/3.

### 6.4 New trip (`/trips/new`)

Today: heading, a "Where" card, a "When" card, a "Trip details" card, a full-width button.
Target at 390px: one calm, step-light form, no cards.
- Top: H1 "Post a trip" and the line "Travellers going the same way on the same dates can find you."
- Route block: "Leaving from" and "Going to" fields stacked, with a small swap button (44px) between them. City picker keeps today's behaviour; its list opens as a bottom sheet with recent and popular cities first (Jaipur, Manali, Goa...).
- When: two date fields side by side at 390px if the native pickers fit, otherwise stacked. Keep min and max (today to +365 days).
- Details as sections separated by whitespace and a hairline, not cards: "Travel mode" chips (existing options, 44px, selected chip shows a check), "Looking for" as chips if there are 4 options or fewer, otherwise the select; "Note (optional)" textarea with the counter "N / 500", placeholder "Anything that helps, e.g. early starts, budget stay".
- Sticky bottom bar (above the tab bar): primary "Post trip", shows "Posting…" while busy. Form errors above it, `role="alert"`; first invalid field gets focus (today's behaviour).
- Live summary line above the button once both cities and dates are set: "Jaipur → Manali, 12 to 15 Jan" so the user confirms the route.
- Guest: the form is fully usable. After "Post trip" the trip is kept on this device and the screen goes to My trips with the toast "Trip saved on this phone. Log in to find companions." (storage and later sync to the account is an implementation decision; see open decisions).
- Error: 409 "You already have 10 open trips. Close one to post another." keeps its text and a secondary button "Go to My trips".
Wider: single column 560px, centred, with a destination photo panel on the right that changes with the chosen "Going to" city.

### 6.5 My trips (`/trips`)

Today: each trip is a card with a gradient header, chips, note, buttons.
Target at 390px:
- H1 "My trips" and a secondary "Post a trip" button on the right (44px). With at least one trip, also a pinned "+" floating button is not used; one button is enough.
- Trip card: 160px photo of the destination (generic image if none) with scrim; on the photo: "{from} → {to}" 22/800 white, dates 14/20 white; status chip at top-right: "Open" (`primary` fill, check icon) or "Closed" (`surface-muted`, lock icon). Below the photo, on `surface`: chips for mode and "Looking for: …", the note (max 2 lines, "More" expands), and the buttons: primary "Find companions" (open trips) and a text button "Close trip".
- Close trip keeps the confirm step as a sheet: "Close this trip? Travellers will no longer find it." with primary "Yes, close trip" and secondary "Cancel". Focus returns to the "Close trip" button.
- Closed trips collapse under a "Closed trips" disclosure, in muted tone, without photos.
- Empty: photo, H3 "You have not posted any trips yet.", sentence "Post where and when you are going, and travellers going to the same place on those dates can find you.", primary "Post a trip". Error: `LoadFailed` with icon, message, "Try again".
- Guest: shows trips saved on this device; each card's primary becomes "Log in to find companions". A slim row at the top: "These trips are saved on this phone. Log in to keep them and meet travellers."
Wider: 2-column grid of trip cards.

### 6.6 Find: card deck (`/search`)

Today: trip picker plus Cards/List toggle, a card with photo, name and chips, an "About" details block, round Skip/Like buttons, Undo.
Target at 390px (viewport 844): the screen is the deck.
- Top row, 48px: the trip picker as a pill showing "Jaipur → Manali, 12 Jan" with a chevron (opens a sheet to choose another open trip; keep the label "Your trip" for screen readers), and a segmented toggle "Cards | List" (44px) on the right.
- Card: 358px wide, fills the space between the top row and the action row (about 560px tall at 390x844), radius 24, photo `object-cover`. Name 32/800 plus age ("Asha, 28"), Verified marker next to the name, line 2 "Jaipur → Manali" with route icon, chips: dates, mode. Everything sits on the scrim. Home city and gender line (current text) moves to the profile sheet.
- Tap the card or the "i" button (44px, bottom-right on the scrim, name "About {name}") to open a profile sheet: bigger photo, note, "Speaks …", bio, Report and Block as list rows. This replaces the `details` block and the hidden small menu. A "⋯" button top-right on the card (44px, scrim disc) opens the same Report/Block menu.
- Card with no photo: the destination photo of the trip fills the card, with a large initial disc and a line "No photo yet" so the user knows why.
- Next card peeks 12px below and scales to 95% (kept).
- Swipe feedback: LIKE stamp (left, `primary`) and SKIP stamp (right, dark) fade in as today; replace the bordered white stamps with filled pills with icon plus word, so they do not rely on colour. Card tilts up to 8 degrees (motion-safe).
- Action row, 96px, pinned above the tab bar: Skip (56px circle, `surface`, `ink` X icon), Like (64px circle, `primary`, white heart), Undo skip (44px circle, appears after a skip). Names stay "Skip {name}", "Like {name}", "Undo skip". Keyboard: arrow keys on the focused card as today.
- First visit tip (once, stored on the device): a bottom toast "Swipe right to like, left to skip. Or use the buttons." with "Got it".
- States: loading = card-shaped skeleton; empty (no more) = destination photo, H3 "No more travellers for this trip right now", "Check back later, as new trips are posted.", secondary "Undo skip" if available, text link "Switch to another trip"; no open trip = destination photo, "Post your trip to start matching", the existing explanation sentence, primary "Post a trip"; like blocked = inline banner "Verify your ID to like travellers" with the "Verify now" button (as today); 429 and 404/409 messages stay.
- Not verified: a slim banner above the card "Verify your ID to like travellers" with "Verify now", so the user learns before the first like fails.
Wider: card column 420px centred; to its right (from 1024px) a persistent profile panel showing the sheet content for the top card; actions below the card.

### 6.7 Find: list view

Today: bordered cards with avatar, summary lines, two round buttons.
Target at 390px:
- Row, flat on `canvas` with hairline dividers: 72px square photo (radius 16) left; right: name plus age 17/700 and Verified marker, route line "Jaipur → Manali", dates and mode in 14/20 `muted`, one-line bio clipped. Right edge: 44px Like button (outline heart) and "⋯" menu. Skip becomes swipe-left on the row or a 44px X button; both exist for keyboard users.
- Tap the row opens the same profile sheet as the deck.
- Same empty, loading and error states as the deck.
Wider: 2-column grid of rows.

### 6.8 Guest: "Log in to see matches" screen (Find and Chats for guests)

- Full tab page, same shell. Centre block at 390px: a 3-card photo stack of destination images (blurred slightly is not needed; they are not people), H1 "See who is going your way", sentence "Log in to see travellers on your route and chat once you match." Primary "Log in to see matches", secondary "Keep planning" (goes to My trips or New trip).
- If the guest has a saved trip: the H1 becomes "Travellers going to {Manali} on {12 to 15 Jan}" (no count shown, because no number is known without login).
- For Chats: H1 "Your chats live here", sentence "Chat opens after you and another traveller both like each other's trips." Same buttons.
- The same slim row (icon, one line, "Log in" button) is reused on Home, My trips and Trip saved toast, so the prompt is friendly and the same everywhere. Never a blocking modal; never an alert tone.
- After login the user returns to the screen they left.

### 6.9 Match dialog

Today: full-screen violet-pink gradient, two avatars, sentence, "Start chatting", "Keep swiping", confetti.
Target at 390px: full-screen `accent` (saffron) background with `on-accent` text; ratio 8.3.
- Two large photo circles (120px, 4px white ring) slide in from opposite sides and meet (motion-safe, 400ms), small heart badge between them.
- Display "It's a match!" (title text unchanged), then the sentence "You and {name} both liked each other's trips. You can chat now." and the shared route line "Jaipur → Manali, 12 to 15 Jan".
- Buttons at the bottom: primary "Start chatting" (dark `ink` fill, white text, 52px) and a text button "Keep swiping". Order and focus as today: focus on "Start chatting", Escape closes, focus returns to the deck.
- Confetti (24 pieces, once, behind `motion-safe`), the only celebration in the app. Reduced motion: no slide, no confetti, content appears at once.
- Dark theme: same saffron screen (it is a moment, not a surface).

### 6.10 Chats list (`/requests`)

Today: a bordered card per match with summary, route, last message, "N new" badge, chevron.
Target at 390px: flat list in the Hinge/Bumble spirit, simple and quiet.
- H1 "Chats". If the member has matches with no messages yet, a horizontal "New matches" strip first (64px avatars with first name); tap opens the chat.
- Rows (72px): 56px avatar, name 17/700 plus Verified marker, second line "Jaipur → Manali · 12 to 15 Jan" in 14/20 `muted`, third line last message (1 line, "You: " prefix as today, "Message deleted" in italic), time top-right (14px). Unread: bold last message, a 10px `badge` dot plus the count text "N new" (as today), and the row's accessible name includes "N new". Cancelled chats: muted, text "Cancelled", not a link (as today).
- Status line when there are no messages yet: "Say hello" in `link` (the Hinge-style nudge).
- Whole row is the link (kept). Hairline dividers inset 76px from the left.
- Empty: photo, H3 "No matches yet.", sentence "Find travellers and like the ones you would travel with.", primary "Find travellers". Loading: three row skeletons. Error: `LoadFailed`.
Wider: from 1024px two panes: list (360px) left, open chat right; chat route opens in the right pane. Below 1024px, separate pages as today.

### 6.11 Chat (`/chat/:requestId`)

Today: header with back, avatar, name, Verified chip, route line; optional safety tip banner; phone sharing strip; bubbles; composer.
Target at 390px (tab bar hidden, full height):
- Top bar 64px: back button (44px, "Back to Chats"), 40px avatar, name 17/700 with Verified marker, below it "Jaipur → Manali · 12 to 15 Jan" 14/20 `muted`. "⋯" button (44px) at the right opens a menu: Share my number (toggle row), Report, Block. This replaces the always-visible "Phone numbers" strip; the shared-number state stays visible as a small line under the top bar when the other person shared theirs ("{name}'s number: …", "Copy number"; all texts as today).
- Safety tip: stays, once per chat (as today), as a dismissible `warn-soft` row with "Got it".
- Bubbles: own = `primary` fill, `on-primary` text (6.4); other = `surface-muted` fill, `ink` text (about 14:1); radius 20, the corner nearest the sender 6px; max width 80%; 16/24 text; time 12/16 under the last bubble of a group only, not under every bubble (keep the `<time>` element on each for screen readers via `sr-only` if hidden). Day dividers as small centred pills (as today). Deleted: italic "Message deleted".
- Composer: pinned, 64px, `surface`; pill field (radius 24, grows to 5 lines) with "Message" placeholder; Send is a 44px `primary` circle, disabled style `surface-muted`. Enter sends, Shift+Enter is a new line (kept, with the hint text for screen readers).
- Empty chat: centred, "No messages yet. Say hello!" plus three tappable starter chips ("Hi! Which days are you travelling?", "Where are you planning to stay?", "Want to share a cab from the station?") that fill the composer, not send. (Hinge-style prompts; wording for the product owner.)
- Status: "Reconnecting…" slim bar under the top bar (as today). Closed chat: "This chat is closed." in place of the composer. Unavailable: today's alert plus "Back to Chats".
- Load earlier: text button at the top of the list.
Wider: right pane of the two-pane layout (6.10), bubbles max 60%.

### 6.12 Profile hub and Edit profile (`/profile`)

Today: the Profile tab opens the edit form (preview card, photo, about, languages, bio).
Target at 390px:
- Profile tab opens a hub (new route `/me`, see open decisions): 120px round photo, name 28/800, age and home city, Verified marker or the ID status line. Then list rows with 56px height and chevron: "Edit profile", "ID check" (with status text: Not verified, Under review, Verified, Rejected), "My trips", "Settings", "Log out" (as a text button at the bottom, `danger` not used; it is not destructive). These rows hold the links removed from the header.
- Edit profile (`/profile`, existing page): title H1 "Edit your profile" or "Set up your profile" (unchanged). Live preview as a deck-style card at the top (4:5 photo with scrim, name and age on it, "this is how others see you"). Photo field: a big "Add a photo" tile with camera icon, accepts the same files; hint text kept ("JPEG, PNG or WebP. Large photos are shrunk before upload."). Sections as whitespace-separated blocks: "About you" (name, date of birth, gender as 3 to 4 chips, home city), "Languages you speak" (chips, "Pick up to N (n picked)"), "Bio (optional)" (counter kept, placeholder "What are you like to travel with?"). Sticky bottom primary "Save profile" ("Saving…" while busy).
- First-time setup: three short steps (Photo, About you, Languages and bio) with a progress bar "Step 1 of 3" and Back/Next; validation text is unchanged. Rationale: the Smashing and Hinge guidance (basics first, one thing per screen); the page is long today. If the cost is too high, keep one page with sticky save.
- Errors inline as in 6.4; the safety warning card (`role="status"`) stays as a `warn-soft` row.
Wider: preview card left (sticky), form right.

### 6.13 ID check (`/verify`)

Today: heading, status card, a form with ID type, image, last 4 characters.
Target at 390px:
- Status header, not a card: a 72px circle icon by state (not verified: shield outline; under review: clock; verified: shield-check; rejected: shield with exclamation) plus the status sentence (existing texts), plus the reason when rejected, plus the masked ID line ("{ID label}: {masked}") as today.
- Form (only for NONE and REJECTED): H2 "Why we ask" two lines using the existing reassurance texts ("Only our verification team can see it", "We never store your full ID number, only these 4 characters."), shown first so they read before the file field, not as tiny hints.
- ID type as large selectable rows (radio rows with a check); photo field as a camera or upload tile with preview thumbnail after choosing; last 4 characters field with hint; sticky primary "Submit for verification" ("Uploading…" while busy).
- Pending: the form is replaced by the "under review" status and the text "We will finish within 24 hours." (as on Home today).
- Errors: inline under each field with icon, first invalid field focused.
Wider: 560px centred column.

### 6.14 Notifications (`/notifications`)

Today: bordered cards with a "New" pill and a border highlight.
Target at 390px:
- H1 "Notifications", secondary "Mark all read" button on the right (only when unread exist; as today).
- Flat rows (72px), hairline dividers: 48px avatar of the other person, text "It's a match with {name}" or "New message from {name}" (17/700 if unread, 400 if read), time under it (14px `muted`), a 10px `badge` dot on the right for unread (replaces the "New" pill and the coloured border; the accessible name adds "unread"). Whole row links to the chat.
- Group by "Today", "Earlier".
- Empty: line illustration or photo, "No notifications yet." plus "Matches and new messages show up here." Loading: row skeletons. Error: `LoadFailed`.
Wider: 640px centred column.

### 6.15 Settings (`/settings`)

Today: Appearance, Blocked people, Delete account, Legal sections with H2.
Target at 390px:
- iOS-style grouped list on `surface` blocks with 24px radius: "Appearance" (System / Light / Dark as a 3-segment control, 44px, native radios kept), "Blocked people" (rows with avatar, name, secondary "Unblock" button, name "Unblock {name}"; empty text unchanged), "Legal" (Privacy Policy, Terms rows; these moved here from the footer), "Delete account" at the bottom as a `danger` text row.
- Delete confirm stays a sheet with the typed "DELETE" confirmation and all existing texts; primary in `danger`-tone fill only here. Focus return and Escape as in the sheet component.
- Theme saved note kept: "System follows your phone's setting. Saved on this device."
Wider: 560px centred column.

### 6.16 Privacy and Terms (`/privacy`, `/terms`)

Today: long text pages with H1 and H2.
Target: reading layout only.
- 20px gutter, max measure 65 characters (about 680px) on wider screens, body 16/26, H2 20/700 with 32px above and 8px below, lists with 8px item gap, links underlined.
- Top: H1 and "Last updated" line if the content has one; a sticky "Back" button at 390px.
- No cards, no images, no decoration. Keep all text unchanged.

### 6.17 Admin pages (`/admin/*`) (keep simple)

Today: H1, four tab buttons, cards of content.
Target: same structure, same token palette, dense and plain; no photos.
- Tabs ("ID checks", "Reports", "Banned", "Audit log") as an underlined tab row, 44px, active in `primary` with a 3px bottom border plus bold weight; horizontally scrollable at 390px.
- Verification item: plain `surface` panel with 12px radius (not 24), avatar, name, ID type and masked number in mono, submitted time, the existing action buttons in this order: "View ID" (secondary), then "Approve" (primary, disabled until the ID loaded, as today), "Reject", "Ban". Reject and Ban open the reason field inline as today, with the limits text.
- Tables (audit log) become simple stacked rows at 390px and a table from 768px.
- Admin is operational: no motion beyond focus and pressed states.

## 7. Cross-cutting rules

Accessibility (WCAG 2.2 AA):
- Text contrast 4.5:1, non-text and focus 3:1 (ratios in 3.1). Status is never colour alone: Verified, Open/Closed, unread, errors and LIKE/SKIP all carry an icon or word.
- 44px minimum targets, including icon buttons, chips, tab bar and sheet close.
- Focus ring 2px `focus`, 2px offset, on every interactive element; sheets trap focus, close on Escape, and return focus to the opener (today's `Dialog` behaviour kept).
- Accessible names kept from today: "Skip {name}", "Like {name}", "Undo skip", "Notifications, N unread", "Chats, N unread", "Back to Chats", "Message", "Send", "Unblock {name}".
- Reduced motion: no card tilt, fly-off, pop, slide-in, shimmer or confetti; everything appears at once.
- Forms: visible labels (the chat field and the deck trip picker keep a screen-reader label), errors tied with `aria-describedby`, first invalid field focused, 16px inputs.
- Live regions kept (deck announcements, chat announcements, `role="status"` on loading).

Responsive rule:
- 390px: single column, bottom tab bar, content gutters 20px, sticky bottom primary buttons on forms.
- Below 360px: gutters 16px, chips wrap, date fields stack.
- 768px and up: top nav replaces the tab bar, content max 1040px; forms 560px; reading pages 680px.
- 1024px and up: Chats two-pane, Find with profile panel, Landing two-column hero.

What to remove (summary):
- All purple-to-pink gradients and the neon dark palette; gradient text on the wordmark.
- Bordered, shadowed cards around list items (chats, notifications, trips, settings, forms).
- Header links for ID check, Settings, Log out (moved to the Profile hub); footer on app pages.
- Bare "Loading…" paragraphs (skeletons instead), grey empty-state boxes (photo plus action instead).
- The "New" pill plus coloured border on notifications; the always-visible phone-sharing strip in chat (moved to a menu, status line stays).
- Confetti anywhere except a match.
- Keep: every label, instruction, error string, status text and accessible name listed above and in today's components.

## 8. Suggested build order (for `frontend-architect` to confirm)

1. Tokens, type, spacing, shared classes (`.btn`, `.field`, chip, sheet, skeleton, empty state). Photo library and `font-src` / `img-src` CSP check.
2. Shell: header, five-tab bar, guest variant, removed footer.
3. Find deck, list, profile sheet, match screen (the "wow" screens).
4. Chats list, Chat.
5. Landing, Login, Home, New trip, My trips, guest prompts.
6. Profile hub, Edit profile, ID check, Notifications, Settings, Legal, Admin.

QA: 390x844 and 1024x768, light and dark, reduced-motion on and off, screenshots before and after, per `docs/ui-refresh-plan.md` section 9.

## 9. Open decisions

| # | Question | Options | Owner |
|---|---|---|---|
| 1 | The earlier founder decision was "bold and playful, dark purple with neon accents". This spec proposes a teal, saffron and sand palette and a deep green-black dark mode. Accept the new palette? | (a) new palette as specced; (b) keep violet and neon but remove the gradients and use photos; (c) founder picks from two mocked palettes | product-owner (founder) |
| 2 | Guest trips: where do they live and what happens at login? | (a) saved on the device and merged into the account at login; (b) saved on the device only, user re-posts; (c) server-side anonymous draft. Needs a rule for the 10-open-trips limit and for duplicates | product-owner, then business-analyst for acceptance criteria |
| 3 | New Profile hub route (`/me`) and moving ID check, Settings, Log out out of the header | (a) hub as specced; (b) keep header links on desktop only and put them in the Profile page footer on phone | product-owner |
| 4 | Five tabs (adds "Trips") versus today's four | (a) five tabs, guests see "Log in" in slot 5; (b) four tabs, Trips reached from Home as today | product-owner |
| 5 | Stock photography: licence, credit rules, 12-image set, image weight budget | Unsplash or Pexels with credits page; paid licence; commission shots | product-owner |
| 6 | Custom font file or system font | Self-hosted variable font (needs CSP `font-src`); system font only | frontend-architect |
| 7 | Time-limited replies (Bumble style) or "Your turn" status on chats | not adopted; add status only; add time limit | product-owner |
| 8 | Chat starter chips and Landing headline wording | use as drafted; write in the founder's voice | product-owner, business-analyst for fixed terms |
| 9 | Naming: "Find travellers", "Find companions", "Matches", "Chats", "Trips" are all used for related ideas in the current UI | pick one name per concept before build | business-analyst |
| 10 | Multi-step first-time profile setup (6.12) | three steps; one page with sticky save | product-owner (cost versus effort) |

## 10. Limits of this spec

- Built from source and public write-ups; the reference apps themselves were not opened, so micro-interaction timings are proposals, not measurements.
- No browser was used on the live site; QA must compare screenshots before and after.
- Wording marked "for the product owner" is a draft, not approved copy.
