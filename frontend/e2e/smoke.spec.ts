// The dev smoke suite (S10 R28.4, R28.5, Property 8), run by the user against a deployed stage in task 20.4 on the
// iPhone 15 (WebKit), Pixel 8 (Chromium) and Desktop Chrome projects. Each project signs in as its own test user, made
// with admin-create-user and admin-set-user-password --permanent, who has no saved preferences yet.
//
// The two tests run in file order on one worker. The second signs in again as the same user and uses the first's
// saved preferences, or runs setup itself if the first stopped before saving (task 20.4's first run).
import { expect, test, type Locator, type Page, type Response } from "@playwright/test";
import { ROUTES } from "@tennis/api-contracts";
import { RuntimeConfig } from "../src/config/runtimeConfig";
import { LANDING } from "../src/content/landing";
import { checkScreen, press, screenHeading, testUser, watchCsp, type TestUser } from "./support";

const HIGHBURY = "Highbury Fields Tennis";
const WEEKDAYS: readonly string[] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const WEEKEND: readonly string[] = ["Saturday", "Sunday"];

/** The stage's /config.json, checked with the app's own schema: the API origin and the user pool client. */
async function runtimeConfig(page: Page): Promise<RuntimeConfig> {
  const response = await page.request.get("/config.json");
  expect(response.status(), "GET /config.json").toBe(200);
  return RuntimeConfig.parse(await response.json());
}

/** The next response from the Http_Api for `method` and `path`; create it before the action that sends the request. */
function apiResponse(page: Page, config: RuntimeConfig, method: string, path: string): Promise<Response> {
  const origin: string = new URL(config.apiUrl).origin;
  return page.waitForResponse((response: Response) => {
    const url = new URL(response.url());
    return response.request().method() === method && url.origin === origin && url.pathname === path;
  });
}

async function expectSaved(response: Promise<Response>, what: string): Promise<void> {
  expect((await response).status(), what).toBe(200);
}

