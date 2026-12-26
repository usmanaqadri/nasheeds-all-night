import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { act } from "react";
import { useAuth } from "../components/AuthContext";
import { createSessionSocket } from "../utils/socket";
import * as api from "../utils/liveSession";
import LiveSession from "./LiveSession";

jest.mock("../components/AuthContext");
jest.mock("@react-oauth/google", () => ({ useGoogleLogin: () => jest.fn() }));
jest.mock("../utils/liveSession");
jest.mock("../utils/socket");
jest.mock("../components/Modal", () => ({ nasheed, presentationIndex, sessionMeta }) => (
  <div role="dialog">
    {nasheed.engTitle} · slide {presentationIndex + 1}
    {sessionMeta.onClosePresentation && (
      <button onClick={sessionMeta.onClosePresentation}>Close presentation</button>
    )}
  </div>
));

const session = {
  _id: "session-id", sessionId: "abc123", leaderUserId: "host",
  isActive: true, nasheedId: "one", currentSlideIndex: 2,
  presentationVersion: 0, stateVersion: 0,
};

afterEach(() => {
  jest.resetAllMocks();
  localStorage.clear();
});

function renderSession(role) {
  if (role) localStorage.setItem("token", "test-token");
  const handlers = new Map();
  const socket = {
    connected: false,
    connect: jest.fn(() => {
      socket.connected = true;
      handlers.get("connect")();
    }),
    on: (event, callback) => handlers.set(event, callback),
    off: (event, listener) => {
      if (handlers.get(event) === listener) handlers.delete(event);
    },
    emit: jest.fn(),
    disconnect: jest.fn(() => { socket.connected = false; }),
  };
  socket.volatile = socket;
  socket.emit.mockImplementation((event, payload) => {
    if (event === "join-session" && payload.sessionId === session.sessionId) {
      handlers.get("session-joined")(session);
    }
  });
  createSessionSocket.mockReturnValue(socket);
  useAuth.mockReturnValue({ user: role ? { id: role } : null });
  api.getLiveSession.mockResolvedValue(session);
  api.loadLivePresentation
    .mockResolvedValueOnce({
      sessionId: session.sessionId, presentationVersion: 0,
      data: { _id: "one", engTitle: "First nasheed" },
    })
    .mockResolvedValueOnce({
      sessionId: session.sessionId, presentationVersion: 2,
      data: { _id: "two", engTitle: "Second nasheed" },
    });
  render(
    <MemoryRouter initialEntries={["/session/abc123"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <header><div id="header-session-slot" /></header>
      <Routes>
        <Route path="/session/:sessionId" element={<LiveSession />} />
        <Route path="/" element={<h1>Home page</h1>} />
      </Routes>
    </MemoryRouter>,
  );
  return { socket, handlers };
}

test("a guest stays in the room while presentations clear and change", async () => {
  const { socket, handlers } = renderSession();
  expect(await screen.findByText("First nasheed · slide 3")).toBeInTheDocument();

  expect(socket.connect).toHaveBeenCalledTimes(1);
  expect(api.loadLivePresentation).toHaveBeenCalledWith("abc123", expect.any(AbortSignal));

  const blank = {
    ...session, nasheedId: null, currentSlideIndex: 0,
    presentationVersion: 1, stateVersion: 1,
  };
  act(() => handlers.get("session-updated")(blank));
  expect(screen.getByRole("dialog", { name: "Presentation screen" })).toBeEmptyDOMElement();
  expect(screen.queryByRole("button", { name: /copy link|leave session/i })).not.toBeInTheDocument();

  const next = { ...blank, nasheedId: "two", presentationVersion: 2, stateVersion: 2 };
  act(() => handlers.get("session-updated")(next));
  expect(await screen.findByText("Second nasheed · slide 1")).toBeInTheDocument();

  act(() => handlers.get("session-updated")({ ...next, currentSlideIndex: 1, stateVersion: 3 }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Second nasheed · slide 2");
  expect(socket.emit.mock.calls).toEqual([["join-session", { sessionId: "abc123" }]]);
});

test("a guest returns home automatically when the host ends the session", async () => {
  const { socket, handlers } = renderSession();
  expect(await screen.findByRole("dialog")).toBeInTheDocument();

  act(() => handlers.get("session-ended")({ ...session, isActive: false }));

  expect(await screen.findByRole("heading", { name: "Home page" })).toBeInTheDocument();
  expect(socket.disconnect).toHaveBeenCalled();
  expect(handlers.size).toBe(0);
});

test("a host can close the presentation and use the home library in the same session", async () => {
  localStorage.setItem("token", "test-token");
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => url.includes("/slideshow")
      ? { slideshows: [] }
      : { nasheeds: [{ _id: "two", engTitle: "Second nasheed", isPublic: true }] },
  }));
  try {
    const blank = {
      ...session, nasheedId: null, currentSlideIndex: 0,
      presentationVersion: 1, stateVersion: 1,
    };
    api.updateLiveSession
      .mockResolvedValueOnce(blank)
      .mockResolvedValueOnce({ ...blank, nasheedId: "two", presentationVersion: 2, stateVersion: 2 });
    const { socket } = renderSession("host");

    fireEvent.click(await screen.findByRole("button", { name: "Close presentation" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("tab", { name: "Slideshows" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search for a nasheed")).toBeInTheDocument();
    expect(screen.getByRole("banner")).toContainElement(screen.getByText("abc123"));
    expect(screen.getByRole("banner")).toContainElement(screen.getByRole("button", { name: "Share session" }));
    expect(screen.getByRole("button", { name: "End session" })).toBeInTheDocument();
    fireEvent.click(await screen.findByText("Second nasheed"));

    expect(await screen.findByText("Second nasheed · slide 1")).toBeInTheDocument();
    await waitFor(() => expect(api.updateLiveSession.mock.calls).toEqual([
      [session, { presentation: null }, expect.any(AbortSignal)],
      [blank, { presentation: { type: "nasheed", id: "two" } }, expect.any(AbortSignal)],
    ]));
    expect(socket.disconnect).not.toHaveBeenCalled();
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem("token");
  }
});

test("a host must confirm before ending their session to join another", async () => {
  localStorage.setItem("token", "test-token");
  try {
    api.getHostedLiveSession.mockResolvedValue({ _id: "old-session", sessionId: "old123", isActive: true });
    api.endLiveSession.mockResolvedValue({});
    const { socket } = renderSession("another-host");

    expect(await screen.findByRole("dialog", { name: "End your current session and join?" }))
      .toBeInTheDocument();
    expect(socket.emit).not.toHaveBeenCalled();
    expect(api.endLiveSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "End and Join" }));

    expect(await screen.findByText("First nasheed · slide 3")).toBeInTheDocument();
    expect(api.endLiveSession).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "old-session", sessionId: "old123" }),
      expect.any(AbortSignal),
    );
    expect(socket.emit).toHaveBeenCalledWith("join-session", { sessionId: "abc123" });
  } finally {
    localStorage.removeItem("token");
  }
});

test("a stale host modal returns home when a write and session lookup both return 404", async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => url.includes("/slideshow") ? { slideshows: [] } : { nasheeds: [] },
  }));
  try {
    renderSession("host");
    const close = await screen.findByRole("button", { name: "Close presentation" });
    api.updateLiveSession.mockRejectedValueOnce(Object.assign(new Error("Not found"), { status: 404 }));
    api.getLiveSession.mockRejectedValueOnce(Object.assign(new Error("Not found"), { status: 404 }));
    const lookups = api.getLiveSession.mock.calls.length;
    fireEvent.click(close);

    expect(await screen.findByRole("heading", { name: "Home page" })).toBeInTheDocument();
    expect(api.updateLiveSession).toHaveBeenCalledTimes(1);
    expect(api.getLiveSession).toHaveBeenCalledTimes(lookups + 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test.each([404, 410])("opening an unavailable session (%s) redirects home", async (status) => {
  api.getLiveSession.mockRejectedValueOnce(Object.assign(new Error("Session unavailable"), { status }));
  const { socket } = renderSession();

  expect(await screen.findByRole("heading", { name: "Home page" })).toBeInTheDocument();
  expect(socket.emit).not.toHaveBeenCalled();
});
