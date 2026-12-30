# Guest mode plan (behaviour and data)

Status: DESIGN_READY. Plan only; no code is written yet. Visuals (layout, colour, type) belong to `docs/ui-redesign-spec.md`. This plan covers routes, state, data, sync and tests.

## 1. Decision

Founder decision (final): "First login is not required; they can go and plan their trips, see their trips; for matching and chatting the login is required."

How we read it:

- A logged-out visitor (a "guest") can open Home, post a trip, and see and remove their own trips.
- Guest trips live only on the device, in `localStorage`. The server never sees them until the person logs in.
- Find (the swipe deck and likes), Chats, a chat, notifications, profile, ID check, settings and admin still need login. A guest who opens one is sent to Login with a short message, and comes back to that page after logging in.
- After login, guest trips move into the account automatically (one `POST /trips` each, then removed from the device).
- ~~Guests never see other people's profiles or trips.~~ Replaced by BR-20d (browse without a trip): a guest sees limited cards only (destination, dates, travel mode, first name and age; no id, photo or bio), and never Women-only, Men-only or group trips. Profiles stay hidden.
- **No API change is needed.** `GET /cities` is already public (`api/src/cities/cities.controller.ts:13`, `@Public()`), so the city picker works for guests.

### What the code changes in that reading

1. **Trips need a complete profile, not a verified ID.** `POST /trips` calls `requireCompleteProfile` first (`api/src/trips/trips.service.ts:36`, `:207-212`) and answers 403 "Complete your profile first" otherwise. ID verification is only checked when liking (`trips.service.ts:111`). So the sync waits until `user.profileComplete` is true. A new user who logs in goes to profile setup first; their guest trips sync the moment the profile is saved.
2. **There is no "edit trip" today, for anyone.** Signed-in users can only close a trip (`trips.controller.ts:36-40`, `MyTrips.tsx:15-25`). This plan gives guests **Remove** only (with confirm); to change a trip they remove it and post again. Adding edit only for guests would make guest and account behaviour differ. **Founder check:** if "edit" is required, it is a separate change for both guests and accounts (and an account edit needs a new API endpoint).
3. **Per-user limit.** The server allows at most 10 open trips (`trips.service.ts:12`, `:49`, 409 Conflict). Guests get the same limit locally, so a sync rarely hits it.
4. **Validation.** The server rejects a start date in the past, an end before the start, more than 30 days, more than 365 days ahead, the same city twice, an unknown city (`trips.service.ts:37-40`, `:214-220`). The web form already enforces the same rules with `validateTrip` (`web/src/validation.ts:45-56`). Guest trips reuse it unchanged.

## 2. Constraints and sources

| Constraint | Source |
|---|---|
| React 19, react-router-dom 7, Vite PWA, Vitest + MSW, no state library | `web/package.json` |
| `<StrictMode>` runs effects twice in dev | `web/src/main.tsx:17` |
| Routes and guards live in one file | `web/src/App.tsx:131-194` |
| Access token in memory, refresh token in `localStorage` (`saathi.refreshToken`) | `web/src/api.ts:2`, `:134-145` |
| Guest is "ready" at once when there is no stored refresh token | `web/src/auth.tsx:24` |
| Cross-tab lock pattern already used for token refresh (`navigator.locks`) | `web/src/api.ts:173-181` |
| `Trip` type used by My trips | `web/src/api.ts:42-52` |
| `GET /trips/mine` returns up to 100 trips, newest first | `api/src/trips/trips.service.ts:16`, `:68-75` |
| Global throttle 120 requests/min per IP (covers public `/cities`) | `api/src/app.module.ts:22-25` |

## 3. Current structure (what we reuse)

