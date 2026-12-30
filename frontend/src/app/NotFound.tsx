// The screen for any path the app doesn't have (S10 R13.1). In production the Routing_Function answers unknown
// paths with its own 404 page (R31.1), so this shows only after a client-side navigation to a bad link.
import type { ReactElement } from "react";
import { LinkButton } from "../ui/LinkButton";

export function NotFound(): ReactElement {
  return (
    <div className="flex max-w-prose flex-col items-start gap-4">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="text-ink-muted">There's no page at this address. It may have moved, or the link may be wrong.</p>
      <LinkButton href="/">Go to CourtPing</LinkButton>
    </div>
  );
}
