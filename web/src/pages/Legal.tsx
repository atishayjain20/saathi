import type { ReactNode } from 'react'

// Square brackets mark facts the founders must fill in; the whole text needs a lawyer's review before launch.

function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <article className="leading-relaxed [&_a]:underline">
      <p role="note" className="mb-4 rounded-2xl border border-warn-line bg-warn-soft p-3 font-medium">Draft — needs legal review before launch</p>
      <h1 className="h1">{title}</h1>
      <p className="hint">Last updated: {updated}</p>
      <div className="mt-4 space-y-8">{children}</div>
    </article>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-xl font-bold">{title}</h2>
      {children}
    </section>
  )
}

const bullets = (items: string[]) => (
  <ul className="list-disc space-y-2 pl-5">
    {items.map((item) => <li key={item}>{item}</li>)}
  </ul>
)

export function Privacy() {
  return (
    <LegalPage title="Privacy Policy" updated="[Date]">
      <Section title="Who we are">
        <p>Saathi is run by [Company legal name], [Registered address]. In this policy "we" means [Company legal name]. Saathi helps solo travellers in India find each other and travel together.</p>
      </Section>
      <Section title="What we collect">
        {bullets([
          'Your mobile phone number, to log you in with a one-time code (OTP).',
          'Your profile: name, photo, date of birth, gender, home city, languages and a short bio, and if you add them, your travel style, interests, sleep habit, whether you smoke or drink, your answers to profile prompts and your Instagram username.',
          'Your ID: the type of ID, the masked ID number (for example XXXX-XXXX-1234) and a picture of the ID. We never store a full ID number. Upload only a masked Aadhaar, not a full one.',
          'A selfie you take live with your front camera when you verify your ID, and the hand pose we asked for. You cannot upload a photo from your gallery for this.',
          'Your trips, your likes and skips, your matches, and the messages you write in chats.',
          'The group trips you host, join or ask to join, and the messages you write in group chats.',
          'Your blocks, your reports about others, and reports about you.',
          'Ratings you give after a trip (1 to 5 stars and an optional comment), and ratings others give you.',
          'Trip photos you add to the album of a match or a group.',
          'Notifications we show you in the app.',
          'Your live location (latitude, longitude, accuracy and time), only while you choose to share it. We keep only the latest point, not a history.',
          'If you add a train ticket to a train trip: its train number, train name, journey date and your coach. You type the 10-digit PNR once; we send it to RailRadar, our railway data provider, to read these details, and we never store the PNR.',
        ])}
      </Section>
      <Section title="Why we collect it">
        {bullets([
          'To run Saathi: log you in, show your profile and trips to people who may travel with you, and let you chat after you match.',
          'Our admins use the selfie to check that the person who sent the ID is the person in the ID photo and your profile. We do not use software to match faces. A person looks at the selfie.',
          'To keep people safe: we check every ID by hand and review reports. Your age is shown to others, not your date of birth.',
          'To follow the law and to answer complaints.',
        ])}
        <p>We use your data only for these reasons.</p>
      </Section>
      <Section title="Who sees what">
        {bullets([
          'Other travellers who match your search can see your photo, name, age, gender, home city, languages, bio, travel style, interests, habits, prompt answers, whether you have linked Instagram, and trips. People you have blocked, and people who have blocked you, cannot.',
          'If your trip is open to everyone, anyone, including visitors who are not logged in, can see its destination, dates and travel mode with your first name and age, but not your photo or other profile details. Women-only and Men-only trips are shown only to logged-in members they match.',
          'If you, or a traveller you matched with, share your trip with a link (for example on WhatsApp), anyone with the link can see that trip with your photo, name, age, gender, home city, languages, bio, travel style, interests, habits, prompt answers and trip note, without logging in. Your phone number and Instagram username are never shown. The link stops working when the trip closes or ends, when the match ends, or when you tap Stop shared links in My trips. Saathi cannot remove screenshots or copies people have already made.',
          'Nobody is told when you like or skip them. You and another traveller are told only when you both like each other\'s trips. Chat messages are seen only by the two people in the chat.',
          'If a trip is a group trip, travellers who can see it are shown how many people are in the group and how many are women, men or other, but not who they are. The host sees the profile of everyone who asks to join. Members of a group see each other\'s profile and all of the group\'s messages, including those sent before they joined, while they are in the group. People who leave or are removed lose access to the group chat.',
          'Your phone number is shown to another person only when you choose to share it, and only to that person in that chat. You can stop sharing at any time. Numbers you have already seen cannot be taken back, so share with care. Phone sharing is not available in group chats.',
          'Your Instagram username is shown only to people you have matched with, in that chat, while the match is active. Your card shows only that you linked Instagram. You can remove the username from your profile at any time; people who already saw it may have noted it. It is not shown in group chats.',
          'Only our admins can see your ID image, ID number and selfie. They see the images through links that stop working after 60 seconds, and every view is written to a log.',
          'After a trip ends, you can rate the people you chatted with on it. Other travellers see only your average rating and how many ratings you have, and only once you have 3 or more. Nobody can see who rated you or what they gave. A rating counts only after both people have rated each other, or 14 days after the trip ends. Comments are read only by our team, and our team checks low ratings and can hide ratings that break our Terms.',
          'Our founders read reports. They can see the reported person\'s profile and the details you write in the report.',
          'Only the people in that match or group see your album photos, except people you have blocked or who have blocked you. If you leave a group, or your account is banned, your photos are hidden from it. You can delete your own photos at any time, and report a photo you see. If you report a photo, our founders can see that photo. Collages are made on your phone. Saathi does not publish them and does not keep them; you choose where to save or share them.',
          'When you share live location, only the people you chose see it: the other person in that chat, the current members of that group (except people you have blocked or who have blocked you), or anyone who has your family link. The family link page shows your first name and location only. Sharing ends at the time you chose, when you tap Stop, when the match ends, when you leave or are removed from the group, when the group ends, or when your account is banned or deleted. If you block your match, sharing with them ends. If you block (or are blocked by) someone in a group, your share continues for the rest of the group, but that person stops seeing it.',
          'Your emergency contacts are saved only on your phone. When you tap SOS, your phone puts your location into a message in your SMS or WhatsApp app, and you choose whether to send it. We do not receive your contacts or your SOS message.',
          'Travellers going on the same train on the same date see the train number and name on your trip. Your coach is shown only to a match on the same train, in that chat, never in groups. The PNR is never shown to anyone.',
          "Maps are shown with tiles from the OpenStreetMap Foundation, which receives the viewer's IP address and the map area shown. 'Open in Google Maps' opens Google Maps.",
        ])}
        <p>We do not sell your data. We share it only with service providers that host our systems and send SMS for us ([Hosting and SMS provider names], and Google for demo chats and Google Firebase Cloud Messaging for notifications), and when the law requires it.</p>
        <p>If you turn on notifications, we store a push address for that browser or device (a browser push URL with its keys, or a Google Firebase Cloud Messaging token in the Android app). Notifications are delivered by Google Firebase Cloud Messaging (Android app) or your browser's push service (Google, Mozilla, Apple or Microsoft). They show the other person's first name, or the group's destination and the sender's first name, but never message text, phone numbers or Instagram usernames. You can turn them off in Settings. The push address is deleted when you turn them off, log out on that device, or delete your account.</p>
        <p>Saathi also has a few clearly labelled demo profiles. If you message one, your messages and that profile's details are sent to Google's Gemini service to write the reply. Google's free tier may use this content to improve its products. Do not share personal details in demo chats.</p>
      </Section>
      <Section title="How long we keep it">
        <p>Your live location is hidden from others at once when sharing ends, and deleted shortly after. Backups are kept for up to 7 days.</p>
        <p>Your train details stay on that trip until you remove the ticket from it or delete your account, and then they are deleted.</p>
        <p>We keep your data while your account is active. Your ID image and selfie are kept while your account is active and are deleted when you delete your account.</p>
        <p>Deleting your account (Settings, then Delete account) removes your profile (including your interests, habits, prompt answers and Instagram username), photo, selfie, ID image and ID details, phone number and notifications. Your likes and skips are removed. Your chat messages and trip notes are blanked, and your open chats are closed for the other person. You leave every group. Groups you host end. Your group chat messages are blanked. Deleting your account deletes your album photos. Your trips are closed and your matches end. Comments in ratings you gave, and in ratings about you, are erased. The stars you gave stay in the other person's average, without your name.</p>
        <p>We keep reports made about or by you and the admin activity log, for safety and legal reasons, and a keyed fingerprint of your phone number, so a ban can still apply after you delete your account; numbers that were banned are kept as entered. Backups are kept for up to 7 days.</p>
        <p>If an account is banned, we keep a scrambled fingerprint of the ID type, the last 4 characters of the ID number and the date of birth, even after the account is deleted, to stop the banned person from signing up again.</p>
        <p>When you delete your account, we keep the same scrambled fingerprint for 90 days, so that an account banned for something it did before deletion cannot simply sign up again; after 90 days it is no longer used and is erased soon after.</p>
      </Section>
      <Section title="Your rights under the Digital Personal Data Protection Act, 2023">
        {bullets([
          'Access: ask us what personal data we hold about you.',
          'Correction: fix wrong or incomplete data. You can edit most of it yourself on the Profile page.',
          'Deletion: delete your account and data yourself in Settings, or ask us.',
          'Withdraw consent: you can stop using Saathi and delete your account at any time.',
          'Nominate another person to use your rights if you die or cannot act for yourself.',
          'Grievance: complain to us first. If we do not solve it, you can complain to the Data Protection Board of India.',
        ])}
      </Section>
      <Section title="Grievance officer">
        <p>[Grievance officer name and email]</p>
        <p>We will reply within [Response time, to be confirmed with counsel].</p>
      </Section>
      <Section title="Age">
        <p>Saathi is only for people aged 18 or older. If we learn that someone is younger, we will delete the account.</p>
      </Section>
      <Section title="Changes">
        <p>If we change this policy in a way that matters, we will tell you in the app before it applies.</p>
      </Section>
    </LegalPage>
  )
}

