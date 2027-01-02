// The entry, the one script of index.html and app.html (S10 R30.2). start.tsx hydrates a prerendered public page or
// starts the App_Shell; the browser's fetch, the lazily loaded Cognito_Auth_Service and Http_Api_Client and the idle
// scheduler are wired here and nowhere else, so start-up and everything under it run against fakes in the tests.
import { createLazyHttpApi } from "./app/lazyHttpApi";
import { loadLazyMatches } from "./app/loadLazyMatches";
import { routes } from "./app/routes";
import { start } from "./app/start";
import { whenIdle } from "./app/whenIdle";
import { browserFetch } from "./config/browserFetch";
import { loadCognitoAuthService } from "./lib/auth/loadAuthService";
import "./styles/base.css";

const container = document.getElementById("root");
if (container === null) throw new Error("the page has no #root element");
const options = { fetch: browserFetch, loadAuth: loadCognitoAuthService, createApi: createLazyHttpApi, whenIdle };
// A prerendered page is hydrated, so its lazy route's chunk must be in before the router's first render (else the
// hydrate fallback would replace the page). An empty #root is the App_Shell, whose routes load as they're visited.
if (container.firstElementChild === null) start(container, options);
else void loadLazyMatches(routes, window.location.pathname).finally(() => start(container, options));
