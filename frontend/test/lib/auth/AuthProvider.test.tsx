// AuthProvider and useAuth() (S10 R9.8 to R9.11) with the Fake_Auth_Service, rendered under StrictMode as start-up
// does, so effects that run twice can't leave a second listener or let a stale session check win. Added in task 8.2
// at your request, so lib/auth/ meets the R4.6 coverage bar and the sign-out behaviour has its own tests.
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, type ReactElement } from "react";
import { AuthProvider, SESSION_ENDED_MESSAGE, useAuth } from "../../../src/lib/auth/AuthProvider";
import { AuthError } from "../../../src/lib/auth/AuthService";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";

const EMAIL: string = "player@example.com";

/** Shows what useAuth() holds, and signs out on a button press. */
function Probe(): ReactElement {
  const { status, user, sessionEnded, signOut } = useAuth();
  return (
    <div>
      <p data-testid="status">{status}</p>
      <p data-testid="user">{user?.email ?? "nobody"}</p>
      <p data-testid="ended">{sessionEnded ? SESSION_ENDED_MESSAGE : "no message"}</p>
      <button type="button" onClick={() => void signOut({ global: false }).catch(() => undefined)}>
        Sign out
      </button>
      <button type="button" onClick={() => void signOut({ global: true })}>
        Sign out everywhere
      </button>
    </div>
  );
}

function renderProvider(auth: FakeAuthService, onSignedOut?: () => void): void {
  render(
    <StrictMode>
      <AuthProvider auth={auth} {...(onSignedOut === undefined ? {} : { onSignedOut })}>
        <Probe />
      </AuthProvider>
    </StrictMode>,
  );
}

function shown(testId: "status" | "user" | "ended"): string | null {
  return screen.getByTestId(testId).textContent;
}

async function expectStatus(status: string): Promise<void> {
  await waitFor(() => expect(shown("status")).toBe(status));
}

describe("R9.8 the session check", () => {
  it("renders the children at once, in the checking state, before the check answers", async () => {
    renderProvider(new FakeAuthService({ signedInAs: EMAIL }));
    expect(shown("status")).toBe("checking");
    expect(shown("user")).toBe("nobody");
    await expectStatus("signedIn");
    await expectNoAxeViolations();
  });

  it("shows the stored session's user once the check answers", async () => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    renderProvider(auth);
    await expectStatus("signedIn");
    expect(shown("user")).toBe(EMAIL);
    expect(shown("ended")).toBe("no message");
    // StrictMode's second effect run replaced the first listener rather than adding one.
    expect(auth.listenerCount).toBe(1);
  });

  it("shows signed out, with no session-ended message and no onSignedOut call, when there is no session", async () => {
    const onSignedOut = jest.fn<void, []>();
    renderProvider(new FakeAuthService(), onSignedOut);
    await expectStatus("signedOut");
    expect(shown("ended")).toBe("no message");
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it("shows signed out when the first check fails, and ignores the superseded check's failure", async () => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    // Both StrictMode effect runs check; the first run's check is superseded by the second.
    auth.failNext("currentUser", new AuthError("network"), 2);
    renderProvider(auth);
    await expectStatus("signedOut");
    expect(shown("ended")).toBe("no message");
  });

  it("shows signed in after a sign-in through the service", async () => {
    const auth = new FakeAuthService();
    renderProvider(auth);
    await expectStatus("signedOut");
    await act(async () => {
      await auth.signIn({ email: EMAIL, password: "Correct-Horse-12" });
    });
    await expectStatus("signedIn");
    expect(shown("user")).toBe(EMAIL);
  });

  it("stops listening when unmounted", async () => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    const { unmount } = render(
      <AuthProvider auth={auth}>
        <Probe />
      </AuthProvider>,
    );
    await expectStatus("signedIn");
    unmount();
    expect(auth.listenerCount).toBe(0);
  });
});

