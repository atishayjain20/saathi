# Saathi — Requirements and Architecture

Working name: **Saathi** (final name and domain to be decided).
Version 1.0 · 2026-12-12 · Owners: the two founders.

## 1. Problem and goal

People who travel alone often want a companion for the journey. Saathi lets a solo traveller find other solo travellers going from the same city to the same destination on the same dates, connect with them safely, and travel together.

**Example:** I post my trip Jaipur → Manali, 20 January, women only. Saathi shows me, one card at a time, every solo traveller going to Manali around that date (from Jaipur, Delhi or anywhere else) whose own preferences also allow me. I swipe right on the ones I like. If she also swipes right on my trip, it is a match: we chat in the app and can choose to share phone numbers.

**Safety is the core product.** Every feature decision favours the traveller's safety and control over growth.

## 2. Scope

### In scope (MVP)

| # | Requirement |
|---|---|
| BR-1 | Sign up and log in with a mobile number and a one-time code (OTP) sent by SMS. |
| BR-2 | Users must be 18 or older (date of birth captured at sign-up). |
| BR-3 | Profile: name, photo, date of birth, gender (Male, Female, Other / prefer not to say), home city, languages, short bio. Optional: travel style, sleep habit, smoking and drinking (No / Sometimes / Yes), up to 5 interests from a fixed list, up to 3 prompts from a fixed list (150 characters), Instagram handle (shown only to accepted matches). Bio and prompt answers may not contain phone numbers, handles or links. |
| BR-4 | Government ID upload: masked Aadhaar, driving licence, passport or voter ID. Founders approve or reject it by hand in the admin panel, within 24 hours. |
| BR-5 | Unverified users can post trips and browse their cards but cannot like a trip. |
| BR-6 | Post a trip: source city, destination city, date range, travel mode (bus, train, car, bike, flight, other), looking-for gender (Any, Women only, Men only), optional note. |
| BR-7 | For one of your own open trips, see matching trips of other travellers as swipe cards (default) or a list. Swipe right to like, left to skip. A skip hides that trip for you only, and you can undo the last skip. No one is told about a like or a skip. Liking needs your own trip (BR-20d). |
| BR-8 | **Two-way gender filter:** a trip appears only if the searcher's preference allows the trip owner **and** the trip owner's preference allows the searcher. Users with gender "Other" match only "Any" preferences. |
| BR-9 | A match forms when two verified travellers have liked each other's matching trips. At most 20 likes per day. Ending a match is final for that pair of trips. |
| BR-10 | In-app chat unlocks only for a match. Either person can end it. |
| BR-11 | Phone sharing per connection: each person can tap "Share my number" and can stop sharing at any time. Numbers are never shown otherwise. |
| BR-12 | Block a user: neither side sees the other's trips, requests or messages again. |
| BR-13 | Report a user (reason plus text). Founders review reports within 24 hours and can ban users. A banned phone number cannot sign up again. |
| BR-14 | Notifications inside the app for new matches and messages. |
| BR-15 | Admin panel: ID verification queue, reports queue, ban or unban, audit log. |
| BR-15a | ID verification also needs a live front-camera selfie doing a pose the server picks (no gallery). An admin compares ID, selfie and profile photo; no software matches faces. The selfie is kept while the account is active and deleted with the account. IDs pending before this rule, and users already approved, need no selfie. |
| BR-16 | Legal: privacy policy, terms, 18+ confirmation, account deletion, grievance officer contact. |
| BR-17 | Language: English. Market: India. Price: free. |
| BR-18 | Push notifications (web and Android app) for new matches, chat messages, ID results, rate-your-trip reminders, group join requests and decisions, and group messages; first name or group destination only, never message text or phone numbers. Settings has a "Send a test notification" button (`POST /push/test`, 5 per 10 minutes) that pushes the person's own devices. |
| BR-18a | New traveller on my route (founder decisions 2026-12-30): when someone posts a trip, every open solo trip whose deck would now show it gets an item in the in-app list, whether the poster is ID-verified or not. The recipients are found with the deck rule itself, run from the new trip's side, so "told" and "appears in the deck" cannot differ (up to 500 trips; the rest still see it in their deck). A trip gets at most 1 push per IST day; further new travellers that day appear only in the list. The push says "New traveller to <destination>" with the poster's first name and the dates, and opens that trip's deck. A person who has two matching trips gets one push for the new trip. Settings has a separate switch, "New travellers on my trips" (default on), that controls the push only; the list item is written either way. Nearby destinations work as in the deck. A block, ban or deletion of the poster hides the item. Opening the deck from the top marks that trip's new-traveller items as read. Group trips have no deck and get nothing. |
| BR-19 | Post-trip ratings: 1-5 stars and an optional comment read only by the Saathi team; average shown from 3 ratings; ratings of 1 or 2 stars go to an admin. |
| BR-20 | Group trips: a verified host turns a trip into a group (max 6); verified travellers ask to join; the host approves or declines (final); one group chat; no phone sharing in groups. |
| BR-20a | Flexible trip dates: a trip has one of three date types. Fixed dates (as before, up to 30 days). "Any weekend" within the next 1, 2 or 3 months, and "Anytime between" two dates (both up to 92 days; an "Any weekend" range must contain a Saturday or Sunday). Matching is unchanged: plain date-range overlap, so a flexible trip matches any trip whose dates fall in its range, weekend or not. "Any weekend" is only a label on the card. After a match the two people settle the real dates in chat. |
| BR-20b | Shared plan: each match and each group has one plan that all its people see and edit, with two kinds of item: checklist items (text, done, optional assignee) and itinerary entries (day 1 to 30, optional time, optional note). Limits: 200 items per plan, 20 entries per day, 200 characters for text and for a note. No author names are shown, and the plan text has no contact-details check (the same as chat). Editing a field replaces only that field, so two people changing different fields of one item both keep their change; the same field is last write wins. A change reaches the other people by a thin realtime event; it sends no push, no notification and no chat message. When a match is cancelled or a group ends, the plan stays readable and becomes read-only for the people who were in it (reads work, writes answer 403 with the reason). A block between the two people of a match closes the plan for both (404, as chat). A group member who left or was removed loses access completely. Deleting an account deletes the plan rows whose text that person last wrote (changing only the time, note, day, tick or assignee does not make someone the author). Known limit: a note that person wrote on someone else's row stays. Days are numbered 1 to 30 whatever the trip's length; dates show only for fixed-date trips. |
| BR-20c | Kharcha: each match and each group has one expense ledger, next to the plan (a third chat tab), for splitting costs between the people in it. Money moves outside the app; Kharcha only records and works out who owes whom. Amounts are INR in whole paise (1 paisa to Rs 1,00,000 per expense). Any current member adds an expense: a description (1 to 80 characters), an amount, and 1 to 6 people to split between (the payer may leave themself out; every sharer must be in the chat). The split is always equal: each sharer pays the amount divided by the number of sharers, rounded down, and the first few sharers in ascending user-id order pay 1 paisa more so the shares add up exactly. Only the person who added an expense can edit or delete it (403 for others); a sharer already on an expense may stay on it after leaving, a new sharer must be in the chat now. Limits: 200 expenses and 200 marked payments per ledger. The server works out each person's net balance (paid, minus own shares, plus payments made, minus payments received) and a short list of suggested payments (largest debtor pays largest creditor, at most n-1 payments, the same list every time). A suggested payment is simplified: it may pair two people who never shared an expense. Either person in a suggested payment can mark it Paid, for the full suggested amount only (the server recomputes under a lock and answers 409 "Balances changed. Refresh and try again." otherwise, which also settles two people marking at once); only the person who marked a payment can undo it. When a match is cancelled or a group ends, expenses can no longer be added, edited or deleted (403), but marking Paid and Undo still work for everyone who can still open Kharcha: settling up after the trip is the main use. This is a deliberate exception to BR-20b. A block between the two people of a match closes Kharcha for both (404). Nobody's membership change removes ledger rows, so nobody else's balance moves: a member who left or was removed loses access (404) but their rows still count and the others still see them by name. Deleting an account blanks the description of the expenses that person paid; the rows and amounts stay and the person shows as "Deleted user" (accounts are only soft-deleted). A hard delete of a user row, which only the demo-profile removal script does, removes that user's expenses and payments with it. A change reaches the other people by a thin realtime event (kharcha-updated); it sends no push, no notification and no chat message. Known limits: a member who left a group cannot see what they owe; a debt between two people who have both left or deleted their account cannot be marked Paid; a block in a match hides the debt from both people. Rollback: revert the code and drop the Expense and Settlement tables (all records are lost; nothing else depends on them). Out of scope: push, other currencies, receipts, categories, custom splits, partial payments, UPI. |
| BR-20e | Trip album: each match and each group has one photo album, a fourth chat tab next to the plan and Kharcha, where its people share trip photos and can make a collage. Photos open on the trip start date: uploads answer 403 "Photos open on <date>" while today in India is before `dateFrom` (for a match the date of the trip it was made on, for a group the group trip's; a flexible trip's date is its window start, so an early upload does no harm). Reading works before that and says when the album opens. Each person can add up to 30 photos per album (the 31st answers 409, counted under a lock so two parallel adds cannot pass it). A photo is a JPEG, PNG or WebP of at most 5 MB, uploaded straight to storage through a presigned link under `albums/<userId>/` and then confirmed: the server checks the key is that person's own album upload, that the file exists and is an image, and records its ETag; one uploaded file can be confirmed once (409 after). Everyone who can open the album sees the photos; only the person who added a photo can delete it (403 for others; deleting a photo that is already gone is 204; the file is removed after the row). Anyone else can report a photo (reason and optional details, as BR-13): it becomes a normal report about the uploader that also carries the photo, which the admin queue shows (`albumPhotoUrl`, a short-lived link, null once the photo or file is gone). Reporting your own photo is 400. There is no admin action to remove one photo; banning the person hides all their photos. Who sees a photo: only photos of people who are in the match or group now, are not banned and have no block with the viewer. So a group member who left loses access (404) and their photos leave the album; in a group, two people with a block between them do not see each other's photos (as group chat, BR-12); in a match a block closes the whole album for both (404, as the plan). When a match is cancelled or a group ends the album stays open for adding, deleting and reporting, because after the trip is the main use (the same exception as Kharcha settle-up, to BR-20b). A change reaches the other people by a thin realtime event (album-updated); it sends no push, no notification and no chat message. The list shows the newest photos first with a view link per photo (valid 10 minutes); a photo whose file is gone or was replaced after upload is left out. The collage is made on the person's own phone from the photos they pick (1 to 6); the server only serves the photos. Deleting an account deletes that person's album photos (rows and the whole `albums/<userId>/` folder in storage). A hard delete of a user row, which only the demo-profile removal script does, removes that user's photos with it. Known limits: a photo of someone who left a group stays in storage until they delete their account; if the uploader deletes a reported photo the report keeps only the user; a load of a 180-photo album makes up to 180 storage checks; the uploader can replace their file during the 5-minute upload-link window (the ETag check then hides the photo); a file uploaded but never confirmed stays in storage until the account is deleted. Rollback: revert the code, drop the AlbumPhoto table and the Report.albumPhotoId column, and delete `albums/` from the bucket (all album photos are lost; nothing else depends on them). Out of scope: video, captions, albums per trip across matches, server-side collage, download of the whole album. |
| BR-20f | Same train (founder decisions 2026-12-31): a signed-in owner can add the PNR of their train ticket to one of their own open TRAIN trips on My trips (`PUT /trips/:id/train` with `{pnr}`; `DELETE /trips/:id/train` removes it, also on a closed trip; `GET /trips/train-check` says `{enabled}`). The PNR (10 digits) is sent once to RailRadar (`GET https://api.railradar.in/v1/pnr/{pnr}`, `Authorization: Bearer <RAILRADAR_API_KEY>`, 10 s timeout, no retry) and is **never stored, logged or put in an error or answer**: it travels in the request body (never the URL of our own route), and only the train number, train name, journey date and coach are kept, as four nullable columns on the Trip row (`trainNumber`, `trainName`, `trainDate`, `trainCoach`). The coach is kept only for a confirmed ticket. Checks in order: own open trip (404 or 400), mode TRAIN (400 "Only train trips can have a ticket"), a provider is set up (503), at most 5 provider calls per person per India day, counting failed ones (429 "You can check up to 5 tickets a day"; counted in memory, so it resets on a deploy), then the lookup. A PNR RailRadar does not know (HTTP 400, 404 or 422) is 400 "We could not find this PNR. Check the number."; a cancelled ticket (every passenger cancelled) is 400 "This ticket is cancelled"; a journey date outside the trip's dates is 400 "This ticket is for <date>, outside this trip's dates"; RailRadar's 429 (per-minute limit or monthly quota) is 503 "Ticket check is busy. Try again later."; a 401, 403, 5xx, timeout or unexpected answer is 503 "Ticket check is not available". A failed check stores nothing and keeps the ticket the trip already had. A waitlisted or RAC ticket saves the train with no coach (add the ticket again once confirmed). The route also has a per-IP limit of 10 per 10 minutes. The owner's trip view (`POST /trips`, `GET /trips/mine`, the PUT answer) carries `train: {number, name, date, coach} | null`. Where it shows: a deck card whose trip is on the same train number and the same date as the viewer's own trip carries `sameTrain: {number, name}` (otherwise null; also on group cards, never a coach); the deck takes `sameTrain=true` to list only those cards (400 "Add your train ticket first" when the viewer's trip has no ticket; the swipe checks and the deck rule are unchanged). Browse and the logged-out list show no train data (browse cards carry `sameTrain: null`). The **coach** is shown only in the match detail `GET /requests/:id`, as `sameTrain: {number, name, date, myCoach, otherCoach} | null`, and only while the match is ACCEPTED and both trips are on the same train and date (the requester's trip is found as their LIKE on the owner's trip that the owner liked back); the list route never carries it, and groups never show a coach. Deleting an account clears the four columns on all that person's trips. Provider choice: `NODE_ENV=test` always uses a fake client (no network, even with a key); a key means RailRadar; without a key development uses the fake, and production, or any deploy that sets `RENDER`, has no provider (`enabled: false`, PUT answers 503). Fake PNRs: the first digit picks the answer (9 unavailable, 8 not found, 5 busy, 7 waitlisted, 6 cancelled, otherwise confirmed on train 12951, coach B4), and the last two digits are the days from today to the journey. Config: optional `RAILRADAR_API_KEY` (must start with `rg_`), typed in the Render dashboard (`sync: false`), never in the web app, the Android app or git. The log warns once per call when under 50 requests are left in the month. Known limits: RailRadar data is third-party and not authoritative (not IRCTC); `journey.date` may be the boarding date, so two people who board the same train on different days are not matched (check with one real answer); a ticket with several passengers uses the first passenger who is not cancelled; the destination station is not checked against the trip's city; a waitlisted ticket that is never confirmed keeps its badge until removed; the daily limit is per process; the free plan is 500 requests a month and 30 a minute (when it runs out, checks say "busy" until the next period; there are no overage charges). Before go-live the founders must: approve the privacy text, accept RailRadar's terms of use (scraped IRCTC data is a legal risk), and confirm the date meaning with one real call. Rollback: revert the code and drop the four Trip columns (train data is lost; nothing else depends on it); to switch the feature off without a code change, delete `RAILRADAR_API_KEY`. Out of scope: coach in groups, a per-PNR cache, matching by station or boarding point, a PNR field in the new-trip form. |
| BR-20d | Browse without a trip: anyone can look at trips to one destination before posting their own. The destination is required; dates are optional, and a date range needs both dates (`dateTo` not before `dateFrom`; otherwise 400). With no dates, every upcoming trip to that city shows. A logged-in member with a complete profile gets full cards (`GET /trips/browse`, 403 otherwise): the same card as the swipe deck, 20 per page with an `after` trip id, ordered by start date, group trips included ("Request to join"). It uses the deck rule as a pretend trip to that destination with preference Any, so the owner's own gender rules (BR-8), blocks, bans, deleted accounts and the member's own trips apply as in the deck, and the member's own preference does not narrow the list. A logged-out visitor gets limited cards (`GET /trips/browse/public`, no login): destination, dates (with the Weekends or Anytime label), travel mode, the owner's first name and age. There is no trip id, user id, photo, bio, note, home city or date of birth, so one query cannot be linked to another. Only open solo trips to Any are shown; Women-only, Men-only and group trips are hidden, because the visitor's gender is unknown and showing a Men-only trip would reveal it to someone the owner did not choose. At most 20 cards and no paging (`hasMore` makes the page say "Log in to see more"). Limits: 30 requests per minute per IP, and the response may be cached for 60 seconds (a ban or a closed trip can take up to 60 seconds to leave the list). Browsing never likes: a like still needs the member's own open trip and a verified ID, and goes through the swipe route (BR-5, BR-8, BR-9; 20 likes a day); the app carries the liked trip into the new-trip form and sends the like once the trip is saved. Known limits: every trip already posted as Any becomes visible to logged-out visitors with first name, age, destination and dates (a notice to existing users is a founder decision); changing dates or rotating IPs can still collect the limited cards; carriers that put many users behind one IP share the 30-per-minute limit; the destination filter cannot use the trip index. Rollback: revert the code; there is no schema or data change. |
| BR-21 | SOS: 1-3 emergency contacts stored only on the phone; one tap opens a 3-second cancel window, then the phone's SMS app with a message that includes the location when one is available (the user presses Send there); also WhatsApp (one number prefilled; with several contacts WhatsApp asks which chat) and Call 112. |
| BR-22 | Live location sharing with a match, a group or a family link for 1, 4 or 8 hours; latest point only; ends on stop, expiry, unmatch, a block with the match partner, leaving or removal from a group, a group ending, ban or deletion (a block inside a group only stops the blocked person seeing the share); Android keeps sharing with the app closed through a foreground service. Off by default (LIVE_LOCATION_ENABLED). |

