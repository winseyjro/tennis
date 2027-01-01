// The Landing_Page at / (S10 R20.1, R20.2, R20.6 to R20.10). Every word comes from content/landing.ts. It reads no
// API data, so a Visitor causes no request (R20.2, R30.3); the footer comes from PublicLayout.
//
// Sections, in R20.1's order: the hero (product name, the promise as the one <h1>, both links), then How it works,
// Courts we watch, the sample alert and the FAQ, each a <section> named by its <h2>. The sample alert is HTML, not an
// image, and there is no Better or GLL logo anywhere (R20.9).
import type { ReactElement, ReactNode } from "react";
import { Link } from "react-aria-components";
import { LANDING, type LandingCourt, type LandingFaq, type LandingStep, type SampleSlot } from "../../content/landing";
import { useIsSmUp } from "../../ui/useIsSmUp";
import { jsonLdText, SOFTWARE_APPLICATION, WEBSITE } from "./structuredData";

// Links on the grass hero: the default grass focus ring would vanish against it, so these draw theirs in on-grass.
const HERO_LINK: string =
  "inline-flex min-h-11 items-center justify-center rounded-control px-5 font-semibold " +
  "focus-visible:outline-on-grass data-[focus-visible]:outline-on-grass";

export function LandingPage(): ReactElement {
  return (
    <div className="flex flex-col gap-12">
      <Hero />
      <Section id="how-it-works" title="How it works">
        <ol className="grid gap-4 sm:grid-cols-3">
          {LANDING.steps.map((step: LandingStep, i: number) => (
            <li key={step.title} className="flex gap-3 rounded-card border border-line bg-surface p-4">
              <span
                aria-hidden="true"
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-ball font-bold text-on-ball"
              >
                {i + 1}
              </span>
              <div>
                <p className="font-semibold">{step.title}</p>
                <p className="mt-1 text-ink-muted">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </Section>
      <Section id="courts" title="Courts we watch">
        <p className="text-ink-muted">{LANDING.courtsIntro}</p>
        <CourtList />
      </Section>
      <Section id="sample-alert" title="What an alert looks like">
        <SampleAlertCard />
      </Section>
      <Section id="questions" title="Questions">
        <div className="flex flex-col gap-5">
          {LANDING.faq.map((entry: LandingFaq) => (
            <div key={entry.question}>
              <h3 className="font-semibold">{entry.question}</h3>
              <p className="mt-1 text-ink-muted">{entry.answer}</p>
            </div>
          ))}
        </div>
      </Section>
      {/* Data blocks, not scripts: the CSP's script-src doesn't apply to them (design "Technical SEO"). */}
      <script type="application/ld+json">{jsonLdText(WEBSITE)}</script>
      <script type="application/ld+json">{jsonLdText(SOFTWARE_APPLICATION)}</script>
    </div>
  );
}

/** Courts shown before the toggle on phones. */
const PHONE_COURTS = 3;

function CourtItems({ courts }: { courts: readonly LandingCourt[] }): ReactElement {
  return (
    <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {courts.map((court: LandingCourt) => (
        <li key={court.id}>
          <span className="font-semibold">{court.name}</span>
          <span className="block text-sm text-ink-muted">{court.area}</span>
        </li>
      ))}
    </ul>
  );
}

// A compact list with no card chrome and no inner scroll box, so the section stays a few short lines as the catalogue
// grows. From `sm` up it is one list in two or three columns. On phones the first few show and the rest sit in a native
// <details>. Every court is in the DOM either way, so the prerendered HTML (which uses the wide layout) names them all.
function CourtList(): ReactElement {
  const smUp: boolean = useIsSmUp();
  const courts: readonly LandingCourt[] = LANDING.courts;
  if (smUp || courts.length <= PHONE_COURTS) {
    return (
      <div className="mt-4">
        <CourtItems courts={courts} />
      </div>
    );
  }
  return (
    <div className="mt-4 flex flex-col gap-3">
      <CourtItems courts={courts.slice(0, PHONE_COURTS)} />
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-grass group-open:hidden">
          Show all {courts.length} courts
        </summary>
        <div className="pt-1">
          <CourtItems courts={courts.slice(PHONE_COURTS)} />
        </div>
      </details>
    </div>
  );
}

function Hero(): ReactElement {
  return (
    <div className="relative overflow-hidden rounded-card bg-grass px-6 py-10 text-on-grass sm:px-10 sm:py-14">
      {/* Chalk court lines, drawn in CSS. Landscape on phones (tramlines along top and bottom, net vertical), portrait from sm up (tramlines down the sides, centre line horizontal). Swapped after the user saw each orientation on a real device. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-4 rounded-sm border-2 border-on-grass/25">
        <div className="absolute inset-x-0 inset-y-[12%] border-y-2 border-on-grass/25 sm:inset-x-[12%] sm:inset-y-0 sm:border-y-0 sm:border-x-2" />
        <div className="absolute inset-y-[12%] left-1/2 border-l-2 border-on-grass/25 sm:inset-y-auto sm:left-[12%] sm:right-[12%] sm:top-1/2 sm:border-l-0 sm:border-t-2" />
      </div>
      <div className="relative flex max-w-prose flex-col items-start gap-4">
        <p className="font-semibold tracking-wide">CourtPing</p>
        <h1 className="text-hero font-bold">{LANDING.promise}</h1>
        <p className="text-lg">{LANDING.lede}</p>
        <div className="mt-2 flex flex-wrap gap-3">
          <Link href="/sign-up" className={`${HERO_LINK} bg-ball text-on-ball hover:opacity-90`}>
            Create free account
          </Link>
          <Link href="/sign-in" className={`${HERO_LINK} border-2 border-on-grass text-on-grass hover:bg-on-grass/10`}>
            Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }): ReactElement {
  const headingId: string = `${id}-heading`;
  return (
    <section id={id} aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-4 text-2xl font-bold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function SampleAlertCard(): ReactElement {
  const alert = LANDING.sampleAlert;
  return (
    <div className="max-w-md rounded-card border border-line bg-surface p-5 shadow-float">
      <p className="text-sm text-ink-muted">From CourtPing</p>
      <p className="mt-1 font-semibold">{alert.subject}</p>
      <p className="mt-3 text-ink-muted">{alert.intro}</p>
      <p className="mt-3 font-semibold">{alert.courtName}</p>
      <ul className="mt-2 flex flex-col gap-2">
        {alert.slots.map((slot: SampleSlot) => (
          <li key={slot.when} className="flex items-center justify-between gap-3 rounded-control bg-canvas px-3 py-2">
            <span>{slot.when}</span>{" "}
            {/* Looks like the email's button but isn't a link: it's a picture of an email, built in HTML. */}
            <span className="rounded-control bg-grass px-3 py-1 text-sm font-semibold text-on-grass">
              {alert.bookLabel}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
