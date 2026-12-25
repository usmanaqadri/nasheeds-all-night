import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { io } from "socket.io-client";
import { AuthProvider } from "../components/AuthContext";
import { deferred, id, mockHttp, response, tokenFor } from "../testSupport/fixtures";
import { nasheed, owner } from "../testSupport/recordings";
import { createSessionSocketRecovery } from "../utils/sessionSocketRecovery";
import { createSocketCooldownRegistry } from "../utils/sessionSocketCooldowns";
import LiveSession from "./LiveSession";

jest.mock("socket.io-client", () => ({ io: jest.fn() }));
jest.mock("@react-oauth/google", () => ({ useGoogleLogin: () => jest.fn() }));
jest.mock("../components/Modal", () => ({ nasheed, presentationIndex, onPresentationIndexChange, sessionMeta }) => (
  <section>
    <h1>{nasheed.engTitle} slide {presentationIndex + 1}</h1>
    <button onClick={() => onPresentationIndexChange(1)}>Next</button>
    {sessionMeta.isOutOfSync && <button onClick={sessionMeta.onSyncToLeader}>Sync</button>}
  </section>
));

mockHttp();
const session = {
  _id: "9".repeat(24), sessionId: "abc123", leaderUserId: owner, nasheedId: id,
  slideshowId: null, stateVersion: 1, presentationVersion: 1, currentSlideIndex: 0,
  isActive: true, startedAt: "2026-01-01T00:00:00Z",
};
const presentation = (data = { ...nasheed, sequence: Array(4).fill(nasheed.sequence).flat() }, version = 1) => response({
  sessionId: "abc123", presentationVersion: version, presentation: { type: "nasheed", nasheed: data },
});

let sockets;
let controller;
beforeEach(() => {
  jest.useFakeTimers();
  sockets = [];
  io.mockImplementation(() => {
    const listeners = new Map();
    const socket = {
      listeners, connected: false, volatile: { emit: jest.fn() },
      connect: jest.fn(), disconnect: jest.fn(() => { socket.connected = false; }),
      on: (name, fn) => {
        if (listeners.has(name)) throw new Error("Duplicate listener");
        listeners.set(name, fn);
      },
      off: (name, fn) => { if (listeners.get(name) === fn) listeners.delete(name); },
      send(name, payload) {
        if (name === "connect") socket.connected = true;
        if (name === "disconnect") socket.connected = false;
        listeners.get(name)(payload);
      },
    };
    sockets.push(socket);
    return socket;
  });
});
afterEach(() => {
  controller?.dispose();
  controller = null;
  jest.useRealTimers();
});

function start(options = {}) {
  const onSession = jest.fn();
  const onError = jest.fn();
  controller = createSessionSocketRecovery({
    sessionId: "abc123", onSession, onError, random: () => 0.5,
    cooldowns: createSocketCooldownRegistry(), ...options,
  });
  controller.start();
  return { onSession, onError };
}

test("explicit connect joins exactly once, filters rooms and ends permanently", () => {
  const { onSession } = start();
  controller.start();
  const [socket] = sockets;
  expect(io).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    autoConnect: false, reconnection: false, forceNew: true,
  }));
  expect(socket.connect).toHaveBeenCalledTimes(1);
  expect(socket.volatile.emit).not.toHaveBeenCalled();
  socket.send("connect");
  socket.send("connect");
  expect(socket.volatile.emit.mock.calls).toEqual([["join-session", { sessionId: "abc123" }]]);
  socket.send("session-joined", { ...session, sessionId: "bbb111" });
  expect(onSession).not.toHaveBeenCalled();
  socket.send("session-joined", session);
  const old = socket.listeners.get("session-updated");
  socket.send("session-ended", { sessionId: "bbb111", isActive: false });
  expect(controller.getSnapshot().state).toBe("subscribed");
  socket.send("session-ended", { sessionId: "abc123", isActive: false });
  old(session);
  expect(onSession).toHaveBeenCalledTimes(2);
  expect(controller.getSnapshot().state).toBe("ended");
  expect(socket.listeners.size).toBe(0);
  expect(jest.getTimerCount()).toBe(0);
});

test.each(["IP_JOIN_LIMIT", "SOCKET_JOIN_LIMIT", "GLOBAL_JOIN_BUSY", "SOCKET_DATABASE_TIMEOUT"])(
  "%s waits for server cooldown and respects a later extension", code => {
    const cooldowns = createSocketCooldownRegistry();
    start({ cooldowns });
    sockets[0].send("connect");
    sockets[0].send("session-error", { code, retryAfter: 5 });
    expect(sockets[0].listeners.size).toBe(0);
    jest.advanceTimersByTime(4000);
    cooldowns.record(3);
    jest.advanceTimersByTime(2999);
    expect(sockets).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    expect(controller.getSnapshot().retriesUsed).toBe(1);
  },
);

test.each(["INVALID_SESSION_CODE", "PROTECTION_CLOSED", "UNKNOWN"])(
  "terminal error %s stops retry and hides raw diagnostics", code => {
    const { onError } = start();
    sockets[0].send("connect");
    sockets[0].send("session-error", { code, message: "private diagnostic" });
    jest.advanceTimersByTime(90000);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.not.stringContaining("private") }));
    expect(controller.getSnapshot().state).toBe("failed");
    expect(sockets).toHaveLength(1);
  },
);

