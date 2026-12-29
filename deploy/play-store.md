# Google Play: first release checklist

Package name: `com.saathi.app` (founder decision, 2026-12-29; it can never change after the first upload).
Account: personal developer account. New personal accounts must run a **closed test with at least 12 testers, opted in for 14 days in a row**, before they can apply for production.

## 1. Before the upload (founder)

1. Create the Play Console account (one-time fee, identity check).
2. Fill the gaps in the Privacy Policy and Terms (`web/src/pages/Legal.tsx`). Play checks that the policy URL works and names who runs the app. Replace at least:
   - `[Company legal name]` and `[Registered address]` (for a personal account: your own name and address),
   - `[Grievance officer name and email]`,
   - `[Hosting and SMS provider names]` (Render, Neon, Backblaze, MSG91),
   - `[Date]`, and remove the "Draft" banner once a lawyer has read it.
3. Create the upload keystore and build the AAB (steps in `deploy/README.md`, "Android app (Capacitor)"). Back up the keystore file and both passwords in two safe places.
4. Set the review login in Render (`REVIEW_LOGIN_PHONE`, `REVIEW_LOGIN_CODE`). Approve that account's ID once so reviewers can like and chat.

## 2. Store listing (draft text)

- **App name:** Saathi (can change any time)
- **Short description (max 80):** Find a verified travel companion going to the same place, on the same dates.
- **Full description:**
  > Travelling solo in India? Saathi helps you find a companion going to the same destination on overlapping dates.
  >
  > - Post your trip: where, when, and who you would like to travel with.
  > - See travellers going to the same place and like the ones you would travel with.
  > - When you both like each other's trips, you match and can chat.
  > - Every traveller who can like others has a hand-checked ID.
  > - Share your phone number only when you choose, and stop sharing any time.
  > - Block or report anyone in one tap. We review reports within 24 hours.
  >
  > Saathi is free and only for people aged 18 or older.
- **Category:** Travel & Local
- **Contact email:** (founder's support email)
- **Privacy policy URL:** https://atishayjain20.github.io/saathi/privacy
- **Graphics:** app icon 512×512 (`web/public/icon-512.png`), feature graphic 1024×500, at least 2 phone screenshots.

## 3. App content forms (suggested answers; check each against the app before submitting)

**App access:** some features need a login. Give the review phone number and its fixed code from Render, plus: "Log in with this number and code. The account is ID-verified, so you can post a trip, like demo travellers and chat."

**Ads:** No ads.

**Content rating questionnaire:** category "Social / communication". Users can talk to each other (yes), users can share their location (yes: live location with a match, a group or a family link, only when they start it), users can share personal info with each other (yes: phone number, by choice, and an Instagram username, shown only to matches). No violence, sex, gambling, drugs.

**Target audience:** 18 and older only.

**News app:** No. **Government app:** No. **Financial features:** None. **Health:** None.

**Data safety** (data is encrypted in transit: yes; users can ask for deletion: yes, Settings → Delete account):

| Data type (Play name) | Collected | Shared with third parties | Purpose | Optional? |
|---|---|---|---|---|
| Phone number | Yes | No (SMS provider is a service provider, not "sharing") | Account management, app functionality | Required |
| Name | Yes | No | App functionality | Required |
| Date of birth (Personal info → Other) | Yes | No | Account management (18+ check) | Required |
| Gender (Personal info → Other) | Yes | No | App functionality (matching) | Required |
| Photos | Yes | No | App functionality (profile photo); fraud prevention (live selfie for ID checks, seen only by admins) | Optional (the selfie is required to like others) |
| Personal info → User IDs: Instagram username | Yes | No | App functionality (shown only to matches) | Optional |
| Personal info → Other info: travel style, interests, sleep, smoking and drinking habits | Yes | No | App functionality (shown on the profile, orders the deck) | Optional |
| Other info: ID type, masked ID number, ID image | Yes | No | Fraud prevention, security | Required to like others |
| Messages (in-app messages) | Yes | No* | App functionality | Optional |
| Other user-generated content (trips, group trip membership, bio, profile prompt answers, reports, trip ratings and rating comments) | Yes | No | App functionality, safety | Optional |
| App interactions (likes, skips) | Yes | No | App functionality | Optional |
| Location: precise and approximate (live location sharing) | Yes | No (the user starts sharing and picks who sees it) | App functionality | Optional |
| Device or other IDs (push token or browser push address) | Yes | No (Firebase Cloud Messaging is a service provider) | App functionality (notifications) | Optional (only after the user turns on notifications) |

Group chat messages are collected and not shared (they never go to Gemini).

The Data safety form must be updated with the first AAB that contains the profile details and Instagram username (the two Personal info rows above, the profile prompt answers, and the content rating line).

\* Messages sent to demo profiles go to Google Gemini to write the reply. Google's free tier may use them to improve its products, which counts as **sharing** under Play's rules. Mark "Messages → Shared" (purpose: app functionality) to be safe.

Emergency contacts and the SOS location stay on the phone and never reach Saathi, so "Contacts" stays unticked.

No contacts, financial info, health, web history or advertising IDs are collected.

**Account deletion URL:** Play asks for a web page where people can ask for deletion. Use https://atishayjain20.github.io/saathi/privacy (section "How long we keep it" explains Settings → Delete account) once the grievance email is filled in, so people without the app can write to it.

## 4. Closed test (14 days)

1. Play Console → Testing → Closed testing → create a track, upload the AAB.
2. Add at least 12 testers (Google accounts; an email list or a Google Group). More than 12 is safer: if one drops out, the 14 days can restart.
3. Testers open the opt-in link, install from Play, and should open the app a few times over the 14 days.
4. After 14 days, apply for production access and answer Google's questions about the test.

## 5. Risks for review

- **Demo profiles chat through AI without saying so up front.** They are labelled "(Demo)" and admit they are a demo profile when asked again, and the Privacy Policy explains the AI. Play's AI-generated content policy also expects a way to report offensive AI replies: the chat's existing Report button covers it.
- **ID upload (Aadhaar).** Make sure the Data safety form lists it, and the policy says only masked Aadhaar should be uploaded.
- **Foreground service declaration** (App content, needed for targetSdk 34+): type `location`, use case "User-initiated location sharing". Description: "The user taps Share live location in a chat, group or Settings, chooses 1, 4 or 8 hours, and Saathi sends their location to the people they chose until the time ends or they tap Stop in the app or notification." Impact if interrupted: "The chosen people stop receiving updates and see the time of the last update; the user can start again." Video: tap Share, choose a duration, disclosure, permission prompt, notification, Stop. Submit it, the Data safety change and the content rating change with the first AAB that contains live location, on any track.
- **No background location declaration** is needed: the app never asks for `ACCESS_BACKGROUND_LOCATION`. If a reviewer calls 8 hours "equivalent to background", drop the choices to 1 and 4 hours.
- **Live location is off by default** (`LIVE_LOCATION_ENABLED=false` in Render). Turn it on for the closed test after the forms are submitted.
- **Camera permission** is used only for the live selfie in ID verification (front camera, no gallery). It is asked when the user taps Start camera. No Play permission form is needed; mention the selfie in the Data safety "Photos" row with the first AAB that has it.
- **Notification permission** is asked only after the user taps "Turn on", never at app start. No Play permission form is needed for it.
- **Release build needs `google-services.json`** (see `deploy/README.md`, Push notifications).
- **Every web change needs a new AAB** with a higher `versionCode`: the app does not update itself.
