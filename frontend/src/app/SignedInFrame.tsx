// The signed-in branch's outer layout: the data clients when a hydrated public page handed them down
// (dataClients.ts), then the signed-in shell. Under Boot and in the tests the clients are already above the router,
// so the context is null and only the shell is rendered.
import { QueryClientProvider } from "@tanstack/react-query";
import { useContext, type ReactElement } from "react";
import { ApiProvider } from "../lib/api/ApiContext";
import { DataClientsContext, type DataClients } from "./dataClients";
import { SignedInLayout } from "./SignedInLayout";

export function SignedInFrame(): ReactElement {
  const clients: DataClients | null = useContext(DataClientsContext);
  if (clients === null) return <SignedInLayout />;
  return (
    <QueryClientProvider client={clients.queryClient}>
      <ApiProvider api={clients.api}>
        <SignedInLayout />
      </ApiProvider>
    </QueryClientProvider>
  );
}