test("admission failure backs off exponentially, exhausts retries and releases listeners", () => {
  const { onError } = start();
  for (const ms of [2000, 4000, 8000, 16000, 30000]) {
    sockets.at(-1).send("connect_error", new Error("denied"));
    const attempts = sockets.length;
    jest.advanceTimersByTime(ms - 1);
    expect(sockets).toHaveLength(attempts);
    jest.advanceTimersByTime(1);
    expect(sockets).toHaveLength(attempts + 1);
  }
  sockets.at(-1).send("connect_error");
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "SOCKET_RETRY_EXHAUSTED" }));
  expect(controller.getSnapshot().state).toBe("exhausted");
  expect(sockets.every(s => !s.listeners.size)).toBe(true);
  expect(jest.getTimerCount()).toBe(0);
});

test("join timeout cannot resurrect a disposed room", () => {
  start();
  sockets[0].send("connect");
  const late = sockets[0].listeners.get("session-joined");
  jest.advanceTimersByTime(15000);
  expect(controller.getSnapshot().lastErrorCode).toBe("SESSION_JOIN_TIMEOUT");
  controller.dispose();
  late(session);
  jest.advanceTimersByTime(60000);
  expect(sockets).toHaveLength(1);
  expect(jest.getTimerCount()).toBe(0);
});

async function openRoom() {
  const view = render(<MemoryRouter initialEntries={["/session/ABC123"]}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <AuthProvider>
      <Routes>
        <Route path="/session/:sessionId" element={<LiveSession />} />
        <Route path="/" element={<h1>Home</h1>} />
      </Routes>
    </AuthProvider>
  </MemoryRouter>);
  await waitFor(() => expect(sockets).toHaveLength(1));
  act(() => {
    sockets[0].send("connect");
    sockets[0].send("session-joined", session);
  });
  return view;
}

test("reconnected guest follows authoritative slide, ignores stale events and browses locally", async () => {
  fetch.mockResolvedValueOnce(response({ foundLiveSession: session })).mockResolvedValueOnce(presentation());
  const { unmount } = await openRoom();
  expect(await screen.findByText("Example slide 1")).toBeVisible();
  const stale = sockets[0].listeners.get("session-updated");
  act(() => { sockets[0].send("disconnect"); });
  act(() => { jest.advanceTimersByTime(2500); });
  expect(sockets).toHaveLength(2);
  const latest = { ...session, currentSlideIndex: 4, stateVersion: 8 };
  act(() => {
    sockets[1].send("connect");
    sockets[1].send("session-joined", latest);
    stale({ ...session, stateVersion: 10 });
    sockets[1].send("session-updated", { ...session, stateVersion: 7 });
  });
  expect(screen.getByText("Example slide 5")).toBeVisible();
  fireEvent.click(screen.getByText("Next"));
  expect(screen.getByText("Example slide 2")).toBeVisible();
  act(() => { sockets[1].send("session-updated", { ...latest, currentSlideIndex: 6, stateVersion: 9 }); });
  fireEvent.click(screen.getByText("Sync"));
  expect(screen.getByText("Example slide 7")).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(sockets[1].volatile.emit.mock.calls).toEqual([["join-session", { sessionId: "abc123" }]]);
  unmount();
  expect(sockets[1].listeners.size).toBe(0);
});

test("new presentation aborts the previous load and rejects late content", async () => {
  const late = deferred();
  const replacement = { ...nasheed, _id: owner, engTitle: "Replacement" };
  fetch.mockResolvedValueOnce(response({ foundLiveSession: session })).mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(presentation(replacement, 2));
  await openRoom();
  act(() => { sockets[0].send("session-updated", {
    ...session, nasheedId: owner, stateVersion: 2, presentationVersion: 2,
  }); });
  expect(await screen.findByText("Replacement slide 1")).toBeVisible();
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => { late.resolve(presentation()); });
  expect(screen.queryByText("Example slide 1")).toBeNull();
  expect(screen.getByText("Replacement slide 1")).toBeVisible();
});

test("host submits authenticated version-bound slide change", async () => {
  localStorage.setItem("token", tokenFor({ id: owner }));
  // AuthProvider hydrates after mount, replacing the anonymous route lifecycle.
  fetch.mockImplementation(async (url, options) => {
    if (options.method === "PUT") return response({ ...session, currentSlideIndex: 1, stateVersion: 2 });
    if (url.endsWith("/presentation")) return presentation();
    if (url.endsWith("/nasheed")) return response({ nasheeds: [nasheed] });
    if (url.endsWith("/slideshow")) return response({ slideshows: [] });
    return response({ foundLiveSession: session });
  });
  await openRoom();
  fireEvent.click(await screen.findByText("Next"));
  const writes = () => fetch.mock.calls.filter(([, options]) => options.method === "PUT");
  await waitFor(() => expect(writes()).toHaveLength(1));
  const [path, update] = writes()[0];
  expect(path).toMatch(new RegExp("/live-session/" + session._id + "$"));
  expect(update.method).toBe("PUT");
  expect(update.headers.get("Authorization")).toBe("Bearer " + localStorage.getItem("token"));
  expect(JSON.parse(update.body)).toEqual({ sessionId: "abc123", currentSlideIndex: 1, presentationVersion: 1 });
});
