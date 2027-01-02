// The privacy notice screen at /privacy (S18 R1.1 to R1.5). It only renders PRIVACY from content/privacy.ts: one <h1>,
// the "Last updated" date, then each section as an <h2> with its paragraphs and list. It makes no API call and loads
// nothing third-party (R1.5), so it needs no Auth_Service or Http_Api.
import type { ReactElement } from "react";
import { PRIVACY, type PrivacySection } from "../../content/privacy";

const MONTHS: readonly string[] = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2027-01-02" as "2 January 2027". Built by hand, not with Intl, so the prerendered and hydrated text always match. */
function readableDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? ""} ${year}`;
}

function Section({ section }: { readonly section: PrivacySection }): ReactElement {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-bold">{section.heading}</h2>
      {section.paragraphs?.map((text: string) => (
        <p key={text}>{text}</p>
      ))}
      {section.items !== undefined && (
        <ul className="list-disc space-y-1 pl-6">
          {section.items.map((text: string) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PrivacyPage(): ReactElement {
  return (
    <div className="flex max-w-prose flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">{PRIVACY.title}</h1>
        <p className="text-sm text-ink-muted">Last updated: {readableDate(PRIVACY.updated)}</p>
      </div>
      {PRIVACY.sections.map((section: PrivacySection) => (
        <Section key={section.heading} section={section} />
      ))}
    </div>
  );
}
