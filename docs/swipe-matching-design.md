# Swipe matching — design note

Status: design, not built. Base: `bda881e`. Owner: backend architect. Builders: `backend-dev` (API), `frontend-dev` (web).

## 1. What changes

Saathi moves from "send a request, owner accepts" to a mutual match, like Tinder:

- A traveller picks one of **their own open trips** and sees a deck of other travellers' trips that match it.
- **Right swipe (LIKE)** is silent. The other person is not told.
- **Left swipe (PASS)** hides that trip from this deck, saved on the server. The other person is not told. The last pass can be undone.
- When both people have liked each other's trip, the server creates a **match**. A match is the existing `Request` row with status `ACCEPTED`, so chat, phone sharing, block, report, account deletion and notifications keep working unchanged.
- Cards are the default view; a list view shows the same items from the same endpoint.
- The old entry points go away: `POST /trips/:id/requests`, `POST /requests/:id/accept`, `POST /requests/:id/decline`, and `GET /trips/search`.

There is no production database, so there is no data migration or compatibility path for old requests.

## 2. Settled decisions

| # | Question | Decision | Why |
|---|---|---|---|
| a | Where are swipes stored? | One `Swipe` table keyed by **(my trip, their trip)**, action `LIKE` or `PASS`. No swiper column: the swiper is `trip.ownerId`. | Mutuality is exact per trip pair. The composite key is the database guard against a second swipe on the same pair (same pattern as `Block`, `schema.prisma` `@@id([blockerId, blockedId])`). |
| b | The match `Request` hangs on one trip (`onDelete: Cascade`). What happens to the chat when a trip is closed? | **Closing either trip does not touch the match or its chat.** Trips are never hard-deleted (only closed, `trips.service.ts:72-75`; account deletion closes, `users.service.ts:143`), so the cascade never fires in practice. Either person ends a match with "Cancel trip plan" (cancel), which now works for **both** sides. | Closing a trip usually means "I found my companion"; killing that chat would hurt the user. Today `Chat.tsx:258` already shows the cancel action to both sides, but the API allows only the sender (`requests.service.ts:138`). |
| c | Notification type | Replace `REQUEST_RECEIVED` and `REQUEST_ACCEPTED` with **`MATCH`**. Keep `MESSAGE`. Both people get one `MATCH` notification. | The old two types no longer have a trigger. `Notification.requestId` stays required: a match is a request. |
| d | Likes when a trip is closed or edited | Trips cannot be edited (no edit endpoint). On close, swipes stay in the table but are **inert**: the deck and every swipe check require both trips to be open and not ended, so no match can form on a closed trip. Account deletion **deletes** swipes (section 6). | No extra code on close. If trip editing is ever added, it must delete that trip's swipes in both directions. |
| e | Unverified users | An unverified user **can** open the deck and PASS (browse, as BR-5 allows), but **cannot LIKE** (403). Nothing is stored for a refused like. A match forms only at the moment of a LIKE, so there is never a "pending mutual like" waiting for verification: after approval, the user likes the card again and, if the other person had already liked their trip, the match forms at once. | No background job, no hook in the admin approval. |
| f | Matches list | Keep the `/requests` API paths (chat, phone, gateway and tests stay put); the web calls the page "Matches". `GET /requests` drops the `box` parameter and returns every match where I am either side. | Smallest change; the product word changes in the UI only. |

Dead code removed with the old flow: `RequestStatus` keeps only `ACCEPTED` and `CANCELLED` (default `ACCEPTED`); `Request.message` is dropped; `accept`, `decline`, `DECLINE_COOLDOWN_MS`, `SendRequestDialog.tsx` go.

## 3. Data model and migration

```prisma
enum SwipeAction {
  LIKE
  PASS
}

// Private to the swiper: no API returns it (except the swiper's own undo) and the admin panel never reads it.
model Swipe {
  tripId       String      // the swiper's own trip (the deck)
  trip         Trip        @relation("SwipesMade", fields: [tripId], references: [id], onDelete: Cascade)
  targetTripId String      // the other traveller's trip
  targetTrip   Trip        @relation("SwipesReceived", fields: [targetTripId], references: [id], onDelete: Cascade)
  action       SwipeAction
  createdAt    DateTime    @default(now())

  @@id([tripId, targetTripId])
  @@index([targetTripId])
}
```

