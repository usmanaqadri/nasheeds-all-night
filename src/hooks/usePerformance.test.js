import "@testing-library/jest-dom";
import { StrictMode } from "react";
import { act, renderHook, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../components/AuthContext";
import Modal from "../components/Modal";
import { deferred, id, mockHttp, response, tokenFor } from "../testSupport/fixtures";
import { draft, fakeAudio, nasheed, owner, recording, summary } from "../testSupport/recordings";
import { baseURL } from "../utils/constants";
import usePerformance from "./usePerformance";

mockHttp();
const props = { enabled: true, nasheedId: id };
const signed = { ...props, token: "synthetic", userId: owner };
const collection = (...performances) => response({ performances });
const detail = foundPerformance => response({ foundPerformance });
const path = baseURL + "/performance";
let players;
beforeEach(() => {
  players = [];
  jest.spyOn(window, "Audio").mockImplementation(() => {
    const player = fakeAudio();
    players.push(player);
    return player;
  });
});
afterEach(() => jest.useRealTimers());

function openModal() {
  return render(<StrictMode>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider><Modal open forcePresentationMode nasheed={nasheed} onClose={jest.fn()} /></AuthProvider>
    </MemoryRouter>
  </StrictMode>);
}

test("opening the modal with digit-containing ObjectId issues a real anonymous retrieval in StrictMode", async () => {
  fetch.mockImplementation(async url => url === path + "?nasheedId=" + id
    ? collection(summary) : detail(recording));
  const { unmount } = openModal();
  expect(await screen.findByRole("button", { name: "Play performance" })).toBeEnabled();
  const requests = fetch.mock.calls.filter(([url]) => url === path + "?nasheedId=" + id);
  expect(requests.length).toBeGreaterThanOrEqual(2);
  expect(requests[0][1].signal.aborted).toBe(true);
  expect(requests.at(-1)[1].signal.aborted).toBe(false);
  expect(fetch.mock.calls.at(-1)[0]).toBe(path + "/" + summary._id);
  for (const [, options] of fetch.mock.calls) expect(options.headers.has("Authorization")).toBe(false);
  unmount();
  expect(requests.at(-1)[1].signal.aborted).toBe(true);
  expect(players[0].removeAttribute).toHaveBeenCalledWith("src");
});

test.each(["", id.slice(1), "z" + id.slice(1), id + "0", null])("invalid id %s sends nothing", nasheedId => {
  renderHook(() => usePerformance({ ...props, nasheedId }));
  expect(fetch).not.toHaveBeenCalled();
});

test("deduplicates numeric filename order, prefers public audio, uses mine snapshot and clears logout", async () => {
  localStorage.setItem("token", signed.token);
  fetch.mockResolvedValueOnce(collection(summary)).mockResolvedValueOnce(collection(recording, draft))
    .mockResolvedValueOnce(detail(recording)).mockResolvedValueOnce(collection());
  const { result, rerender } = renderHook(usePerformance, { initialProps: signed });
  await waitFor(() => expect(result.current.performance).toEqual(recording));
  expect(result.current.performances).toEqual([draft, summary]);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    path + "?nasheedId=" + id, path + "/mine?nasheedId=" + id, path + "/" + summary._id,
  ]);
  expect(fetch.mock.calls.map(([, o]) => o.headers.get("Authorization"))).toEqual([null, "Bearer synthetic", null]);
  const old = result.current;
  expect(old.selectPerformance("missing")).toBe(false);
  act(() => { expect(old.selectPerformance(draft._id)).toBe(true); });
  expect(old.selectPerformance(summary._id)).toBe(false);
  expect(result.current.performance).toEqual(draft);
  expect(players[0].load).toHaveBeenCalled();
  expect(players[1].src).toContain(draft.source.key);
  expect(fetch).toHaveBeenCalledTimes(3);
  const privateView = result.current;
  localStorage.clear();
  rerender(props);
  expect(privateView.selectPerformance(draft._id)).toBe(false);
  expect(result.current.performance).toBeNull();
  expect(players[1].removeAttribute).toHaveBeenCalledWith("src");
  await waitFor(() => expect(result.current.loadingPerformances).toBe(false));
  expect(result.current.performances).toEqual([]);
});

test.each([
  ["foreign nasheed", [{ ...summary, nasheedId: owner }]],
  ["private leak", [draft]], ["duplicate", [summary, summary]],
  ["traversal", [{ ...summary, source: { key: "performances/../bad.mp3" } }]],
  ["encoded path", [{ ...summary, source: { key: "performances/a%2fb.mp3" } }]],
  ["pending", [{ ...summary, uploadStatus: "pending" }]],
])("rejects %s collection without requesting detail", async (_, records) => {
  fetch.mockResolvedValue(collection(...records));
  const { result } = renderHook(() => usePerformance(props));
  await waitFor(() => expect(result.current.publicCollectionFeedback).toBeTruthy());
  expect(result.current.performances).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(players).toHaveLength(0);
});

