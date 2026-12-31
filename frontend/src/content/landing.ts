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
const CLUBSPARK_CHECKED: string = "2026-12-30";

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
  // S12: the user gave these five areas on 2026-12-30; nobody has checked them against the live pages yet. Each
  // source is the court's LTA Play page from the catalogue, which is where to check them.
  {
    id: "brockwell-park-tennis",
    name: "Brockwell Park Tennis",
    area: "Herne Hill",
    source: "https://www.lta.org.uk/play/book-a-tennis-court/courts/brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/",
    checked: CLUBSPARK_CHECKED,
  },
  {
    id: "clapham-common-tennis",
    name: "Clapham Common Tennis",
    area: "Clapham",
    source: "https://www.lta.org.uk/play/book-a-tennis-court/courts/clapham-common_2fb20762-62d1-4fc7-961c-f4404d4d1ae8/",
    checked: CLUBSPARK_CHECKED,
  },
  {
    id: "finsbury-park-tennis",
    name: "Finsbury Park Tennis",
    area: "Finsbury Park",
    source: "https://www.lta.org.uk/play/book-a-tennis-court/courts/finsbury-park_422ffc17-2283-483d-8ec3-65f7fda31a05/",
    checked: CLUBSPARK_CHECKED,
  },
  {
    id: "victoria-park-tennis",
    name: "Victoria Park Tennis",
    area: "Hackney",
    source:
      "https://www.lta.org.uk/play/book-a-tennis-court/courts/victoria-park-tennis-courts_ad10232d-557e-49d8-a9fe-33cfa275be15/",
    checked: CLUBSPARK_CHECKED,
  },
  {
    id: "wimbledon-park-tennis",
    name: "Wimbledon Park Tennis",
    area: "Wimbledon",
    source: "https://www.lta.org.uk/play/book-a-tennis-court/courts/wimbledon-park_b1a2dc34-d3b5-4b01-930e-bbd9c40b2464/",
    checked: CLUBSPARK_CHECKED,
  },
];

export const LANDING: LandingContent = {
  title: "CourtPing · London tennis court alerts",
  description:
    "Free email alerts when a tennis court opens up at Better and ClubSpark courts across London. Pick your times; we watch the bookings.",
  promise: "Get an email the moment a London court opens up",
  lede: "Pick your courts and times. CourtPing watches the Better and ClubSpark bookings and emails you when a court comes free.",
  steps: [
    { title: "Pick your courts", text: "Choose any of the London courts we watch." },
    { title: "Pick your times", text: "Say which days and hours suit you, such as weekday evenings." },
    {
      title: "Book from the email",
      text: "When a court opens up at one of your times, we email you a link to book it on Better or ClubSpark.",
    },
  ],
  courtsIntro: "CourtPing watches these courts, booked through Better or ClubSpark.",
  courts: COURTS,
  sampleAlert: {
    subject: "2 tennis courts available",
    intro: "We found 2 slots that match your alerts:",
    courtName: (COURTS[1] as LandingCourt).name,
    slots: [{ when: "Sat 4 Jul, 19:00" }, { when: "Sat 4 Jul, 20:00" }],
    bookLabel: "Book on Better",
  },
  faq: [
    {
      question: "Is it free?",
      answer: "Yes. CourtPing costs nothing to use. You pay only for a court you book, on Better or ClubSpark.",
      source: ".kiro/specs/10-frontend-app/requirements.md#requirement-20-landing-page-and-link-previews",
      checked: CHECKED,
    },
    {
      question: "Does it book for me?",
      answer: "No. The email links to the court on Better or ClubSpark, and you book it there yourself.",
      source: "SPEC.md#non-goals-out-of-scope",
      checked: CHECKED,
    },
    {
      question: "Is it run by Better or ClubSpark?",
      answer:
        "No. CourtPing is independent and isn't affiliated with Better, GLL, ClubSpark, the LTA or any council. Courts are still booked on Better or ClubSpark.",
      source: ".kiro/specs/10-frontend-app/requirements.md#requirement-20-landing-page-and-link-previews",
      checked: CHECKED,
    },
    {
      question: "When do new slots appear?",
      answer:
        "Better releases the next day's slots at 10pm, and courts also come free when someone cancels. CourtPing checks every 15 minutes from 7am to midnight, and more often just after 10pm.",
      source: "infrastructure/lib/constructs/NotificationEngine.ts",
      checked: CHECKED,
    },
  ],
};
