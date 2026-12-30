// The app inside start-up's providers (main.tsx mounts it inside Boot): the browser router over the route tree.
// The router is created once per page load, on first render rather than at import, so loading this module has no
// effect on the browser's history.
import { useState, type ReactElement } from "react";
import { createBrowserRouter, RouterProvider, type DataRouter } from "react-router";
import { routes } from "./routes";

export function App(): ReactElement {
  const [router] = useState<DataRouter>(() => createBrowserRouter(routes));
  return <RouterProvider router={router} />;
}