### Out of scope (later phases)

Ride or cost sharing (excluded on purpose because of Motor Vehicles Act risk), payments, location history, server-sent SOS SMS, native iOS app, Hindi.

## 3. ID data rules

- The database stores only the **ID type and the masked ID number** (for example `XXXX-XXXX-1234`). Full ID numbers are never stored.
- Aadhaar must be the **masked Aadhaar** downloaded from UIDAI.
- ID images go in a private, encrypted bucket. Only admins can view them, through a link that expires after 60 seconds. Every view is written to the audit log.
- Images are kept while the account is active (founders' decision) and **deleted when the user deletes their account**.
- Known risk, accepted by the founders: a storage leak would expose every active user's ID image. Deleting images 30 days after approval would remove that risk and can be switched on later.

## 4. Non-functional requirements

| Area | Target |
|---|---|
| Users | 10,000 registered, ~1,000 daily active, ~100 online at peak |
| Speed | Search under 1 s (95th percentile); chat delivery under 2 s |
| Uptime | 99.5% per month |
| Mobile | Usable on slow 4G; first load under 3 s; installable as a PWA |
| Security | HTTPS only; OTP and request rate limits; short-lived JWT access tokens; ID files private and encrypted; admin actions logged; input validated on every API call |
| Privacy | DPDP Act 2023 consent at sign-up; account deletion removes personal data and ID images |
| Safety operations | ID checks and reports handled within 24 h |
| Backups | Nightly database backup to object storage, kept 7 days; restore tested before launch |
| Accessibility | WCAG 2.1 AA basics: contrast, labels, keyboard use |
| Cost | Hosting free; SMS paid per message (MSG91) |

## 5. Architecture

```
Phone browser (PWA)
   │  HTTPS
   ├──► GitHub Pages ─ static React website
   │
   └──► Oracle Cloud Always-Free VM (India region), Docker Compose
          ├─ Caddy (HTTPS, reverse proxy)
          ├─ API: Node.js + TypeScript + NestJS  (REST + Socket.IO chat)
          └─ PostgreSQL 16
                 │
                 ├──► Cloudflare R2 (private ID images, nightly DB backups)
                 └──► MSG91 (OTP SMS, plugged in before public launch)
```

### Stack

| Part | Choice |
|---|---|
| Backend | Node.js 24, TypeScript, NestJS |
| Database | PostgreSQL 16, Prisma (schema, migrations, queries) |
| Auth | Phone OTP → JWT access token (15 min) + refresh token (30 days, stored hashed, revocable) |
| Chat | Socket.IO in the API process |
| Files | Cloudflare R2 (S3-compatible), pre-signed upload and view links |
| Website | React, TypeScript, Vite, Tailwind CSS, PWA |
| Tests | Jest (unit), Supertest + real Postgres in Docker (API), Playwright (end-to-end) |
| CI/CD | GitHub Actions: lint, test, build, then deploy the API image to the VM and the website to GitHub Pages |

### Main data model

- `User`: phone, name, dob, gender, homeCity, languages, bio, photoKey, role (USER or ADMIN), verificationStatus (NONE, PENDING, APPROVED, REJECTED), idType, idNumberMasked, idImageKey, selfieKey, selfieEtag, selfiePose, notifyNewTravellers (default true; push for BR-18a only), bannedAt, deletedAt
- `City`: fixed list of Indian cities, with centre coordinates (lat, lng; optional) used for the nearby-destinations rule
- `Trip`: owner, sourceCity, destCity, dateFrom, dateTo, dateFlex (FIXED, WEEKENDS, ANYTIME), includeNearby (default true), mode, lookingFor, note, status (OPEN, CLOSED), trainNumber, trainName, trainDate, trainCoach (all four null or set together, from a checked ticket, BR-20f; never the PNR)
- `Swipe`: trip, target trip, action (LIKE, PASS)
- `Request` (a match): trip, fromUser, toUser, status (ACCEPTED, CANCELLED), phoneSharedByFrom, phoneSharedByTo
- `Message`: request, sender, body, createdAt
- `PlanItem`: owned by a match (request) or a group trip (trip), exactly one of the two; kind (CHECKLIST, ITINERARY), text, done, assigneeId (no foreign key; read as null once that person is no longer in the chat or group), day (1-30), time ("HH:MM"), note, author (who last wrote the text; their rows are deleted with their account)
- `Expense`: owned by a match (request) or a group trip (trip), exactly one of the two; payer (user; rows go only if the user row is hard-deleted, which real accounts never are), description (blank after the payer deletes their account), amountPaise (1 to 10,000,000), sharerIds (sorted, 1 to 6, no foreign key)
- `Settlement`: owned by a match or a group trip, exactly one of the two; fromUser (paid), toUser (received), createdBy (who marked it), amountPaise
- `AlbumPhoto`: owned by a match (request) or a group trip (trip), exactly one of the two (CHECK); uploader (user, cascade, so a user hard delete removes their photos); key (unique, under `albums/<uploaderId>/` in storage); etag (the stored file's ETag when it was confirmed; a changed file stops being shown). `Report` has an optional albumPhoto (set null when the photo is deleted)
- `Notification`: user, type (MATCH, MESSAGE, NEW_TRAVELLER), read, createdAt. MATCH and MESSAGE have a request. NEW_TRAVELLER has no request: it has tripId (the recipient's trip; used for the link and the one-push-per-day count) and targetTripId (the new trip). Both trip links are deleted with the trip.
- `Block`, `Report`, `OtpCode`, `RefreshToken`, `BannedPhone`, `AuditLog`

### Matching rule (deck)

A trip T is shown to the owner S of trip M when all of these hold:
1. Same destination city; the starting city may differ (founder decision 2026-12-24: Delhi → Manali matches Jaipur → Manali). Or a nearby destination (founder decision 2026-12-30): the two destination cities are within 50 km of each other, straight-line, and both trips have "Also show trips to places within 50 km" on (the default). Manali also meets Kullu and Kasol, not Shimla. The deck shows the same destination first, then nearby ones, and a nearby card says how far it is ("Kasol · 28 km from Manali").
2. T's date range overlaps M's.
3. T's looking-for allows S's gender, and M's looking-for allows T's owner's gender ("Other" matches only "Any").
4. Neither has blocked the other; the owner is not banned or deleted; T is open; T is not S's own trip.
5. S has not liked or skipped T from M.

A match needs both likes, both owners verified, and rules 1-4 true in both directions at the moment of the second like. Full design: `docs/swipe-matching-design.md`.

All rules are enforced in the API service layer and covered by tests.

## 6. Delivery plan

| Step | Content |
|---|---|
| 1 | Repository, Docker Compose, NestJS API, React website, CI |
| 2 | OTP login, JWT, profile, ID upload |
| 3 | Admin panel: ID queue, reports, bans, audit log |
| 4 | Trips: post, search with the matching rule |
| 5 | Requests, chat, phone sharing, in-app notifications |
| 6 | Block, report, legal pages, account deletion |
| 7 | End-to-end tests; deploy to Oracle VM and GitHub Pages |
| 8 | Before public launch (founders): MSG91 + DLT registration, name and domain, legal text review, grievance officer |

## 7. What the founders must provide

- Oracle Cloud account (India region), Cloudflare account (R2 storage), GitHub account: created by a founder with their own card. These cannot be created on your behalf.
- MSG91 account and DLT registration before public launch.
- RailRadar API key (BR-20f, free plan to start): sign up at railradar.in, create a key that starts with `rg_`, and add it as `RAILRADAR_API_KEY` on the `saathi-api` service in Render. Until then the ticket check is off.
- Final name, domain, and the legal text review.

## 8. Known limits and carry-overs (after review of steps 1–2)

- If the network drops after the server rotated a refresh token but before the browser saved the new one, the next refresh is treated as token reuse and all of that user's sessions end. Rare; accepted.
- After logout in one tab, other open tabs look logged in until their next request (up to 15 minutes).
- Step 3 must: check `idImageEtag` before giving an admin a view link for an ID image; check bans on `/auth/refresh` (or revoke all tokens on ban); treat a changed `photoEtag` on the same photo key as an identity change.
- Uploaded files that are rejected or never attached stay in storage until a cleanup job exists.
- Signed upload headers were verified on local MinIO only; confirm on Cloudflare R2 before launch.

### After review of steps 5–6

- `PHONE_HASH_SECRET` must be set in every environment and never changed: changing it silently lifts bans on deleted accounts.
- A ban written before the phone fingerprint existed, on an account that was later deleted, is not removed by unbanning that account; the number stays blocked until the row is removed by hand.
- Unbanning one account does not unban other accounts on the same number; the audit log links them (`sameNumberAs`).
- A user who was deleted before the fingerprint was added, and never logged in since, cannot be banned by number.
- An open chat socket can outlive its 15-minute access token until the next reconnect.
- The Privacy Policy says backups are kept up to 7 days; nightly backups must be live at deployment (step 8) before that text is true.