export function Terms() {
  return (
    <LegalPage title="Terms of Use" updated="[Date]">
      <Section title="Who can use Saathi">
        <p>You must be 18 or older. By signing up you confirm this and agree to these Terms and the Privacy Policy. Saathi is run by [Company legal name], [Registered address], and is free to use.</p>
      </Section>
      <Section title="Your account">
        {bullets([
          'Give true information, and use your own phone number, photo and ID. One person, one account.',
          'You can post trips and browse travellers without verification. To like a traveller, your ID must be verified. We check IDs by hand and aim to finish within 24 hours.',
          'Keep your phone secure. You are responsible for what happens in your account.',
        ])}
      </Section>
      <Section title="How to behave">
        {bullets([
          'Be respectful. No harassment, threats, hate, or sexual messages.',
          'Do not ask other people for money, OTPs, passwords or ID numbers.',
          'Do not use Saathi to sell things, advertise, or run a transport or ride-sharing business.',
          'Do not post false trips or pretend to be someone else.',
        ])}
      </Section>
      <Section title="Staying safe">
        <p>We verify IDs and review reports, but we cannot know everyone's intentions. Meeting someone is your choice and your responsibility. Meet in public places, tell family your plans, and never share money or OTPs. You can block anyone, and you can report anyone from a search result or a chat. We review reports within 24 hours.</p>
      </Section>
      <Section title="What we can do">
        <p>We can remove content, suspend or ban accounts that break these Terms or put others at risk. A banned phone number cannot sign up again. You can delete your account at any time in Settings.</p>
      </Section>
      <Section title="SOS and live location">
        <p>SOS and live location help you contact people you trust. Saathi does not watch them, does not contact the police or emergency services for you, and cannot promise that a message or location arrives. In an emergency, call 112.</p>
      </Section>
      <Section title="What we do not promise">
        <p>Saathi is provided as it is. We do not arrange travel, and we are not a party to any plan you make with another traveller. [Limitation of liability wording, to be written by counsel]</p>
      </Section>
      <Section title="Changes and contact">
        <p>If we change these Terms in a way that matters, we will tell you in the app before it applies. Questions: [Support email].</p>
      </Section>
      <Section title="Law">
        <p>Indian law applies to these Terms. Disputes go to the courts of [Governing law and city for disputes].</p>
      </Section>
    </LegalPage>
  )
}
