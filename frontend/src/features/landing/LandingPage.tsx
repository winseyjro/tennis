// The Landing_Page at / (S10 R20.1, R20.2, R20.6 to R20.10). Every word comes from content/landing.ts. It reads no
// API data, so a Visitor causes no request (R20.2, R30.3); the footer comes from PublicLayout.
//
// Sections, in R20.1's order: the hero (product name, the promise as the one <h1>, both links), then How it works,
// Courts we watch, the sample alert and the FAQ, each a <section> named by its <h2>. The sample alert is HTML, not an
// image, and there is no Better or GLL logo anywhere (R20.9).
import type { ReactElement, ReactNode } from "react";
import { Link } from "react-aria-components";
import { LANDING, type LandingCourt, type LandingFaq, type LandingStep, type SampleSlot } from "../../content/landing";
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
        <ul className="mt-4 grid gap-4 sm:grid-cols-3">
          {LANDING.courts.map((court: LandingCourt) => (
            <li key={court.id} className="rounded-card border border-line bg-surface p-4">
              <h3 className="font-semibold">{court.name}</h3>
              <p className="mt-1 text-ink-muted">{court.area}</p>
            </li>
          ))}
        </ul>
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

function Hero(): ReactElement {
  return (
    <div className="relative overflow-hidden rounded-card bg-grass px-6 py-10 text-on-grass sm:px-10 sm:py-14">
      {/* Chalk court lines, drawn in CSS: a baseline box with a centre service line. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-4 rounded-sm border-2 border-on-grass/25">
        <div className="absolute inset-x-[12%] inset-y-0 border-x-2 border-on-grass/25" />
        <div className="absolute inset-x-[12%] top-1/2 border-t-2 border-on-grass/25" />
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