- **Guards:** `RequireLogin` (`App.tsx:131-143`) handles loading, "server unreachable" and redirect; `RequireCompleteProfile` (`App.tsx:150-153`) sends incomplete profiles to `/profile`. `/home`, `/trips`, `/trips/new` sit under both today (`App.tsx:166-171`).
- **Nav:** `Layout` shows the tab bar and header links only when `user` is set (`App.tsx:79-92`); footer padding depends on `user` (`App.tsx:99`).
- **Trip form:** `NewTrip` validates with `validateTrip`, builds the POST body, and maps 409 to "You already have 10 open trips…" (`NewTrip.tsx:21-51`). `RouteFields` and `CityPicker` give full `City` objects (`RouteFields.tsx:5-12`), so a guest trip can be stored in the same `Trip` shape with no extra lookup.
- **Trip list:** `MyTrips` loads `/trips/mine` with `useApiData` (`MyTrips.tsx:63`); `MyTripCard` renders a trip and owns the close-confirm pattern (`MyTrips.tsx:9-60`).
- **Login:** after sign-in, `Login` redirects to `/home` (`Login.tsx:51`); it already shows a `notice` line (`Login.tsx:118`).
- **Realtime:** the socket connects only when `user.id` exists (`realtime.tsx:67-69`), so guests open no socket.

## 4. Routes and guards

New route layout in `App.tsx`:

```
<Layout>
  /  /login  /privacy  /terms                      public (unchanged)
  <AllowGuest>                                     NEW gate
    /home  /trips  /trips/new
  <RequireLogin>                                   unchanged, except it records where the person was going
    /profile  /settings
    <RequireCompleteProfile>
      /verify  /search  /requests  /chat/:requestId  /notifications
    <RequireAdmin> /admin/...
```

`AllowGuest` rules, in order:

1. `!ready` -> the same "Loading…" status as `RequireLogin`.
2. `unreachable && !user` (a stored session exists but the server is down) -> the same "Could not reach Saathi… Try again" alert as `RequireLogin`. We do **not** drop a signed-in person into guest mode just because they are offline; their new trips would go to the device instead of the account.
3. `user && !user.profileComplete` -> `/profile` (unchanged behaviour for signed-in people).
4. Otherwise render the page. With no `user` it is guest mode; with a complete profile it is the normal page.

Extract the loading and unreachable views from `RequireLogin` into one small shared function so both gates use the same markup.

`RequireLogin` change: `<Navigate to="/login" replace state={{ from: location.pathname + location.search }} />`.

`Login` change:

- Read `from` from `location.state`. Use it only if it is a string that starts with `/` and does not start with `//` or `/login`; otherwise `/home`.
- `if (ready && user) return <Navigate to={from} replace />`.
- When `from` is set, show one status line above the form: "Log in to find travellers and chat." If guest trips exist, add: "Trips saved on this phone will be added to your account."
- A new user is still sent on to `/profile` by `RequireCompleteProfile`; `Profile` then navigates to `/home` (`Profile.tsx:97`). The `from` page is lost for brand-new users. Accepted limit: they must set up a profile before matching anyway.

### Guest tab bar and header

`Layout` shows the nav for guests too (`showNav = true`; keep `user`-only parts behind `user`):

| Item | Signed in (unchanged) | Guest |
|---|---|---|
| Home tab | `/home` | `/home` |
| Find tab | `/search` (complete profile only) | `/search` -> Login with message, returns to `/search` |
| Chats tab | `/requests` (complete profile only) | `/requests` -> Login with message, returns to `/requests` |
| Profile tab | `/profile` | replaced by **Log in** tab -> `/login` (same icon slot) |
| ID check, Settings, bell, Admin, Log out | shown | hidden |

Find and Chats stay visible for guests on purpose: they show what logging in unlocks. They link to their real routes, so one mechanism (`RequireLogin` + `from`) does the prompt and the return.

Footer padding (`App.tsx:99`) keys on "nav shown", not on `user`.

The "friendly prompt" is the message on the Login page, not a dialog. That keeps one screen, one focus target, and no new modal component.

## 5. Guest trip storage

### Shape

Key `saathi.guestTrips`. Value: a JSON array of `Trip` (the existing type in `api.ts:42-52`), newest first:

```ts
{ id: 'local-<crypto.randomUUID()>', sourceCity: City, destCity: City,
  dateFrom: 'yyyy-mm-dd', dateTo: 'yyyy-mm-dd', mode: TripMode,
  lookingFor: LookingFor, note: string | null, status: 'OPEN' }
```