- `Trip`: add `swipesMade Swipe[] @relation("SwipesMade")` and `swipesReceived Swipe[] @relation("SwipesReceived")`.
- `RequestStatus`: `ACCEPTED`, `CANCELLED`; `Request.status @default(ACCEPTED)`.
- `NotificationType`: `MATCH`, `MESSAGE`.
- `Request`: drop `message`. No other change: `tripId`, `fromUserId`, `toUserId`, phone flags stay.

Match orientation (same meaning as today): `fromUserId` = the person whose like **completed** the match, `tripId` = the trip they liked, `toUserId` = that trip's owner.

Migration: one Prisma migration, `swipe_matching` (`npx prisma migrate dev --name swipe_matching`). Prisma rewrites the two enums by creating new types; that fails if a local database still holds `PENDING`, `DECLINED`, `REQUEST_RECEIVED` or `REQUEST_ACCEPTED` rows, so run `npx prisma migrate reset` on local databases. The e2e `resetDb` (`api/test/helpers.ts:38`) needs no change: `TRUNCATE "Trip" ... CASCADE` also empties `Swipe`.

## 4. API contract

All endpoints need login (401 otherwise). Errors keep the current house shape: Nest's `{ statusCode, message, error }`, no extra code field; clients and tests key on status plus message. Unknown body or query fields are 400 (global `forbidNonWhitelisted`).

### 4.1 `GET /trips/:tripId/deck?after=<tripId>`

The deck for one of my trips. Cards view and list view both use it.

Response 200:

```json
{
  "items": [
    {
      "id": "trip uuid",
      "sourceCity": { "id": 1, "name": "Jaipur", "state": "Rajasthan" },
      "destCity": { "id": 2, "name": "Manali", "state": "Himachal Pradesh" },
      "dateFrom": "2027-01-20", "dateTo": "2027-01-24",
      "includeNearby": true, "distanceKm": null,
      "mode": "BUS", "lookingFor": "WOMEN", "note": "text or null",
      "owner": {
        "id": "user uuid", "name": "Asha", "age": 27, "gender": "FEMALE",
        "homeCity": { "id": 1, "name": "Jaipur", "state": "Rajasthan" },
        "languages": ["Hindi", "English"], "bio": "text or null",
        "photoUrl": "short-lived view URL or null", "verified": true
      }
    }
  ],
  "hasMore": true
}
```

- Same card fields as today's search item (`trips.service.ts:102-124`) plus `owner.bio`. Never a phone, never any swipe or like information.
- Page size 20. Order `sameDestination first, inCommon desc, dateFrom asc, id asc`: trips to my own destination come before trips to a nearby one (see rule 1), then more in common, then the earlier trip. `inCommon` counts shared interests plus each of travel style, sleep habit, smoking and drinking set to the same value. Up to 300 eligible trips are ranked in memory (shortcut: beyond 300 unswiped trips, move the score into SQL; the 300 are taken by date over the same-city and nearby trips together, so a very busy deck can push a late same-city trip out of the ranked set); the cursor carries the score and the same-destination flag of the last card. Paging is keyset: `after` is the id of the last item the client holds; the server looks up that trip and works out its place again from its own trip and owner, `(nearby, inCommon, dateFrom, id)`, where `nearby` is true when its destination city is not mine, so the cursor works across the boundary between same-city and nearby cards and also after the cursor card has left the deck (same cursor pattern as `listMessages`, `requests.service.ts:146-152`). Keyset, not page numbers, because swiped cards leave the result set and page offsets would skip cards. The card view simply refetches without `after` when its stack runs low.
- `distanceKm`: `null` for a trip to my own destination; otherwise the straight-line distance between the two destination cities, rounded to a whole km (the card reads "Kasol · 28 km from Manali"). `includeNearby` is the trip's own switch.
- Errors: 403 `Complete your profile first`; 404 `Trip not found` (not my trip, or unknown); 400 `This trip is no longer open` (my trip closed or ended); 400 `Unknown trip` (cursor id does not exist).

**Deck rule** (one function, `deckWhere(myTrip, me, nearbyIds)` in `api/src/trips/matching.ts`, so the deck and the swipe checks cannot drift). Trip T is in the deck of my trip M when:

