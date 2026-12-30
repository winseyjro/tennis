// The search checks against the dev site (S10 R28.10, R31.1, R31.5), run by the user in task 20.4 with the smoke
// suite, in the Desktop Chrome project only: they are HTTP answers, the same for every device. HEAD requests, as
// `curl -I` sends, and no redirect followed, so each status is the routing function's own. Google's Rich Results Test
// and the WhatsApp preview are manual (task 20.5).
import { expect, test } from "@playwright/test";
import { LANDING } from "../src/content/landing";

/** Dev's robots.txt, keeping every crawler out (R31.5). */
const DEV_ROBOTS_TXT = "User-agent: *\nDisallow: /\n";

test.describe("S10 R28.10 search checks", () => {
  test("R28.10 / and /home answer 200", async ({ request }) => {
    for (const path of ["/", "/home"]) {
      const response = await request.head(path, { maxRedirects: 0 });
      expect(response.status(), `HEAD ${path}`).toBe(200);
    }
  });

  test("R28.10 /no-such-page answers 404 with the Page not found page", async ({ request }) => {
    const response = await request.get("/no-such-page", { maxRedirects: 0 });
    expect(response.status(), "GET /no-such-page").toBe(404);
    const body: string = await response.text();
    expect(body).toContain("<h1>Page not found</h1>");
    expect(body).toContain('<a href="/">');
    expect(body).not.toContain("<script");
  });

  test("R28.10 /home/ and /Home answer 301 to /home", async ({ request, baseURL }) => {
    const canonical: string = new URL("/home", baseURL).href;
    for (const path of ["/home/", "/Home"]) {
      const response = await request.head(path, { maxRedirects: 0 });
      expect(response.status(), `HEAD ${path}`).toBe(301);
      expect(response.headers()["location"], `HEAD ${path} location`).toBe(canonical);
    }
  });

  test("R28.10 the HTML of / holds its one <h1> without JavaScript", async ({ request }) => {
    const response = await request.get("/");
    expect(response.status(), "GET /").toBe(200);
    const headings: string[] = [...(await response.text()).matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map(
      (match: RegExpMatchArray) => match[1] ?? "",
    );
    expect(headings).toEqual([LANDING.promise]);
  });

  test.describe("with JavaScript disabled", () => {
    test.use({ javaScriptEnabled: false });

    test("R28.10 / shows its <h1> in a browser with JavaScript off", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(LANDING.promise);
    });
  });

  test("R28.10 dev's robots.txt disallows every crawler", async ({ request }) => {
    const response = await request.get("/robots.txt");
    expect(response.status(), "GET /robots.txt").toBe(200);
    expect(await response.text()).toBe(DEV_ROBOTS_TXT);
  });
});
