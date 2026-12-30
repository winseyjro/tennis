// The Landing_Page's JSON-LD (S10 R20.10, design "Search and discovery"): one WebSite and one SoftwareApplication.
// No FAQPage: Google stopped showing FAQ rich results for most sites in 2023. Kept out of content/landing.ts, whose
// text is checked for anything that reads as a price, and the offer's currency code would read as one.
import { LANDING } from "../../content/landing";

/** The prod origin, also for dev pages, as for the canonical link (D36). */
export const SITE_URL: string = "https://courtping.net/";

const PRODUCT_NAME: string = "CourtPing";

export const WEBSITE: Readonly<Record<string, unknown>> = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: PRODUCT_NAME,
  url: SITE_URL,
};

export const SOFTWARE_APPLICATION: Readonly<Record<string, unknown>> = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: PRODUCT_NAME,
  url: SITE_URL,
  description: LANDING.description,
  applicationCategory: "SportsApplication",
  // A web app: it runs in any current browser.
  operatingSystem: "Web",
  offers: { "@type": "Offer", price: "0", priceCurrency: "GBP" },
};

/**
 * JSON for a `<script type="application/ld+json">` text child. `<` becomes `\u003c`, which JSON reads back as `<`,
 * so no value can close the script element early ("</script>") in the prerendered HTML.
 */
export function jsonLdText(data: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
