// Proves the frontend Jest project's wiring (S10 R4.5): jsdom, TSX through ts-jest, the ESM-only packages through
// the transform, the CSS and asset stubs, and the jest-dom matchers. Later tests rely on all of these.
import { render, screen } from "@testing-library/react";
import { CognitoAuth } from "amazon-cognito-identity-js";
import { MemoryRouter, Route, Routes } from "react-router";
// moduleNameMapper replaces these paths before resolution, so neither file needs to exist; the app imports its CSS
// for side effects only, as here.
import "../src/__probe__.css";
import fileUrl from "../src/__probe__.png";

describe("R4.5 the frontend Jest project", () => {
  it("runs in jsdom", () => {
    expect(typeof window).toBe("object");
    expect(document.body).toBeInstanceOf(HTMLElement);
  });

  it("renders a react-router route and checks it with a jest-dom matcher", () => {
    render(
      <MemoryRouter initialEntries={["/home"]}>
        <Routes>
          <Route path="/home" element={<h1>Home</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Home");
  });

  it("loads the Auth_Library", () => {
    expect(typeof CognitoAuth).toBe("function");
  });

  it("maps CSS and asset imports to the stubs", () => {
    // The CSS import above would throw at load time without its stub.
    expect(fileUrl).toBe("test-file-stub");
  });
});
