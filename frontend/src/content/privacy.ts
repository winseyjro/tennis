// The privacy notice's words (S18 R1.2, R1.3, R2.1 to R2.5). Kept apart from the markup so the copy can be reviewed in one
// place, and so frontend/test/content/privacy.test.ts can pin it to what the system stores.
//
// Where each claim comes from (checked in S18 task 1):
// - Cognito keeps the email, a password hash and an optional name: infrastructure/lib/constructs/UserAuth.ts.
// - Alert history lives 90 days: TTL_SECONDS in backend/src/adapters/dynamodb/notification-history/notificationHistoryMapper.ts.
// - Logs (Lambda and API access, which includes the IP address) keep one month: TennisFunction.ts, PreferencesApi.ts.
// - Raw support emails keep 30 days: INBOUND_RETENTION_DAYS in infrastructure/lib/constructs/SupportInbox.ts.
// - The browser keeps the Cognito token in localStorage and sets no cookies: amazon-cognito-identity-js defaults.
// - Backups of alert choices: DynamoDB point-in-time recovery on UserPreferences only (DataTables.ts, no
//   recoveryPeriodInDays set, so DynamoDB's 35-day default). No other backup exists. Confirmed in S18 task 7.1 (R4.4);
//   docs/development/ACCOUNT_DELETION.md lists the periods.
// There is no personal name here by decision (S18 gate 1, Q1): the service is "CourtPing" and help@courtping.net.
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
        "Your password, which is never seen by CourtPing. Amazon Cognito keeps only a scrambled version of it.",
        "Your alert choices: which courts, days and times, and whether alerts are on or paused.",
        "A record of the alerts we emailed you: when, which slots, and whether the email was delivered.",
        "Anything you write to help@courtping.net.",
        "Your IP address, in our server logs, for one month.",
      ],
    },
    {
      heading: "Why we keep it",
      paragraphs: [
        "We use it to email you when a court opens at a time you chose, and to answer your questions. That is the service you signed up for, and it is our lawful basis (UK GDPR Article 6(1)(b)). We keep your support emails because answering them is a legitimate interest (Article 6(1)(f)). We send no marketing, show no adverts and don't profile you.",
      ],
    },
    {
      heading: "Who else holds it",
      items: [
        "Amazon Web Services hosts CourtPing in London (eu-west-2): sign-in, the database and the email sending. It handles your data only to run the service.",
        "Emails to help@courtping.net are passed to the owner's mailbox, which is a Google Gmail account.",
        'We don\'t sell your data or share it with anyone else. The "Buy me a coffee" link goes to another site with its own policy.',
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
        "Backups of your alert choices can last up to 35 days after deletion.",
      ],
    },
    {
      heading: "Your rights",
      paragraphs: [
        "You can ask to see your data, correct it, delete it, restrict or object to its use, or have a copy you can move. Email help@courtping.net. We reply within one month. To delete your account, email from the address you signed up with. If you're unhappy with how we handle your data, you can complain to the Information Commissioner's Office at ico.org.uk/make-a-complaint or on 0303 123 1113.",
      ],
    },
    {
      heading: "Changes",
      paragraphs: ["When this notice changes, the date at the top changes too."],
    },
  ],
};
