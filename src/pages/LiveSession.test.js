import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { act } from "react";
import { useAuth } from "../components/AuthContext";
import { getSocket } from "../utils/socket";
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

function renderSession(role) {
  const handlers = new Map();
  const socket = {
    connected: true,
    on: (event, callback) => handlers.set(event, callback),
    off: (event) => handlers.delete(event),
    emit: jest.fn(),
    disconnect: jest.fn(),
  };
  getSocket.mockReturnValue(socket);
  useAuth.mockReturnValue({ user: role ? { id: role } : null });
  api.getLiveSession.mockResolvedValue(session);
  api.loadLivePresentation.mockImplementation(async (id) => ({
    engTitle: id === "one" ? "First nasheed" : "Second nasheed",
  }));
  render(
    <MemoryRouter initialEntries={["/session/abc123"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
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
  expect(await screen.findByRole("dialog")).toHaveTextContent("First nasheed · slide 3");

  const blank = {
    ...session, nasheedId: null, currentSlideIndex: 0,
    presentationVersion: 1, stateVersion: 1,
  };
  act(() => handlers.get("session-updated")(blank));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Presentation screen")).toBeEmptyDOMElement();

  const next = { ...blank, nasheedId: "two", presentationVersion: 2, stateVersion: 2 };
  act(() => handlers.get("session-updated")(next));
  expect(await screen.findByRole("dialog")).toHaveTextContent("Second nasheed · slide 1");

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
    expect(screen.getByRole("tab", { name: "Slideshows" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search for a nasheed")).toBeInTheDocument();
    expect(screen.getByText("Live session abc123")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "End session" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("Second nasheed"));

    expect(await screen.findByRole("dialog")).toHaveTextContent("Second nasheed · slide 1");
    await waitFor(() => expect(api.updateLiveSession.mock.calls).toEqual([
      ["session-id", "test-token", { presentation: null }],
      ["session-id", "test-token", { presentation: { type: "nasheed", id: "two" } }],
    ]));
    expect(socket.disconnect).not.toHaveBeenCalled();
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem("token");
  }
});