describe("R9.9 R9.10 signing out in this tab", () => {
  it.each([
    { button: "Sign out", global: false },
    { button: "Sign out everywhere", global: true },
  ])("$button signs out with global $global, calls onSignedOut once, and shows no session-ended message", async ({ button, global }) => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    const onSignedOut = jest.fn<void, []>();
    renderProvider(auth, onSignedOut);
    await expectStatus("signedIn");

    await userEvent.setup().click(screen.getByRole("button", { name: button }));

    await expectStatus("signedOut");
    expect(auth.callsTo("signOut")).toEqual([{ method: "signOut", global }]);
    expect(shown("user")).toBe("nobody");
    expect(shown("ended")).toBe("no message");
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it("works with no onSignedOut", async () => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    renderProvider(auth);
    await expectStatus("signedIn");
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign out" }));
    await expectStatus("signedOut");
  });

  it("keeps the session, and calls no onSignedOut, when the sign-out rejects", async () => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    auth.failNext("signOut");
    const onSignedOut = jest.fn<void, []>();
    renderProvider(auth, onSignedOut);
    await expectStatus("signedIn");

    await userEvent.setup().click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(auth.callsTo("signOut")).toHaveLength(1));
    expect(shown("status")).toBe("signedIn");
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});

describe("R9.11 a session that ends elsewhere", () => {
  it("another tab's sign-out shows signed out with the session-ended message and calls onSignedOut", async () => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    const onSignedOut = jest.fn<void, []>();
    renderProvider(auth, onSignedOut);
    await expectStatus("signedIn");

    act(() => auth.endSessionElsewhere());

    await expectStatus("signedOut");
    expect(shown("ended")).toBe(SESSION_ENDED_MESSAGE);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it("refreshFailed with the session gone ends it, with the message and an onSignedOut call", async () => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    const onSignedOut = jest.fn<void, []>();
    renderProvider(auth, onSignedOut);
    await expectStatus("signedIn");

    // A refresh the library rejected has already cleared the tokens; it reports refreshFailed, not signedOut.
    auth.user = null;
    act(() => auth.emit("refreshFailed"));

    await expectStatus("signedOut");
    expect(shown("ended")).toBe(SESSION_ENDED_MESSAGE);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: "the session is still there", arrange: (): void => undefined },
    { name: "the re-check fails too", arrange: (auth: FakeAuthService): void => auth.failNext("currentUser", new AuthError("network")) },
  ])("refreshFailed keeps the user signed in when $name", async ({ arrange }) => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    const onSignedOut = jest.fn<void, []>();
    renderProvider(auth, onSignedOut);
    await expectStatus("signedIn");
    const checks: number = auth.callsTo("currentUser").length;

    arrange(auth);
    act(() => auth.emit("refreshFailed"));

    await waitFor(() => expect(auth.callsTo("currentUser")).toHaveLength(checks + 1));
    await act(async () => undefined);
    expect(shown("status")).toBe("signedIn");
    expect(shown("user")).toBe(EMAIL);
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it("a sign-in after an ended session clears the message", async () => {
    const auth = new FakeAuthService({ signedInAs: EMAIL });
    renderProvider(auth);
    await expectStatus("signedIn");
    act(() => auth.endSessionElsewhere());
    await waitFor(() => expect(shown("ended")).toBe(SESSION_ENDED_MESSAGE));

    await act(async () => {
      await auth.signIn({ email: EMAIL, password: "Correct-Horse-12" });
    });

    await expectStatus("signedIn");
    expect(shown("ended")).toBe("no message");
  });
});

describe("R9.8 useAuth", () => {
  it("throws outside an AuthProvider", () => {
    // React logs the render error as well as throwing it; keep the test output to the assertion.
    const consoleError: jest.SpyInstance = jest.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(() => renderHook(() => useAuth())).toThrow("useAuth was called outside an AuthProvider");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("hands the screens the Auth_Service the provider was given", async () => {
    const auth = new FakeAuthService();
    const { result } = renderHook(() => useAuth(), {
      wrapper: ({ children }) => <AuthProvider auth={auth}>{children}</AuthProvider>,
    });
    expect(result.current.service).toBe(auth);
    await waitFor(() => expect(result.current.status).toBe("signedOut"));
  });
});