/** Fills in and submits the sign-in form of the page already on /sign-in. */
async function signIn(page: Page, user: TestUser): Promise<void> {
  await expect(screenHeading(page)).toHaveText("Sign in");
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Home's status card, named by its heading, "Alerts on" or "Alerts paused". */
function statusCard(page: Page): Locator {
  return page.getByRole("region", { name: /^Alerts (on|paused)$/ });
}

function statusHeading(page: Page): Locator {
  return statusCard(page).getByRole("heading", { level: 2 });
}

/** Turns alerts off with Home's switch and waits for the save. */
async function pauseAlerts(page: Page, config: RuntimeConfig): Promise<void> {
  await expect(statusHeading(page)).toHaveText("Alerts on");
  const saved = apiResponse(page, config, "PUT", ROUTES.preferences);
  await press(statusCard(page).getByRole("switch", { name: "Alerts" }));
  await expectSaved(saved, "PUT /me/preferences (pause)");
  await expect(statusHeading(page)).toHaveText("Alerts paused");
}

/** The Alerts_Editor shows what setup saved: Highbury only, Monday to Friday, 18:00 to 22:00. */
async function expectSavedChoices(page: Page): Promise<void> {
  const main = page.getByRole("main");
  const courts = main.getByRole("group", { name: "Courts", exact: true });
  await expect(courts.getByRole("checkbox", { name: HIGHBURY, exact: true })).toBeChecked();
  await expect(courts.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(main.getByRole("radio", { name: "Same times every day", exact: true })).toBeChecked();
  const days = main.getByRole("group", { name: "Days", exact: true });
  for (const day of WEEKDAYS) await expect(days.getByRole("checkbox", { name: day, exact: true })).toBeChecked();
  for (const day of WEEKEND) await expect(days.getByRole("checkbox", { name: day, exact: true })).not.toBeChecked();
  await expect(main.getByRole("button", { name: /\bFrom\b/ })).toContainText("18:00");
  await expect(main.getByRole("button", { name: /\bTo\b/ })).toContainText("22:00");
}

/** Whether the Auth_Library's storage still holds a session for this client (R9.7, R9.9). */
function hasStoredSession(page: Page, clientId: string): Promise<boolean> {
  return page.evaluate(
    (prefix: string) =>
      Object.keys(localStorage).some((key: string) => key.startsWith(prefix) && key.endsWith(".refreshToken")),
    `CognitoIdentityServiceProvider.${clientId}.`,
  );
}

interface StoredSession {
  readonly refreshToken: string | null;
  readonly idToken: string | null;
  readonly clockDriftUnit: string | null;
}

/**
 * The tokens the Auth_Library keeps in localStorage, under `CognitoIdentityServiceProvider.<client>.<LastAuthUser>.`.
 * Compared in the test only; no token is ever printed.
 */
function storedSession(page: Page, clientId: string): Promise<StoredSession> {
  return page.evaluate((client: string) => {
    const prefix = `CognitoIdentityServiceProvider.${client}`;
    const user: string | null = localStorage.getItem(`${prefix}.LastAuthUser`);
    const read = (key: string): string | null => (user === null ? null : localStorage.getItem(`${prefix}.${user}.${key}`));
    return { refreshToken: read("refreshToken"), idToken: read("idToken"), clockDriftUnit: read("clockDriftUnit") };
  }, clientId);
}

/** A per-screen check, such as checkScreen; R28.5 passes none, as it checks the Csp once at the end. */
type ScreenCheck = (screen: string) => Promise<void>;

/**
 * Runs the first-run setup from /setup and turns alerts on: Highbury only, weekday evenings. Ends on /home.
 * R28.4 checks each step; R28.5 calls it only when its user has no saved preferences yet.
 */
async function completeSetup(page: Page, config: RuntimeConfig, check: ScreenCheck = async () => { }): Promise<void> {
  const main = page.getByRole("main");
  const next = main.getByRole("button", { name: "Next", exact: true });
  await expect(screenHeading(page)).toHaveText("Set up alerts");
  const courts = main.getByRole("group", { name: "Courts", exact: true });
  await expect(courts).toBeVisible();
  for (const card of await courts.getByRole("checkbox").all()) {
    if (await card.isChecked()) await press(card);
  }
  const highbury = courts.getByRole("checkbox", { name: HIGHBURY, exact: true });
  await press(highbury);
  await expect(highbury).toBeChecked();
  await check("Setup, courts step");
  await next.click();

  await expect(main.getByRole("heading", { level: 2, name: "When do you want to play?" })).toBeVisible();
  await main.getByRole("group", { name: "Quick picks" }).getByRole("button", { name: "Weekday evenings" }).click();
  await check("Setup, times step");
  await next.click();

  await expect(main.getByRole("heading", { level: 2, name: "Check and turn on" })).toBeVisible();
  await check("Setup, review step");
  const saved = apiResponse(page, config, "PUT", ROUTES.preferences);
  await main.getByRole("button", { name: "Turn on alerts", exact: true }).click();
  await expectSaved(saved, "PUT /me/preferences (setup)");
  await expect(page).toHaveURL(/\/home$/);
}

async function isTokenRefresh(response: Response): Promise<boolean> {
  const request = response.request();
  if (request.method() !== "POST" || !new URL(response.url()).hostname.startsWith("cognito-idp.")) return false;
  return (await request.headerValue("x-amz-target")) === "AWSCognitoIdentityProviderService.GetTokensFromRefreshToken";
}

test.describe("S10 R28.4 smoke", () => {
  test("R28.4 sign in, set up, reload, pause and resume, history and sign out, every screen checked", async ({
    page,
  }, testInfo) => {
    const user: TestUser = testUser(testInfo.project.name);
    const csp = await watchCsp(page);
    const config: RuntimeConfig = await runtimeConfig(page);
    const main = page.getByRole("main");

    await test.step("Landing page", async () => {
      await page.goto("/");
      await expect(screenHeading(page)).toHaveText(LANDING.promise);
      await checkScreen(page, csp, "Landing page");
    });

    await test.step("Sign in", async () => {
      await page.goto("/sign-in");
      await checkScreen(page, csp, "Sign in");
      await signIn(page, user);
      // A user with no saved preferences goes from /home to /setup (R13.6).
      await expect(page).toHaveURL(/\/setup$/);
    });

    await test.step("Setup", async () => {
      await completeSetup(page, config, (screen: string) => checkScreen(page, csp, screen));
    });

    await test.step("Home, then a reload shows the saved values", async () => {
      await expect(statusHeading(page)).toHaveText("Alerts on");
      await expect(statusCard(page)).toContainText(HIGHBURY);
      await checkScreen(page, csp, "Home");
      await page.reload();
      await expect(statusHeading(page)).toHaveText("Alerts on");
      await expect(statusCard(page)).toContainText(HIGHBURY);

      await page.goto("/alerts");
      await expect(screenHeading(page)).toHaveText("Alerts");
      await expectSavedChoices(page);
      await checkScreen(page, csp, "Alerts");
      await page.reload();
      await expectSavedChoices(page);
    });

    await test.step("Pause and resume", async () => {
      await page.goto("/home");
      await pauseAlerts(page, config);
      await checkScreen(page, csp, "Home, paused");
      await page.reload();
      await expect(statusHeading(page)).toHaveText("Alerts paused");
      const resumed = apiResponse(page, config, "PUT", ROUTES.preferences);
      await statusCard(page).getByRole("button", { name: "Resume", exact: true }).click();
      await expectSaved(resumed, "PUT /me/preferences (resume)");
      await expect(statusHeading(page)).toHaveText("Alerts on");
    });

    await test.step("History", async () => {
      await main.getByRole("link", { name: "See all" }).click();
      await expect(page).toHaveURL(/\/history$/);
      await expect(screenHeading(page)).toHaveText("History");
      await checkScreen(page, csp, "History");
    });

    // Dev's SES sandbox can't deliver to the test addresses, and each failed alert goes through 5 retries into
    // UserNotificationDlq, so the user is left paused until task 20.4 deletes it.
    await test.step("Leave alerts paused", async () => {
      await page.goto("/home");
      await pauseAlerts(page, config);
    });

    await test.step("Account, then sign out", async () => {
      await page.goto("/account");
      await expect(screenHeading(page)).toHaveText("Account");
      await checkScreen(page, csp, "Account");
      await main.getByRole("button", { name: "Sign out", exact: true }).click();
      // Signing out here shows the Landing_Page (R9.9).
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
      await expect(screenHeading(page)).toHaveText(LANDING.promise);
      expect(await hasStoredSession(page, config.userPoolClientId), "a session is left in localStorage").toBe(false);
    });

    expect(csp.violations, "CSP violations").toEqual([]);
  });

  test("R28.5 a token refresh rotates the stored refresh token and the next API request answers 200", async ({
    page,
  }, testInfo) => {
    const user: TestUser = testUser(testInfo.project.name);
    const csp = await watchCsp(page);
    const config: RuntimeConfig = await runtimeConfig(page);

    await page.goto("/sign-in");
    await signIn(page, user);
    // Sign-in goes to /home, which sends a user with no saved preferences on to /setup (R13.6). That happens when
    // R28.4 stopped before setup, or when this test runs alone, so it sets up first rather than depend on R28.4.
    const setup: Locator = screenHeading(page).filter({ hasText: /^Set up alerts$/ });
    await expect(statusHeading(page).or(setup)).toBeVisible();
    const ranSetup: boolean = await setup.isVisible();
    if (ranSetup) await completeSetup(page, config);
    await expect(page).toHaveURL(/\/home$/);
    await expect(statusHeading(page)).toBeVisible();
    const before: StoredSession = await storedSession(page, config.userPoolClientId);
    expect(before.refreshToken !== null, "a refresh token is stored after sign-in").toBe(true);
    expect(before.clockDriftUnit, "the library's clock drift unit").toBe("ms");

    // The app's CognitoAuth instance is inside the bundle, out of the test's reach, so the refresh is forced through
    // the library's own expiry check: its stored clock drift moves an hour ahead, past the ID token's 60 minutes, and
    // the next token read (start-up after the reload) refreshes with GetTokensFromRefreshToken.
    await page.evaluate((client: string) => {
      const prefix = `CognitoIdentityServiceProvider.${client}`;
      const key = `${prefix}.${localStorage.getItem(`${prefix}.LastAuthUser`) ?? ""}.clockDrift`;
      localStorage.setItem(key, String((Number.parseInt(localStorage.getItem(key) ?? "0", 10) || 0) + 3_600_000));
    }, config.userPoolClientId);

    const refreshed = page.waitForResponse(isTokenRefresh);
    const apiOrigin: string = new URL(config.apiUrl).origin;
    const nextApi = page.waitForResponse(
      (response: Response) =>
        new URL(response.url()).origin === apiOrigin && response.request().method() !== "OPTIONS",
    );
    await page.reload();

    expect((await refreshed).status(), "GetTokensFromRefreshToken").toBe(200);
    const api: Response = await nextApi;
    const request: string = `${api.request().method()} ${new URL(api.url()).pathname}`;
    expect(api.status(), `${request}, the first API request after the refresh`).toBe(200);
    const after: StoredSession = await storedSession(page, config.userPoolClientId);
    expect(
      after.refreshToken !== null && after.refreshToken !== before.refreshToken,
      "the stored refresh token changed",
    ).toBe(true);
    const authorization: string | null = await api.request().headerValue("authorization");
    expect(
      after.idToken !== null && authorization === `Bearer ${after.idToken}`,
      `${request} carried the refreshed ID token`,
    ).toBe(true);

    const result = `refresh token rotated by GetTokensFromRefreshToken (200); the next API request, ${request}, answered 200`;
    testInfo.annotations.push({ type: "R28.5", description: result });
    console.log(`[${testInfo.project.name}] R28.5 ${result}${ranSetup ? " (set up first)" : ""}`);
    // Left paused, as R28.4 leaves its user: dev's SES sandbox can't deliver to the test address (see R28.4).
    if (ranSetup) await pauseAlerts(page, config);
    expect(csp.violations, "CSP violations").toEqual([]);
  });
});