1. T has M's destination city, from any starting city, or T has a nearby destination: both M and T have `includeNearby` on, and T's destination city is within 50 km (straight-line, haversine) of M's. The rule is symmetric, so if either trip has the switch off, only the same city matches. A city without coordinates has no nearby cities. The caller loads the cities (id, lat, lng) once per process, `nearbyCityIds` in `api/src/trips/nearby.ts` picks the ids within 50 km of M's destination, and `deckWhere` adds `AND: { OR: [{ destCityId: M.destCityId }, { includeNearby: true, destCityId: { in: nearbyIds } }] }`. When M's switch is off or nothing is near, it is the plain `destCityId` equality.
2. T overlaps M's dates, and T has not ended (`dateTo >= today IST`).
3. Two-way gender rule: T's `lookingFor` allows my gender, and M's `lookingFor` allows T's owner's gender (`lookingForsAllowing`, `gendersAllowedBy`; "Other" matches only "Any"). M's `lookingFor` replaces the search query's preference.
4. T is open, T is not mine, the owner passes `ownerVisibleTo(me)` (not banned, not deleted, no block either way, `matching.ts:18-22`).
5. Deck listing only: I have no swipe from M on T (`swipesReceived: { none: { tripId: M.id } }`).

`Trip.dateFlex` (FIXED, WEEKENDS, ANYTIME) does not change this rule: rule 2 is plain date-range overlap for all three, and a WEEKENDS trip is matched like an ANYTIME one. The value is only returned on cards and trip views, so the app can label the dates.

`Trip.includeNearby` (default true) is part of rule 1 and is returned on every trip view (the trip, my trips, cards, request items and group items), so the app can show the switch.

A pass is per deck: a trip passed from my trip M can still appear in the deck of my other trip M2 (rare: two of my own overlapping trips on one route).

### 4.2 `POST /trips/:tripId/swipes`

Body: `{ "targetTripId": "uuid", "action": "LIKE" | "PASS" }`.

Response 201: `{ "matched": false }` or `{ "matched": true, "requestId": "uuid" }`. `matched: false` looks the same whether or not the other person liked me, so a one-sided like is never revealed.

Errors:

| Status | Message | When |
|---|---|---|
| 403 | `Complete your profile first` | profile incomplete |
| 403 | `Verify your ID before liking` | LIKE and my ID is not `APPROVED` (PASS is allowed) |
| 404 | `Trip not found` | `tripId` is not mine; or the target is not in my deck by rules 1-4 (closed, ended, own, wrong route or dates, gender rule, owner banned, deleted or blocked). Same 404 for all, so a hidden trip is not revealed (house rule, `requests.service.ts:44`). |
| 400 | `This trip is no longer open` | my trip closed or ended |
| 409 | `You already swiped this trip` | a swipe from this trip on that trip exists |
| 429 | `You have liked too many trips today` | 21st LIKE in one Indian day across all my trips (PASS is not limited) |

### 4.3 `POST /trips/:tripId/swipes/undo`

Deletes my most recent PASS in this deck. Response 200: `{ "item": <deck item> | null }`; `item` is the restored card, or `null` if that trip has since left the deck (closed, blocked, ...). Errors: 404 `Trip not found` (not my trip); 409 `Nothing to undo` (no PASS in this deck). A LIKE cannot be undone. The web shows the undo button only for the last skip of the session.

### 4.4 Matches and chat (existing endpoints)

- `GET /requests` (no `box`): my matches, either side, newest first, max 100, pairs with a block left out (as today). Item: the current item (`requests.service.ts:227-253`) without `message`; `status` is `ACCEPTED` or `CANCELLED`.
- `POST /requests/:id/cancel`: **either participant**, `ACCEPTED` → `CANCELLED`; 409 if already cancelled. Web label "Cancel trip plan" stays.
- `GET /requests/:id`, messages, `share-phone`, `GET /notifications`, `read-all`, the socket gateway: unchanged.
- Removed (404 after the change): `POST /trips/:id/requests`, `POST /requests/:id/accept`, `POST /requests/:id/decline`, `GET /trips/search`.

## 5. Swipe transaction and the double-like race

`TripsService.swipe(userId, myTripId, dto)` (TripsService gains `RealtimeService`, which is a global provider):

