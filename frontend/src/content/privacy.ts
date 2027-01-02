// The privacy notice's words (S18 R1.2, R1.3, R2.1 to R2.5). Kept apart from the markup so the copy can be reviewed in one
// place, and so frontend/test/content/privacy.test.ts can pin it to what the system stores.
//
// Where each claim comes from (checked in S18 task 1):
// - Cognito keeps the email, a password hash and an optional name: infrastructure/lib/constructs/UserAuth.ts.
// - Alert history lives 90 days: TTL_SECONDS in backend/src/adapters/dynamodb/notification-history/notificationHistoryMapper.ts.
// - Logs (Lambda and API access, which includes the IP address) keep one month: TennisFunction.ts, PreferencesApi.ts.
// - Raw support emails keep 30 days: INBOUND_RETENTION_DAYS in infrastructure/lib/constructs/SupportInbox.ts.
// - The browser keeps the Cognito token in localStorage and sets no cookies: amazon-cognito-identity-js defaults.
// - Backups of alert choices (DynamoDB point-in-time recovery, 35 days) exist but the notice doesn't mention them, by
//   the owner's choice after the dev review; docs/development/ACCOUNT_DELETION.md still lists the periods.
// By the owner's choice (S18 gate 1 Q1, and the dev review): no personal name, no hosting provider, no lawful-basis
// wording, no ICO complaint line and no "Changes" section. The service is "CourtPing" and help@courtping.net.
// Features don't import each other (FRONTEND.md section 3), so this module holds its own copy of the support address;
// a test pins it equal to the footer's.
export const SUPPORT_ADDRESS: string = "help@courtping.net";

export interface PrivacySection {
  readonly heading: string;
  readonly paragraphs?: readonly string[];
  readonly items?: readonly string[];
}

export interface PrivacyNotice {
  readonly title: string;
  /** YYYY-MM-DD. Change it whenever the text changes (R1.3). */
  readonly updated: string;
  readonly sections: readonly PrivacySection[];
}

export const PRIVACY: PrivacyNotice = {
  title: "Privacy notice",
  updated: "2027-01-02",
  sections: [
    {
      heading: "Who runs CourtPing",
      paragraphs: [
        "CourtPing is an independent service and isn't affiliated with any court operator. For anything in this notice, email help@courtping.net.",
      ],
    },
    {
      heading: "What we keep",
      items: [
        "Your email address and, if you gave one, your first name.",
        "A hash of your password, never the password itself. A hash is a one-way code: it can check your password when you sign in, but it can't be turned back into your password.",
        "Your alert choices: which courts, days and times, and whether alerts are on or paused.",
        "A record of the alerts we emailed you: when, which slots, and whether the email was delivered.",
        "Anything you write to help@courtping.net.",
        "Your IP address, in our server logs, for one month.",
      ],
    },
    {
      heading: "Why we keep it",
      paragraphs: [
        "We use it to email you when a court opens at a time you chose, and to answer your questions. We send no marketing, show no adverts and don't profile you.",
      ],
    },
    {
      heading: "Cookies and storage",
      paragraphs: [
        "Your browser keeps a sign-in token so you stay signed in. That is all. CourtPing sets no advertising or analytics cookies and runs no analytics.",
      ],
    },
    {
      heading: "How long we keep it",
      items: [
        "Your account and alert choices: until you ask us to delete them.",
        "The record of alerts we emailed you: 90 days.",
        "Logs: one month.",
        "Raw support emails: 30 days. The forwarded copy stays in the owner's mailbox until it is deleted.",
      ],
    },
    {
      heading: "Your rights",
      paragraphs: [
        "You can ask to see your data, correct it, delete it, restrict or object to its use, or have a copy you can move. Email help@courtping.net. We reply within one month. To delete your account, email from the address you signed up with.",
      ],
    },
  ],
};
