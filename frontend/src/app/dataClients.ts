// The data clients a hydrated public page gets from its idle session check (S10 R30.4). Boot (the App_Shell) and the
// tests put QueryClientProvider and ApiProvider above the router; a public page can't, because rendering them would
// need TanStack Query before first paint, and adding them above the router later would remount the page a Visitor is
// reading. So that page passes its clients down through this context, and SignedInFrame provides them below the
// public pages. Types only from TanStack Query: this module is in the public pages' first load.
import type { QueryClient } from "@tanstack/react-query";
import { createContext } from "react";
import type { Api } from "../lib/api/Api";

export interface DataClients {
  readonly api: Api;
  readonly queryClient: QueryClient;
}

/** null where the data clients are already provided above the router (Boot, tests) or not created yet. */
export const DataClientsContext = createContext<DataClients | null>(null);
