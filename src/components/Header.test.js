import "@testing-library/jest-dom";
import { getConfig, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AuthProvider } from "./AuthContext";
import { AUTH_EXPIRED_EVENT } from "../utils/apiClient";
import Header from "./Header";

jest.mock("@react-oauth/google", () => ({
  GoogleOAuthProvider: ({ children }) => children,
  useGoogleLogin: () => jest.fn(),
}));

// user-event and React Testing Library resolve different DOM installations.
// Give keyboard and pointer events the same React update boundary.
const userEventDom = jest.requireActual("@testing-library/dom");
const originalWrapper = userEventDom.getConfig().eventWrapper;
beforeAll(() => userEventDom.configure({ eventWrapper: getConfig().eventWrapper }));
afterAll(() => userEventDom.configure({ eventWrapper: originalWrapper }));

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
  localStorage.clear();
});

const Location = () => <output>{useLocation().pathname}</output>;

const click = (element) => userEvent.click(element);

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "Content-Type": "application/json" }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function openMenu(auth, path = "/") {
  if (auth.loggedIn) {
    localStorage.setItem("token", `header.${btoa(JSON.stringify(auth.user))}.signature`);
  }
  render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthProvider>
        <Header isHome={path === "/"} />
      </AuthProvider>
      <Location />
    </MemoryRouter>,
  );
  click(screen.getByRole("button", { name: "Main menu" }));
}

test("guests can expand the inline join form and submit a session code", async () => {
  global.fetch = jest.fn(async () => jsonResponse({
    foundLiveSession: { sessionId: "ABC123", isActive: true, leaderUserId: "host" },
  }));
  openMenu({ loggedIn: false });
  expect(screen.getByRole("menuitem", { name: "Sign in" })).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

  click(screen.getByRole("menuitem", { name: "Join live session" }));
  const menu = screen.getByRole("menu");
  const input = within(menu).getByRole("textbox", { name: "Session code" });
  const joinButton = within(menu).getByRole("button", { name: "Join" });
  expect(joinButton).toBeDisabled();
  await waitFor(() => expect(input).toHaveFocus());
  fireEvent.change(input, {
    target: { value: " ABC123 " },
  });
  userEvent.tab();
  expect(joinButton).toHaveFocus();
  userEvent.keyboard("{Enter}");

  expect(await screen.findByText("/session/ABC123")).toBeInTheDocument();
});

test("the signed-in menu displays the account above creation actions and sign-out", () => {
  openMenu({
    loggedIn: true,
    user: { name: "Usman Qadri", picture: "/avatar.png" },
  });

  const menu = screen.getByRole("menu");
  expect(screen.getByRole("img", { name: "Usman Qadri" })).toBeInTheDocument();
  expect(screen.getByText("Usman Qadri")).toBeInTheDocument();
  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => item.textContent)).toEqual([
    "New Nasheed",
    "New Slideshow",
    "Host a session",
    "Join live session",
    "Sign out",
  ]);
  expect(items[0]).toHaveFocus();
  expect(menu).toHaveTextContent(/^Usman Qadri\s*New Nasheed/);
});

test("secondary pages put Home first and retain the creation actions", () => {
  openMenu({ loggedIn: true, user: { name: "Usman Qadri" } }, "/create/nasheed");

  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => item.textContent)).toEqual([
    "Home",
    "New Nasheed",
    "New Slideshow",
    "Host a session",
    "Join live session",
    "Sign out",
  ]);
  click(items[0]);
  expect(screen.getByText("/")).toBeInTheDocument();
});

test("an incorrect code keeps the menu and join field open on the current page", async () => {
  global.fetch = jest.fn(async () => jsonResponse({ message: "Not found" }, 404));
  openMenu({ loggedIn: false }, "/create/session");

  click(screen.getByRole("menuitem", { name: "Join live session" }));
  const input = screen.getByRole("textbox", { name: "Session code" });
  fireEvent.change(input, { target: { value: "wrong" } });
  click(screen.getByRole("button", { name: "Join" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("No session with that code.");
  expect(screen.getByRole("menu")).toContainElement(input);
  expect(input).toHaveValue("wrong");
  expect(screen.getByText("/create/session")).toBeInTheDocument();
});

test("guests can see the disabled creation actions and their sign-in tooltip", async () => {
  openMenu({ loggedIn: false });

  for (const label of ["New Nasheed", "New Slideshow", "Host a session"]) {
    expect(screen.getByRole("menuitem", { name: label })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  }

  fireEvent.mouseOver(screen.getByText("New Nasheed"));
  expect(await screen.findByRole("tooltip")).toHaveTextContent(
    "Sign in to access this feature",
  );
});

test("tapping a disabled action shows its tooltip without hovering", async () => {
  openMenu({ loggedIn: false });

  fireEvent.click(screen.getByText("Host a session"));

  expect(await screen.findByRole("tooltip")).toHaveTextContent(
    "Sign in to access this feature",
  );
  expect(screen.getByRole("menu")).toBeInTheDocument();
});

test("the menu disables hosting again while a session is active", async () => {
  global.fetch = jest.fn(async () => jsonResponse({
    liveSessions: [{ sessionId: "abc123", leaderUserId: "host", isActive: true, startedAt: "2026-01-01T00:00:00Z" }],
  }));

  openMenu({ loggedIn: true, user: { id: "host", name: "Host" } });

  expect(await screen.findByRole("menuitem", { name: "Resume hosted session" })).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [url, request] = global.fetch.mock.calls[0];
  expect(url).toMatch(/\/live-session$/);
  expect(request.headers.get("Authorization")).toBe(`Bearer ${localStorage.getItem("token")}`);
  expect(screen.getByRole("menuitem", { name: "Host a session" })).toHaveAttribute("aria-disabled", "true");
});

test("hosting from the menu starts a session without a presentation", async () => {
  global.fetch = jest.fn(async (url) => jsonResponse(
    url.endsWith("/live-session/create")
      ? { sessionId: "abc123" }
      : { liveSessions: [] },
  ));

  openMenu({ loggedIn: true, user: { id: "host" } });
  fireEvent.click(screen.getByRole("menuitem", { name: "Host a session" }));

  expect(await screen.findByText("/session/abc123")).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringMatching(/\/live-session\/create$/),
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ presentation: null, currentSlideIndex: 0, replaceActive: false }),
    }),
  );
});

test("hosting with a rejected token expires the sign-in and shows an alert", async () => {
  global.fetch = jest.fn(async (url) => url.endsWith("/live-session/create")
    ? jsonResponse({ message: "Unauthorized" }, 401)
    : jsonResponse({ liveSessions: [] }));

  openMenu({ loggedIn: true, user: { id: "host" } });
  const rejectedToken = localStorage.getItem("token");
  const expired = jest.fn();
  window.addEventListener(AUTH_EXPIRED_EVENT, expired);
  try {
    fireEvent.click(screen.getByRole("menuitem", { name: "Host a session" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your sign-in expired. Sign in again to continue.",
    );
    expect(expired).toHaveBeenCalledWith(expect.objectContaining({
      detail: { token: rejectedToken },
    }));
    expect(localStorage.getItem("token")).toBeNull();
  } finally {
    window.removeEventListener(AUTH_EXPIRED_EVENT, expired);
  }
});