Same type means `MyTripCard`, `formatDateRangeShort`, `isOpenTrip` and the labels work with no change. The `local-` prefix tells a device trip apart from a server trip. Array order replaces `createdAt` (new trips are put first).

### Helper: `web/src/guestTrips.ts` (new)

| Export | Behaviour |
|---|---|
| `loadGuestTrips(): Trip[]` | Parse the key. Missing, broken JSON, or not an array -> `[]` (never throw; the server validates again on sync). |
| `addGuestTrip(trip: Omit<Trip, 'id' \| 'status'>)` | Prepend with a new `local-` id and `status: 'OPEN'`, save, notify. |
| `removeGuestTrip(id)` | Re-read storage, remove that id, save, notify. Re-reading keeps another tab's change. |
| `clearGuestTrips()` | Remove the key, notify. |
| `useGuestTrips(): Trip[]` | `useSyncExternalStore` over the key: listens to this module's own writes and the window `storage` event (other tabs). `getSnapshot` caches by the raw string so it returns the same array until the value changes. |
| `tripBody(trip)` | The `POST /trips` body (`sourceCityId`, `destCityId`, dates, `mode`, `lookingFor`, trimmed `note` only if non-empty). **Moved out of `NewTrip.tsx:37-45`** so the form and the sync send the same body. |
| `MAX_OPEN_TRIPS = 10` | Mirrors `trips.service.ts:12`. |
| `syncGuestTrips(): Promise<SyncResult>` | See section 6. |

### Who owns which state

- Guest trips: `localStorage` is the only owner; components read it through `useGuestTrips()`.
- Account trips: the server; `MyTrips` fetches `/trips/mine` as now. We never copy server trips into `localStorage`.
- Sync progress: one `GuestTripSync` component in `Layout` (component state).

### Lifecycle

- **Explicit log out** (`signOut`) and **account deleted** (`endSession`) call `clearGuestTrips()`. Reason: anything still on the device after login failed to sync for that person; leaving it would show it to the next person on a shared phone and could sync it into the wrong account. Known cost: unsynced trips are lost on log out (the user was already told they failed).
- **Session expired** (refresh refused, `auth.tsx:39-42`) does not clear them; the same person usually logs back in and they sync then.

## 6. Sync on login

### Trigger

`GuestTripSync` (small component in `App.tsx`, next to `NotificationsBell`, rendered inside `<main>` above `<Outlet />`):

- Runs when `user?.profileComplete` becomes true for a `user.id`, and `useGuestTrips().length > 0`. This covers both "returning user logs in" and "new user finishes profile" (`Profile` calls `setUser`, `Profile.tsx:96`).
- Also runs again on **Try again**.

### Algorithm (`syncGuestTrips`)

Runs inside `navigator.locks.request('saathi-guest-sync', …)`, falling back to a module-level in-flight promise when locks are missing (same pattern as `refreshTokens`, `api.ts:173-181`). The in-flight promise also stops StrictMode's second effect from posting twice.