```text
me      = requireCompleteProfile(userId)
myTrip  = my trip, else 404; open and not ended, else 400
LIKE and me not APPROVED -> 403
transaction:
  LIKE only:
    advisory lock "likes:<userId>"; count my LIKEs since IST midnight (Swipe join Trip.ownerId) -> 429 at 20
    advisory lock "pair:<smaller trip id>:<larger trip id>"
  target  = trip.findFirst({ id: targetTripId, ...deckWhere(myTrip, me) }) with owner, else 404   // re-check under the lock
  swipe.createMany([{ tripId: myTrip.id, targetTripId, action }], skipDuplicates) -> count 0 => 409
  PASS: return { matched: false }
  reverse = swipe { tripId: target.id, targetTripId: myTrip.id, action: LIKE }
  if no reverse, or target.owner not APPROVED: return { matched: false }      // my like stays, silently
  request = request.create({ tripId: target.id, fromUserId: userId, toUserId: target.ownerId, status: ACCEPTED })
  notification.create x2 (MATCH, both users)
after commit: realtime.emit([userId, target.ownerId], 'notification', { type: 'MATCH', requestId })
```

Why this is race-safe:

- **No double match.** A match is created only by the transaction that finds the reverse LIKE. The `Swipe` primary key allows one swipe per direction per trip pair, and a LIKE can never be undone or repeated, so at most two LIKEs exist per pair. Two transactions cannot both see each other's uncommitted LIKE: each checks before it commits, so at most one sees the other.
- **No lost match.** Without a lock, two simultaneous likes could each miss the other's uncommitted row, and no match would ever form. The pair advisory lock serializes the two likes: the second waits, then (Postgres READ COMMITTED takes a fresh snapshot per statement) sees the first like and creates the match. Same house pattern as `trips.service.ts:38`, `requests.service.ts:60`, `requests.service.ts:170`.
- **Lock order** is always user lock, then pair lock, and PASS takes no lock, so two transactions cannot wait on each other in a cycle.
- **Re-check at match time.** `deckWhere` runs inside the transaction after the locks: it re-checks the target trip open and not ended (my own trip's open check runs before the transaction; a match on a trip I close at the same instant is harmless under decision (b)), destination and dates, the two-way gender rule with current genders (gender is editable, `users/dto.ts:47`), ban, deletion and block. The other owner's `APPROVED` status is re-checked explicitly; mine was checked before the transaction.
- **Duplicate swipe** uses `createMany ... skipDuplicates` (pattern from `blocks.service.ts:22`), so a double tap gets 409 instead of a failed transaction.

Accepted narrow race: a block committed between the block check and the match insert can leave an `ACCEPTED` match between a blocked pair. It stays invisible and unusable: lists, `get`, notifications and `sendMessage` already filter blocked pairs at read time (`requests.service.ts:91,100,165`, `notifications.service.ts:9-17`).

## 6. Deletion, ban and block

| Event | Swipes | Matches (`Request`) | Change needed |
|---|---|---|---|
| Account deletion (`users.service.ts:111`) | Delete every swipe made by or on the user's trips: `swipe.deleteMany({ where: { OR: [{ trip: { ownerId } }, { targetTrip: { ownerId } }] } })`, inside the existing transaction | `ACCEPTED` → `CANCELLED` (today's line 150-154, status filter becomes `ACCEPTED`) | yes, one line plus the status filter; drop the `request.message` wipe (column gone) |
| Ban (`admin.service.ts:242`) | Kept; the banned owner's trips leave every deck (`ownerVisibleTo`), so no new match can form; unban restores | Unchanged (today a ban does not cancel requests; the banned user cannot log in) | no |
| Block (`blocks.service.ts:16`) | Kept; the blocked pair leave each other's decks; matching is refused by `deckWhere` | `ACCEPTED` → `CANCELLED` (status filter becomes `ACCEPTED`) | status filter only |
| Trip close | Kept, inert (section 2, d) | Unchanged, chat stays open | no |
| Trip hard delete (never happens today) | Cascade | Cascade (existing) | no |

## 7. Files to change

API:

