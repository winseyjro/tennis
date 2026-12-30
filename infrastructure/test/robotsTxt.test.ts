// Unit tests for webContent.ts's robotsTxt(stage): S10 Requirement 31.5, design D38. The bodies are written from
// the requirement: prod lets every crawler fetch everything (app routes too, so crawlers can see app.html's
// noindex), dev keeps every crawler out, and neither names a sitemap while the site has one page.
import { stages, type StageConfig, type StageName } from "../lib/config";
import { robotsTxt } from "../lib/constructs/webContent";

describe("R31.5 robotsTxt(stage)", () => {
  it("prod is User-agent: * and Allow: /", () => {
    expect(robotsTxt("prod")).toBe("User-agent: *\nAllow: /\n");
  });

  it("dev is User-agent: * and Disallow: /", () => {
    expect(robotsTxt("dev")).toBe("User-agent: *\nDisallow: /\n");
  });

  it.each(stages.map((s: StageConfig) => s.stage))("D38 %s names no sitemap", (stage: StageName) => {
    expect(robotsTxt(stage)).not.toMatch(/sitemap/i);
  });
});
