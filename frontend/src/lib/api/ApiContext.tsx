// Hands the Api_Client to the query hooks through React context, so the app passes the HttpApi it built at start-up
// and the tests pass the Fake_Api, with no module-level client.
import { createContext, useContext, type ReactElement, type ReactNode } from "react";
import type { Api } from "./Api";

const ApiContext = createContext<Api | null>(null);

export function ApiProvider({ api, children }: { readonly api: Api; readonly children: ReactNode }): ReactElement {
  return <ApiContext value={api}>{children}</ApiContext>;
}

export function useApi(): Api {
  const api: Api | null = useContext(ApiContext);
  if (api === null) throw new Error("useApi was called outside an ApiProvider");
  return api;
}