- `api/prisma/schema.prisma` and a new migration: section 3.
- `api/src/trips/matching.ts`: add `deckWhere(myTrip, me)`.
- `api/src/trips/trips.service.ts`: replace `search` with `deck`; add `swipe`, `undoPass`; share one card mapper between `deck` and `undoPass`; inject `RealtimeService`.
- `api/src/trips/trips.controller.ts`, `api/src/trips/dto.ts`: `GET :id/deck` (`DeckQueryDto { after?: uuid }`), `POST :id/swipes` (`SwipeDto`), `POST :id/swipes/undo`; remove `GET search` and `SearchTripsDto`.
- `api/src/trips/dates.ts`: move `startOfTodayIST` here from `requests.service.ts:257`.
- `api/src/requests/requests.service.ts`, `requests.controller.ts`, `dto.ts`: remove `create`, `accept`, `decline`, `CreateRequestDto`, `ListRequestsQueryDto`; `list` without box; `cancel` for either side; `move` keeps only `ACCEPTED` → `CANCELLED`; drop `message` from the item.
- `api/src/users/users.service.ts`, `api/src/blocks/blocks.service.ts`: section 6.

Web (for `frontend-dev`; layout is the frontend owner's call):

- `web/src/pages/trips/Search.tsx` becomes the deck page at `/search?trip=<id>`: picker of my open trips (`GET /trips/mine`, default the first open one); no open trip → "Post a trip to see travellers" with a link to `/trips/new`; cards by default, list toggle; Like and Skip buttons as well as swipe gestures (keyboard and screen-reader use, WCAG basics); undo for the last skip; a LIKE that gets 403 keeps the card and links to `/verify`; `matched: true` shows "It's a match" with a link to `/chat/:requestId`.
- `web/src/pages/trips/MyTrips.tsx`: "Find companions" link per open trip.
- `web/src/pages/requests/Requests.tsx`: one "Matches" list, no tabs, no accept or decline. Nav label "Matches" (`App.tsx:49`).
- Delete `web/src/pages/requests/SendRequestDialog.tsx`.
- `web/src/pages/Notifications.tsx`, `web/src/realtime.tsx`, `web/src/api.ts`, `web/src/labels.ts`: `MATCH` ("You and {name} matched", to `/chat/:id`); `RequestStatus` = `ACCEPTED | CANCELLED`.

## 8. Build sequence

Each step ends green on its own tests.

1. Schema and migration; `deckWhere` with unit tests.
2. `GET /trips/:id/deck` replacing search (e2e: deck rules, paging, payload).
3. `POST swipes` (PASS, then LIKE without match), rate limit, 409.
4. Match creation, `MATCH` notifications, the double-like race test.
5. Undo.
6. Remove old request endpoints; `GET /requests` without box; symmetric cancel; deletion and block status filters.
7. Web: deck page, matches list, notifications; Playwright specs.
8. Spec text (section 10).

## 9. Test plan

Unit (Jest, `matching.spec.ts`, `trips.service.spec.ts`):

- `deckWhere` uses M's `lookingFor` for the owner's gender and `lookingForsAllowing(my gender)` for T; "Other" passes only `ANY` in both directions.
- `startOfTodayIST` returns IST midnight (moved, existing behavior).

API e2e (Supertest, real Postgres; new `api/test/swipes.e2e-spec.ts`, adapt `requests`, `trips`, `blocks`, `account-deletion` specs):

Deck
1. 401 without login; 403 incomplete profile; 404 for another user's or an unknown trip; 400 for my closed or ended trip.
2. Shows only the same destination (any starting city; changed 2026-12-24) or a nearby one (within 50 km, switch on in both trips; changed 2026-12-30), overlapping dates, open and not ended, not mine; hides banned, deleted, and blocked (either way) owners.
3. Two-way gender rule: a man does not see a women-only trip, and a woman's women-only trip does not show men; "Other" sees and is seen only with `ANY`.
4. Hides trips I liked or passed from this trip; a pass from trip M still shows in the deck of my trip M2.
5. Keyset paging: 25 matching trips, swipe 5 from page 1, `after` = last held id returns the rest with no gap and no duplicate; 400 for an unknown cursor. Also across the boundary between same-city and nearby cards (`api/test/nearby.e2e-spec.ts`).
6. Payload keys are exactly the contract set (section 4.1): no phone, no like or swipe field.

Swipe
7. PASS returns `{ matched: false }`; an unverified user can PASS but LIKE is 403 and stores nothing.
8. One-sided LIKE returns `{ matched: false }`; the other person gets no notification, no request, and nothing changes in their deck or lists.
9. Mutual LIKE: the second returns `{ matched: true, requestId }`; one `ACCEPTED` request; one `MATCH` notification for each person; both can message and share phone.
10. **Double-like race:** A and B like each other's trips in parallel (`Promise.all`), repeated over 20 fresh trip pairs. Each time: exactly one request exists (not zero, not two), exactly one response says `matched: true`, exactly two `MATCH` notifications.
11. Same swipe twice is 409, also as a parallel double tap (one 201, one 409).
12. Target outside the deck is 404: closed, ended, own, other route, gender rule, banned owner, deleted owner, blocked either way.
13. Re-check at match time: B likes A's trip, then (separately) B is banned, B blocks A, B closes the trip, or B changes gender so A's trip no longer allows B: A's LIKE is 404 and no request exists.
14. Unverified owner: B (unverified) cannot like A's trip; A likes B's trip (`matched: false`); B is approved, then B likes A's trip: `matched: true`.
15. 429 on the 21st LIKE in one IST day, also in parallel; PASS does not count.

Undo
16. Undo restores the last PASS: the card returns in the deck and in the response; a second undo restores the pass before it; 409 when no PASS exists; a LIKE is never undone; 404 for another user's trip.

Matches, deletion, block
17. `GET /requests` lists the match for both people; either can cancel; cancelled chat is closed (403 on send).
18. Account deletion removes every swipe made by and on the user's trips (count in the database) and cancels their matches.
19. Block cancels the match and the pair leave each other's decks.
20. Removed endpoints answer 404: `POST /trips/:id/requests`, `POST /requests/:id/accept`, `POST /requests/:id/decline`, `GET /trips/search`.

Playwright (`e2e/tests`): rewrite `03-trip-search` (deck, list toggle, skip and undo), `04-request-chat` (two users like each other, match, chat), `05-unverified-request` (like asks to verify, then matches after approval).

## 10. Spec updates (`docs/requirements-and-architecture.md`)

- **Line 10, example:** "I post my trip Jaipur → Manali, 20 January, women only. Saathi shows me, one card at a time, every solo traveller on that route around that date whose own preferences also allow me. I swipe right on the ones I like. If she also swipes right on my trip, it is a match: we chat in the app and can choose to share phone numbers."
- **BR-5:** "...can browse and post trips but cannot like a trip."
- **BR-7:** "For one of your own open trips, see matching trips of other travellers as swipe cards (default) or a list. Swipe right to like, left to skip. A skip hides that trip for you only, and you can undo the last skip. No one is told about a like or a skip."
- **BR-9:** "A match forms when two verified travellers have liked each other's matching trips. At most 20 likes per day."
- **BR-10:** "In-app chat unlocks only for a match. Either person can end it."
- **BR-14:** "Notifications inside the app for new matches and messages."
- **Section 5, data model:** add `Swipe`: trip, target trip, action (LIKE, PASS); `Request` is the match: status (ACCEPTED, CANCELLED), no message.
- **Section 5, matching rule:** title "Matching rule (deck)"; "searcher S" becomes "the owner S of trip M"; rule 2 reads "T's date range overlaps M's"; rule 3 uses M's looking-for; add rule 5 "S has not liked or skipped T from M"; add "A match needs both likes, both owners verified, and rules 1-4 true in both directions at the moment of the second like."

## 11. Known limits

- Swipes on closed or ended trips stay in the table (never shown) until account deletion; a cleanup job can remove them later.
- Two people can get two separate chats only if they hold two different matching trip pairs to the same destination and both like both. Rare; accepted.
- A cancelled match cannot re-form on the same trip pair (both likes already exist), like an unmatch on Tinder.
- If a match check fails at the second like (for example, the other person was banned and later unbanned), no match forms later on its own.
- Account deletion at the same instant as someone's like on that person's trip can leave one swipe row, or a match with the wiped profile (same accepted race as block in section 5). Very rare; a fix would make deletion take a lock the swipe transaction also takes.

## 12. Rollback

Revert the feature commits and run `npx prisma migrate reset` on development databases. No production data exists, so nothing is lost. Once real users exist, rolling back would delete swipes and leave `MATCH` notifications unreadable by the old code; that would need a forward migration instead.
