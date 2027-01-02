// The Landing_Page's words (S10 R20.1, R20.6 to R20.8). Kept apart from the markup so the copy can be reviewed and
// changed in one place, and so frontend/test/content/landing.drift.test.ts can check it against what it describes.
//
// Every fact records where it came from (`source`: an https URL or a path in this repository) and when it was last
// checked (`checked`, YYYY-MM-DD). The court list must name exactly the courts the backend polls
// (backend/src/domain/courts/courts.ts), in its order; it gives each court's name and area only (design Q-SEO3).
// No prices anywhere: they go stale (R20.6).

export interface Sourced {
  readonly source: string;
  readonly checked: string;
}

export interface LandingCourt extends Sourced {
  /** The catalogue's court ID. */
  readonly id: string;
  /** The catalogue's display name. */
  readonly name: string;
  /** Where the court is, as a player would say it. */
  readonly area: string;
}

export interface LandingFaq extends Sourced {
  readonly question: string;
  readonly answer: string;
}

export interface LandingStep {
  readonly title: string;
  readonly text: string;
}

export interface SampleSlot {
  /** As the app writes a date and time: "Sat 4 Jul, 19:00". */
  readonly when: string;
}

/** The sample alert card: made-up times at a real court, so it reads like the email without promising a slot. */
export interface SampleAlert {
  readonly subject: string;
  readonly intro: string;
  readonly courtName: string;
  readonly slots: readonly SampleSlot[];
  readonly bookLabel: string;
}

export interface LandingContent {
  /** The document title, at most 60 characters (R20.8). */
  readonly title: string;
  /** The meta description, 70 to 155 characters (R20.8). */
  readonly description: string;
  /** The <h1> (R20.1). */
  readonly promise: string;
  /** The line under the <h1>. */
  readonly lede: string;
  readonly steps: readonly LandingStep[];
  readonly courtsIntro: string;
  readonly courts: readonly LandingCourt[];
  readonly sampleAlert: SampleAlert;
  readonly faq: readonly LandingFaq[];
}

const CHECKED: string = "2026-12-29";

const COURTS: readonly LandingCourt[] = [
  {
    id: "highbury-tennis",
    name: "Highbury Fields Tennis",
    area: "Highbury Fields, Highbury Place",
    source: "https://www.better.org.uk/leisure-centre/london/islington/islington-parks/3046-islington-parks",
    checked: CHECKED,
  },
  {
    id: "tennis-court-outdoor",
    name: "Islington Outdoor Tennis",
    area: "Islington Tennis Centre, Market Road",
    source: "https://www.better.org.uk/leisure-centre/london/islington/islingtontc",
    checked: CHECKED,
  },
  {
    id: "tufnell-park-tennis",
    name: "Tufnell Park Tennis",
    area: "Tufnell Park Playing Fields, Campdale Road",
    source: "https://www.better.org.uk/leisure-centre/london/islington/islington-parks/3041-islington-parks",
    checked: CHECKED,
  },
  {
    id: "islington-indoor-tennis",
    name: "Islington Indoor Tennis",
    area: "Islington Tennis Centre, Market Road",
    source: ".kiro/specs/17-court-finder/design.md",
    checked: CHECKED,
  },
  {
    id: "lee-valley-indoor-tennis",
    name: "Lee Valley Indoor Tennis",
    area: "Lee Valley Hockey and Tennis Centre, Waltham Forest",
    source: ".kiro/specs/17-court-finder/design.md",
    checked: CHECKED,
  },
  {
    id: "rosemary-gardens-tennis",
    name: "Rosemary Gardens Tennis",
    area: "Rosemary Gardens, Islington",
    source: ".kiro/specs/17-court-finder/design.md",
    checked: CHECKED,
  },
  {
    id: "gunnersbury-park-tennis",
    name: "Gunnersbury Park Tennis",
    area: "Gunnersbury Park Sports Hub, Hounslow",
    source: ".kiro/specs/17-court-finder/design.md",
    checked: CHECKED,
  },
  {
    id: "lee-valley-outdoor-tennis",
    name: "Lee Valley Outdoor Tennis",
    area: "Lee Valley Hockey and Tennis Centre, Waltham Forest",
    source: ".kiro/specs/17-court-finder/design.md",
    checked: CHECKED,
  },
  {
    id: "whitton-tennis",
    name: "Whitton Tennis",
    area: "Whitton Sports and Fitness Centre, Richmond upon Thames",
    source: ".kiro/specs/17-court-finder/design.md",
    checked: CHECKED,
  },
  {
    id: "haggerston-tennis",
    name: "Haggerston Tennis",
    area: "Haggerston, Hackney",
    source: ".kiro/specs/17-court-finder/design.md",
    checked: CHECKED,
  },
  // The five ClubSpark courts are withheld; see the "Withheld" note in backend/src/domain/courts/courts.ts.
];

export const LANDING: LandingContent = {
  title: "CourtPing · London tennis court alerts",
  description:
    "Free email alerts when a tennis court opens up across London. Pick your times; we watch the bookings.",
  promise: "Get an email the moment a London court opens up",
  lede: "Pick your courts and times. CourtPing watches the bookings and emails you when a court comes free.",
  steps: [
    { title: "Pick your courts", text: "Choose any of the London courts we watch." },
    { title: "Pick your times", text: "Say which days and hours suit you, such as weekday evenings." },
    {
      title: "Book from the email",
      text: "When a court opens up at one of your times, we email you a link to book it.",
    },
  ],
  courtsIntro: "CourtPing watches these courts.",
  courts: COURTS,
  sampleAlert: {
    subject: "2 tennis courts available",
    intro: "We found 2 slots that match your alerts:",
    courtName: (COURTS[1] as LandingCourt).name,
    slots: [{ when: "Sat 4 Jul, 19:00" }, { when: "Sat 4 Jul, 20:00" }],
    bookLabel: "Book now",
  },
  faq: [
    {
      question: "Is it free?",
      answer: "Yes. CourtPing costs nothing to use. You pay only for a court you book.",
      source: ".kiro/specs/10-frontend-app/requirements.md#requirement-20-landing-page-and-link-previews",
      checked: CHECKED,
    },
    {
      question: "Does it book for me?",
      answer: "No. The email links to the court's booking page, and you book it there yourself.",
      source: "SPEC.md#non-goals-out-of-scope",
      checked: CHECKED,
    },
    {
      question: "I can't see my court?",
      answer: "More courts are coming soon. Register your interest by emailing help@courtping.net.",
      source: ".kiro/specs/15-buy-me-a-coffee/requirements.md#requirement-7-public-copy-names-no-provider",
      checked: "2026-12-31",
    },
    {
      question: "When do new slots appear?",
      answer:
        "A new day of slots usually opens at about 10pm, and slots also come free when someone cancels. CourtPing checks every 15 minutes from 7am to midnight, with extra checks just after 10pm.",
      source: "infrastructure/lib/constructs/NotificationEngine.ts",
      checked: "2027-01-02",
    },
    {
      question: "How far ahead does CourtPing look?",
      answer:
        "CourtPing looks up to 5 days ahead, and adds the 6th day from about 10pm. Members can book 2 days earlier than that at some courts, and CourtPing can't see those days.",
      source: "backend/src/domain/courts/courts.ts",
      checked: "2027-01-02",
    },
  ],
};