test.each([
  ["identity", { _id: owner }], ["owner", { creatorId: id }], ["changed key", { source: draft.source }],
  ["visibility", { isPublic: false }], ["missing cues", { cues: [] }],
  ["unordered cues", { cues: [...recording.cues].reverse() }],
  ["out of bounds", { cues: [{ startMs: 9000, lineIds: [] }] }],
])("invalid detail %s cannot play, retry accepts a verified response", async (_, change) => {
  fetch.mockResolvedValueOnce(collection(summary)).mockResolvedValueOnce(detail({ ...recording, ...change }))
    .mockResolvedValueOnce(detail(recording));
  const { result } = renderHook(() => usePerformance(props));
  await waitFor(() => expect(result.current.detailFeedback).toBeTruthy());
  expect(players).toHaveLength(0);
  const retry = result.current.retryDetail;
  await act(async () => { await retry(); });
  expect(result.current.performance).toEqual(recording);
  expect(retry()).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("public failure preserves draft and a bounded retry keeps its selection", async () => {
  localStorage.setItem("token", signed.token);
  fetch.mockResolvedValueOnce(response({}, 503)).mockResolvedValueOnce(collection(draft))
    .mockResolvedValueOnce(collection(summary));
  const { result, unmount } = renderHook(() => usePerformance(signed));
  await waitFor(() => expect(result.current.performance).toEqual(draft));
  const retry = result.current.retryPublicCollection;
  await act(async () => {
    const pending = retry();
    expect(retry()).toBe(false);
    await pending;
  });
  expect(result.current.performances).toEqual([draft, summary]);
  expect(result.current.performance).toEqual(draft);
  unmount();
  expect(retry()).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("foreign draft fails independently, retry leaves legacy public audio intact", async () => {
  localStorage.setItem("token", signed.token);
  const legacy = { ...summary, uploadStatus: undefined, source: { key: summary.source.key } };
  fetch.mockResolvedValueOnce(collection(legacy)).mockResolvedValueOnce(collection({ ...draft, creatorId: id }))
    .mockResolvedValueOnce(detail({ ...recording, ...legacy })).mockResolvedValueOnce(collection(draft));
  const { result } = renderHook(() => usePerformance(signed));
  await waitFor(() => expect(result.current.performance).toBeTruthy());
  expect(result.current.privateCollectionFeedback).toBeTruthy();
  expect(result.current.performances).toEqual([legacy]);
  await act(async () => { await result.current.retryPrivateCollection(); });
  expect(result.current.performances).toEqual([draft, legacy]);
  expect(players).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(4);
});

test.each(["close", "switch", "logout"])("late collection cannot repopulate after %s", async action => {
  localStorage.setItem("token", signed.token);
  const late = deferred();
  fetch.mockResolvedValueOnce(collection()).mockReturnValueOnce(late.promise).mockResolvedValue(collection());
  const { result, rerender } = renderHook(usePerformance, { initialProps: signed });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  const previous = result.current;
  const signal = fetch.mock.calls[1][1].signal;
  if (action === "logout") localStorage.clear();
  rerender(action === "logout" ? props : action === "close" ? { ...signed, enabled: false } : { ...signed, nasheedId: owner });
  expect(signal.aborted).toBe(true);
  await act(async () => { late.resolve(collection(draft)); });
  expect(previous.retryPrivateCollection()).toBe(false);
  expect(result.current.performances).toEqual([]);
  expect(result.current.privateCollectionFeedback).toBeNull();
});

test.each([true, false])("superseded detail cannot replace the new selection (success %s)", async success => {
  const late = deferred();
  const second = { ...summary, _id: draft._id, source: { key: "performances/example/11.mp3" } };
  fetch.mockResolvedValueOnce(collection(summary, second)).mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(detail({ ...recording, ...second }));
  const { result } = renderHook(() => usePerformance(props));
  await waitFor(() => expect(result.current.loadingPerformance).toBe(true));
  const old = result.current;
  act(() => { old.selectPerformance(second._id); });
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => { if (success) late.resolve(detail(recording)); else late.reject(new Error("offline")); });
  expect(result.current.performance._id).toBe(second._id);
  expect(result.current.detailFeedback).toBeNull();
  expect(old.selectPerformance(summary._id)).toBe(false);
  expect(players).toHaveLength(1);
});

test("intro, pause, resume, cue boundaries, seek, error, end and teardown", async () => {
  jest.useFakeTimers();
  fetch.mockResolvedValueOnce(collection(summary)).mockResolvedValueOnce(detail(recording));
  const { result, unmount } = renderHook(() => usePerformance(props));
  await waitFor(() => expect(result.current.performance).toBeTruthy());
  const [audio] = players;
  const remove = jest.spyOn(audio, "removeEventListener");
  const toggle = () => act(async () => { await result.current.togglePlayback(); });
  await toggle();
  act(() => { jest.advanceTimersByTime(1999); });
  expect(audio.play).not.toHaveBeenCalled();
  await toggle();
  act(() => { jest.advanceTimersByTime(2000); });
  expect(audio.play).not.toHaveBeenCalled();
  await toggle();
  act(() => { jest.advanceTimersByTime(2000); });
  expect(audio.play).toHaveBeenCalledTimes(1);
  for (const [time, cue] of [[0.999, -1], [1, 0], [5, 1]]) {
    audio.currentTime = time;
    act(() => { audio.dispatchEvent(new Event("timeupdate")); });
    expect(result.current.activeCueIndex).toBe(cue);
  }
  await act(async () => { await result.current.seekToTime(3456); });
  expect(audio.currentTime).toBe(3.456);
  expect(result.current.activeCueIndex).toBe(0);
  expect(result.current.isPlaying).toBe(true);
  expect(audio.play).toHaveBeenCalledTimes(1);
  await toggle();
  expect(result.current.isPlaying).toBe(false);
  await act(async () => { await result.current.seekToTime(5678); });
  expect(audio.currentTime).toBe(5.678);
  expect(result.current.activeCueIndex).toBe(1);
  expect(result.current.isPlaying).toBe(false);
  act(() => { result.current.seekToCue(0); });
  expect(audio.currentTime).toBe(1);
  await toggle();
  expect(result.current.isPlaying).toBe(true);
  act(() => { audio.dispatchEvent(new Event("error")); });
  expect(result.current.error).toMatch(/unable to play/i);
  act(() => { audio.dispatchEvent(new Event("ended")); });
  expect(result.current.activeCueIndex).toBe(2);
  act(() => { result.current.stop(); });
  expect(audio.currentTime).toBe(0);
  expect(result.current.isActive).toBe(false);
  act(() => { result.current.seekToIntro(true); });
  unmount();
  jest.advanceTimersByTime(3000);
  expect(audio.play).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledTimes(6);
  expect(audio.load).toHaveBeenCalled();
});

test.each([true, false])("modal resets slide only for accepted draft selection (accepted %s)", async accepted => {
  localStorage.setItem("token", tokenFor({ id: owner }));
  fetch.mockImplementation(async url => {
    if (url.includes("/mine?")) return collection(draft);
    return url.includes("?") ? collection(summary) : detail(recording);
  });
  openModal();
  await screen.findByRole("button", { name: "Select performance" });
  fireEvent.change(screen.getByRole("slider"), { target: { value: "2" } });
  expect(screen.getByText("Last verse")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Select performance" }));
  const item = await screen.findByRole("menuitem", { name: /Private take/ });
  if (!accepted) localStorage.clear();
  fireEvent.click(item);
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await screen.findByRole("button", { name: "Play performance" });
  expect(screen.getByText(accepted ? "Opening verse" : "Last verse")).toBeInTheDocument();
});

test("closing while detail is pending aborts the request and prevents late audio", async () => {
  const pending = deferred();
  fetch.mockResolvedValueOnce(collection(summary)).mockReturnValueOnce(pending.promise);
  const { result, rerender } = renderHook(usePerformance, { initialProps: props });
  await waitFor(() => expect(result.current.loadingPerformance).toBe(true));
  const previous = result.current;
  rerender({ ...props, enabled: false });
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => { pending.resolve(detail(recording)); });
  expect(previous.selectPerformance(recording._id)).toBe(false);
  expect(result.current.performance).toBeNull();
  expect(players).toHaveLength(0);
});

test("a retained retry cannot request another nasheed after a switch", async () => {
  fetch.mockResolvedValueOnce(response({}, 500)).mockResolvedValueOnce(collection());
  const { result, rerender } = renderHook(usePerformance, { initialProps: props });
  await waitFor(() => expect(result.current.publicCollectionFeedback).toBeTruthy());
  const stale = result.current.retryPublicCollection;
  rerender({ ...props, nasheedId: owner });
  await waitFor(() => expect(result.current.loadingPerformances).toBe(false));
  expect(stale()).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(result.current.publicCollectionFeedback).toBeNull();
});