1. `trips = loadGuestTrips()` (read **inside** the lock; a tab that waited finds what the first tab left). None -> return.
2. `mine = await api<Trip[]>('/trips/mine')`. If it fails -> keep everything, result `{ error }`.
3. For each trip, **oldest first** (reverse of storage order, so the server's newest-first list matches what the guest saw):
   - **Already in the account:** an OPEN trip in `mine` with the same source city id, destination city id, `dateFrom` and `dateTo` (compare `slice(0, 10)`) -> `removeGuestTrip`, count `alreadyThere`. No POST. This also covers "POST worked but the tab closed before removal", and two identical guest trips (each created trip is pushed onto `mine`).
   - **Start date has passed** (`dateFrom < todayIST()`): the server would answer 400. -> `removeGuestTrip`, count `expired`. No POST.
   - Otherwise `POST /trips` with `tripBody(trip)`:
     - 2xx -> `removeGuestTrip`, push the response onto `mine`, count `added`.
     - 409 (limit) -> this trip and all remaining go to `failed` with "You already have 10 open trips. Close one, then try again." Stop.
     - status 0 or 5xx (offline, server down) -> this and all remaining go to `failed` with the existing unreachable message. Stop.
     - 400 or 403 (unexpected: e.g. a city removed from the seed) -> `failed` with the server message, keep it, continue with the next.
     - Session ends during sync (`api` clears tokens on a refused refresh) -> stop; trips stay for the next login.
4. Return `{ added, alreadyThere, expired, failed: { trip, message }[] }`. Failed trips stay on the device.

### UI feedback (text and roles; visuals per the redesign spec)

| State | Role | Text | Actions |
|---|---|---|---|
| Running | `status` | "Adding your N saved trips to your account…" | none |
| All done | `status` | "Added N trips to your account." Plus, when non-zero: "M were already there." / "K had already started, so they were not added." | "See my trips" (`/trips`), Dismiss |
| Some or all failed | `alert` | "N added. M could not be added: <message>. They are still saved on this phone." | "Try again", "See my trips", Dismiss |
| `/trips/mine` failed | `alert` | "We could not add your saved trips yet. They are still saved on this phone." | "Try again" |

Focus does not move (the banner is not modal). The banner stays until dismissed or the route changes away and back; it does not re-run on every navigation (keyed on `user.id`, plus Try again).

### My trips while signed in

- If `useGuestTrips()` is not empty, show a section "Saved on this phone, not yet in your account" above the account list, using the guest card (Remove only).
- When the number of guest trips goes down (a sync removed some), call `retry()` on the `/trips/mine` data so the moved trips appear. This handles the common path "guest on My trips -> Log in to find companions -> back on `/trips` while the sync runs". Keep the previous count in a ref; refetch only on a decrease.

## 7. Pages

### Landing (`/`)

Primary action "Plan a trip" -> `/trips/new`. Secondary "Log in" -> `/login`. Replaces "Get started" (`Landing.tsx:21`). Copy beyond the two labels is the redesign spec's call.

### Home (`/home`) for a guest

`Home.tsx` uses `user!` today (`Home.tsx:13-14`). Add a guest branch (no API calls):

- Heading without a name (e.g. "Plan your trip").
- If guest trips exist: "You have N trips saved on this phone."
- Actions: "Post a trip" (`/trips/new`), "My trips" (`/trips`), "Find travellers" (`/search`, which leads to the login prompt).
- One info block: "Trips are saved on this phone only. Log in to find travellers going your way and chat with them." with a "Log in" link.
- No ID-verification banner (that is account data).

Signed-in Home is unchanged.

### New trip (`/trips/new`)

- Signed in: unchanged (POST, then `/trips`; 409 message).
- Guest: same validation; on submit, if open guest trips (`isOpenTrip`) >= `MAX_OPEN_TRIPS`, show the same limit message. Otherwise `addGuestTrip({ sourceCity, destCity, dateFrom, dateTo, mode, lookingFor, note: note.trim() || null })` and navigate to `/trips`. No network call.
- One hint line under the heading for guests: "Saved on this phone. Log in later to find travellers."

### My trips (`/trips`)

Split into two components so hooks stay unconditional: `GuestMyTrips` (no `useApiData`, so no `/trips/mine` call for guests) and `AccountMyTrips` (today's page plus the pending section from section 6).

`MyTripCard` gets a `close: () => Promise<void>` prop and a `guest` flag:

- Account: `close` calls `POST /trips/:id/close` (today's code moved to the caller); button "Close trip"; "Find companions" when open.
- Guest: `close` calls `removeGuestTrip`; button "Remove"; confirm text "Remove this trip? It is only saved on this phone."; instead of "Find companions", a "Log in to find companions" link to `/login` with `state={{ from: '/trips' }}` (not `/search?trip=local-…`, because the local id is not a server id).
- Guest empty state: today's text plus "Post a trip".

### Profile (`/profile`), new users only

When the profile is not complete and guest trips exist, one line: "You have N trips saved on this phone. They will be added to your account when you finish your profile."

## 8. Privacy and security

- Guest pages call only `GET /cities` (public, seeded names and states). No profile, trip, deck or request data is reachable without a token; the API still requires JWT on every other route (`auth.module.ts:45`, global `JwtAuthGuard`).
- Guest trips hold no personal data beyond cities, dates, mode and an optional note, on the person's own device.
- `from` comes from router state set by our own code, and is still checked to be an in-app path.
- Clearing guest trips on log out prevents them leaking to the next user of a shared device (section 5).

## 9. Performance

- No new dependency. `guestTrips.ts` is a few kilobytes at most.
- `localStorage` reads are synchronous and tiny (at most a few dozen trips); `getSnapshot` caches by raw string so React does not re-render in a loop.
- Sync makes 1 GET plus at most 10 POSTs in sequence (sequence keeps the server's advisory lock and limit simple, `trips.service.ts:43-49`).
- Guests open no socket (`realtime.tsx:69`).

## 10. Files to change

| File | Change |
|---|---|
| `web/src/guestTrips.ts` (new) | Storage, `useGuestTrips`, `tripBody`, `MAX_OPEN_TRIPS`, `syncGuestTrips` |
| `web/src/guestTrips.test.ts` (new) | Unit tests for storage and sync |
| `web/src/App.tsx` | `AllowGuest` gate and route move; shared loading/unreachable view; `RequireLogin` passes `from`; guest nav; footer padding; `GuestTripSync` banner |
| `web/src/auth.tsx` | `signOut` and `endSession` call `clearGuestTrips()` |
| `web/src/pages/Login.tsx` | Return to `from`; prompt line |
| `web/src/pages/Home.tsx` | Guest branch |
| `web/src/pages/Landing.tsx` | "Plan a trip" and "Log in" actions |
| `web/src/pages/trips/NewTrip.tsx` | Guest save; use `tripBody` |
| `web/src/pages/trips/MyTrips.tsx` | Guest/account split; `MyTripCard` `close` + `guest`; pending section and refetch |
| `web/src/pages/Profile.tsx` | One line for new users with guest trips |
| Tests: `web/src/App.test.tsx`, `pages/Login.test.tsx`, `pages/trips/NewTrip.test.tsx`, `pages/trips/MyTrips.test.tsx`, `pages/Profile.test.tsx` | See section 12 |
| e2e: `e2e/tests/01-signup.spec.ts`, `e2e/tests/08-delete-account.spec.ts`, new `e2e/tests/10-guest-mode.spec.ts` | See section 13 |

No file under `api/` changes.

Size: more than 3 files, so this is row 5 Large (architect -> `frontend-dev` -> reviewer + browser QA).

## 11. Build sequence (each step testable on its own)

1. `guestTrips.ts` with tests (storage, store hook, `tripBody`, sync with MSW). No UI change yet.
2. `NewTrip` uses `tripBody` (existing NewTrip tests stay green: refactor only).
3. Routes: `AllowGuest`, `RequireLogin` `from`, `Login` return and prompt. Update the two App tests that assume `/home` needs login.
4. Guest nav and footer in `Layout`; Landing actions.
5. Guest pages: Home branch, NewTrip guest save, MyTrips split and guest card.
6. Sync: `GuestTripSync` banner, account My trips pending section and refetch, Profile line, clear on log out.
7. e2e updates and the new guest spec; browser check at 390 px and 1280 px.

## 12. Tests to add (write red first)

Unit (`web/src/guestTrips.test.ts`):

1. `loadGuestTrips` returns `[]` for a missing key, broken JSON, and a non-array value.
2. `addGuestTrip` prepends a `Trip` with a `local-` id and `status: 'OPEN'`; `removeGuestTrip` removes only that id and keeps a trip added by "another tab" between read and write.
3. `syncGuestTrips` posts each trip oldest first with the `tripBody` body and removes each after its 201.
4. Skips (no POST) and removes a trip matching an OPEN `/trips/mine` trip on route and dates; two identical guest trips produce one POST.
5. Removes, without POST, a trip whose start date is before today (India date), and reports it as expired.
6. On 409 keeps that trip and every later one, stops posting, returns the limit message.
7. On a network error (status 0) or 5xx keeps the unsent trips; when `GET /trips/mine` fails keeps all and posts nothing.
8. Two concurrent `syncGuestTrips()` calls send exactly one POST per trip.

Component and route (`App.test.tsx` and page tests):

9. A guest can open `/home`, `/trips` and `/trips/new` (no redirect to login).
10. A guest opening `/search`, `/requests`, `/chat/x`, `/notifications`, `/verify`, `/profile`, `/settings` lands on Login with "Log in to find travellers and chat."; after logging in as a complete user they are back on `/search`.
11. Guest Main nav has Home, Find, Chats, Log in; no Log out, Settings, ID check or bell.
12. A signed-in user with an incomplete profile is still sent from `/home` and `/trips/new` to `/profile`.
13. With a stored session and the server unreachable, `/trips` shows the "Could not reach Saathi" alert, not guest mode.
14. Guest trip in storage + complete user logs in -> `POST /trips` sent, "Added 1 trip to your account." shown, storage empty.
15. New user logs in -> no POST; after saving the profile -> POST sent.
16. Partial failure -> `alert` with "Try again"; failed trip still in storage and listed on My trips under "Saved on this phone".
17. Log out clears guest trips; an expired session does not.
18. NewTrip as guest: saves to storage, makes no network call, goes to `/trips`; the 11th open guest trip shows the limit message.
19. MyTrips as guest: lists storage trips newest first, never calls `/trips/mine`, removes after confirm, shows "Log in to find companions" linking to `/login`.
20. MyTrips signed in: refetches `/trips/mine` when a sync removes guest trips.
21. Home as guest: no name, no ID banner, shows the saved-trip count and the three actions.
22. Login: ignores a `from` that is not an in-app path; with no `from` still goes to `/home`.
23. Landing: "Plan a trip" links to `/trips/new`, "Log in" to `/login`.

Existing tests to update (they encode the old rule): `App.test.tsx:9` ("sends a visitor who is not logged in to /login" uses `/home`; switch to `/search`), `App.test.tsx:14` (`/home` stays valid for an incomplete profile), `App.test.tsx:32-35` (landing "Get started" link).

## 13. End-to-end specs affected

- `e2e/tests/01-signup.spec.ts:10` clicks "Get started" -> click "Log in".
- `e2e/tests/08-delete-account.spec.ts:39-40` expects `/home` to redirect to `/login` after deletion -> use `/requests` (still protected), or assert the guest Home.
- `03-trip-search.spec.ts` posts as a signed-in user; unchanged.
- New `e2e/tests/10-guest-mode.spec.ts`: guest opens `/`, taps "Plan a trip", posts a trip, sees it in My trips; taps Find and sees the login prompt; logs in as a seeded complete user; lands on `/search`; My trips shows the trip from the server; `localStorage` has no `saathi.guestTrips`. Run at 390 px width.

## 14. Risks

| Risk | Mitigation and test |
|---|---|
| Double posting (StrictMode, two tabs, retry) | Lock + in-flight promise + read-inside-lock + duplicate check against `/trips/mine` (tests 4, 8) |
| Trips silently lost | Failed trips stay on the device, listed and retryable (tests 6, 7, 16); only explicit log out clears them (test 17) |
| Guest trips synced into the wrong account on a shared phone | Clear on log out (test 17); limit: a second person logging in on the same phone before anyone logs out still gets the first guest's trips |
| Signed-in person offline treated as guest | `AllowGuest` keeps the unreachable alert (test 13) |
| Guest thinks their trip is visible to others | Hint on NewTrip and Home: "Saved on this phone only" |
| Guest clears browser data or switches device | Trips are lost; accepted, stated in the hint text |
| City search fails offline, so a guest cannot post offline | Existing behaviour (`CityPicker.tsx:34`); not in scope |
| Old e2e specs fail | Updated in section 13 |

## 15. Rollback

Revert the web change. No server data or API is touched. Guest trips left in visitors' `localStorage` become unused data under an unused key (harmless); visitors who never logged in lose them.

## 16. Visual evidence

No browser run was done for this plan (source-only). Visual design of the new states is owned by `docs/ui-redesign-spec.md`; browser QA happens at build step 7.
