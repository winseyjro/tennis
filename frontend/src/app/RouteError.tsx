// The router's error boundary: shown when a screen throws while rendering or a lazy route chunk fails to load, for
// example a stale tab asking for a chunk an earlier deploy removed. Reloading fetches the current app.
import type { ReactElement } from "react";
import { AppShell } from "../ui/AppShell";
import { Button } from "../ui/Button";

export function RouteError(): ReactElement {
  return (
    <AppShell>
      <div className="flex max-w-prose flex-col items-start gap-4">
        <h1 className="text-2xl font-bold">Something went wrong</h1>
        <p className="text-ink-muted">This page couldn't be shown. Reloading usually fixes it.</p>
        <Button onPress={() => window.location.reload()}>Reload</Button>
      </div>
    </AppShell>
  );
}
