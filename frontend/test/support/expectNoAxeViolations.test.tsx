// The shared axe helper must fail on a violation (S10 R23.2), or every component test that ends with it passes
// vacuously.
import { render } from "@testing-library/react";
import { expectNoAxeViolations } from "./expectNoAxeViolations";
describe("R23.2 expectNoAxeViolations", () => {
  it("fails on a violation and names the rule", async () => {
    render(<input type="text" />);
    await expect(expectNoAxeViolations()).rejects.toThrow(/label/);
  });
  it("includes portalled content by checking document.body by default", async () => {
    render(<p>In the tree</p>);
    const portalled = document.createElement("div");
    portalled.innerHTML = '<button type="button"></button>';
    document.body.append(portalled);
    try {
      await expect(expectNoAxeViolations()).rejects.toThrow(/button-name/);
    } finally {
      portalled.remove();
    }
  });
  it("passes accessible content and leaves no <style> element behind", async () => {
    render(
      <label>
        Email address <input type="email" />
      </label>,
    );
    await expectNoAxeViolations();
    expect(document.querySelectorAll("style")).toHaveLength(0);
  });
  it("checks landmarks only when asked", async () => {
    render(<p>Outside any landmark</p>);
    await expectNoAxeViolations();
    await expect(expectNoAxeViolations(document.body, { checkLandmarks: true })).rejects.toThrow(/region/);
  });
});
