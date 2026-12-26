import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import WaveSurfer from "wavesurfer.js";
import Regions from "wavesurfer.js/dist/plugins/regions.esm.js";
import { AuthProvider } from "../AuthContext";
import { deferred, id, mockHttp, response, tokenFor } from "../../testSupport/fixtures";
import { draft, line, nasheed, owner, recording } from "../../testSupport/recordings";
import { deletePerformance, uploadPerformanceAudio } from "../../utils/performanceApi";
import { classifyCueVerification } from "../../utils/performanceCueSnapshot";
import { apiCooldowns } from "../../utils/apiCooldowns";
import CreatePerformanceDialog from "./CreatePerformanceDialog";
import PerformanceManager from "./PerformanceManager";
import CueLyricsDialog from "./CueLyricsDialog";
import PerformanceWaveform from "./PerformanceWaveform";

jest.mock("wavesurfer.js", () => ({ create: jest.fn() }));
jest.mock("wavesurfer.js/dist/plugins/regions.esm.js", () => ({ create: jest.fn() }));
jest.mock("wavesurfer.js/dist/plugins/timeline.esm.js", () => ({ create: jest.fn() }));
jest.mock("wavesurfer.js/dist/plugins/zoom.esm.js", () => ({ create: jest.fn() }));

mockHttp();
const url = "https://storage.invalid/example";
const headers = { "Content-Type": "audio/mpeg", "If-None-Match": "*" };
const file = new File(["fixture"], "example.mp3", { type: "audio/mpeg" });
const pending = { ...draft, cues: [], durationMs: undefined, uploadStatus: "pending" };
const initiated = () => response({ performance: pending, uploadUrl: url, uploadHeaders: headers }, 201);
const mine = (...performances) => response({ performances });
const button = name => screen.getByRole("button", { name });
const findButton = name => screen.findByRole("button", { name });
let xhr;
const originalScroll = HTMLElement.prototype.scrollIntoView;
afterEach(() => {
  if (originalScroll) HTMLElement.prototype.scrollIntoView = originalScroll;
  else delete HTMLElement.prototype.scrollIntoView;
});
beforeEach(() => {
  localStorage.setItem("token", tokenFor({ id: owner }));
  xhr = { open: jest.fn(), send: jest.fn(), upload: {}, setRequestHeader: jest.fn(), abort: jest.fn(), status: 200 };
  jest.spyOn(window, "XMLHttpRequest").mockImplementation(() => xhr);
  jest.spyOn(window, "confirm").mockReturnValue(true);
});

test("storage PUT reports bounded progress without credentials and cleans up", async () => {
  const progress = jest.fn();
  const transfer = uploadPerformanceAudio(url, headers, file, progress);
  expect(xhr.open).toHaveBeenCalledWith("PUT", url);
  expect(xhr.withCredentials).toBe(false);
  expect(xhr.setRequestHeader.mock.calls).toEqual(Object.entries(headers));
  expect(xhr.send).toHaveBeenCalledWith(file);
  for (const loaded of [1, 4]) xhr.upload.onprogress({ lengthComputable: true, total: 3, loaded });
  expect(progress.mock.calls).toEqual([[33], [100]]);
  xhr.onload();
  await transfer;
  expect(xhr.upload.onprogress).toBeNull();
  expect(xhr.ontimeout).toBeNull();
});

test.each([["onerror", "UPLOAD_NETWORK_ERROR"], ["ontimeout", "UPLOAD_TIMEOUT"], ["onload", "UPLOAD_HTTP_ERROR"]])(
  "storage %s rejects without reporting success", async (event, code) => {
    const transfer = uploadPerformanceAudio(url, headers, file);
    xhr.status = 403;
    xhr[event]();
    await expect(transfer).rejects.toMatchObject({ code });
    expect(xhr.onload).toBeNull();
  },
);

test("rejects injected authorization, invalid timeout and pre-aborted uploads before send", async () => {
  await expect(uploadPerformanceAudio(url, { aUthorization: "unsafe" }, file))
    .rejects.toMatchObject({ code: "UPLOAD_CONFIGURATION_ERROR" });
  await expect(uploadPerformanceAudio(url, headers, file, null, { timeoutMs: 0 }))
    .rejects.toMatchObject({ code: "UPLOAD_CONFIGURATION_ERROR" });
  const controller = new AbortController();
  controller.abort();
  await expect(uploadPerformanceAudio(url, headers, file, null, { signal: controller.signal }))
    .rejects.toMatchObject({ name: "AbortError" });
  expect(xhr.send).not.toHaveBeenCalled();
});

function create() {
  const onCreated = jest.fn();
  const view = render(<AuthProvider><CreatePerformanceDialog open nasheed={nasheed}
    onCreated={onCreated} onClose={jest.fn()} /></AuthProvider>);
  fireEvent.drop(screen.getByText("Drag and drop an MP3 file"), { dataTransfer: { files: [file] } });
  fireEvent.click(button("Upload & Create"));
  return { ...view, onCreated };
}

test("lost initiation prevents accidental duplicate creation", async () => {
  fetch.mockRejectedValueOnce(new TypeError("offline"));
  const { onCreated } = create();
  const blocked = await findButton("Creation unconfirmed");
  expect(blocked).toBeDisabled();
  fireEvent.click(blocked);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(xhr.send).not.toHaveBeenCalled();
  expect(onCreated).not.toHaveBeenCalled();
});

test("lost completion retries the same id without re-uploading, confirms only ready records", async () => {
  const ready = { ...pending, uploadStatus: "ready" };
  fetch.mockResolvedValueOnce(initiated()).mockRejectedValueOnce(new TypeError("lost"))
    .mockResolvedValueOnce(response(ready));
  const { onCreated } = create();
  await waitFor(() => expect(xhr.send).toHaveBeenCalledTimes(1));
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ nasheedId: id, fileSize: file.size });
  expect(button(/Please wait/)).toBeDisabled();
  act(() => { xhr.onload(); });
  const retry = await findButton("Retry completion");
  expect(onCreated).not.toHaveBeenCalled();
  fireEvent.click(retry);
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith(ready));
  expect(fetch.mock.calls.slice(1).map(([path]) => path.endsWith("/" + draft._id + "/upload/complete")))
    .toEqual([true, true]);
  expect(xhr.send).toHaveBeenCalledTimes(1);
});

test("unmount cancels an active transfer without completion", async () => {
  fetch.mockResolvedValueOnce(initiated());
  const { unmount, onCreated } = create();
  await waitFor(() => expect(xhr.send).toHaveBeenCalled());
  unmount();
  expect(xhr.abort).toHaveBeenCalledTimes(1);
  expect(xhr.onload).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(onCreated).not.toHaveBeenCalled();
});

test("cue lyrics save only changed fields and reject stale dialog interaction", () => {
  let current = true;
  const apply = jest.fn();
  render(<CueLyricsDialog open cue={draft.cues[0]} lineMap={new Map([[line, { eng: "Original" }]])}
    onApply={apply} canInteract={() => current} />);
  fireEvent.change(screen.getByRole("textbox", { name: "English translation" }), { target: { value: "Revised" } });
  current = false;
  fireEvent.click(button("Apply changes"));
  expect(apply).not.toHaveBeenCalled();
  current = true;
  fireEvent.click(button("Apply changes"));
  expect(apply).toHaveBeenCalledWith(1000, [{ lineId: line, eng: "Revised" }]);
  fireEvent.click(button("Reset all"));
  fireEvent.click(button("Apply changes"));
  expect(apply).toHaveBeenLastCalledWith(1000, []);
});

test("verification distinguishes confirmed, unchanged, divergent and foreign persisted snapshots", () => {
  const identity = { performanceId: draft._id, userId: owner, nasheedId: id };
  const submitted = { ...draft, cues: [{ startMs: 1200, lineIds: [line] }] };
  const verify = record => classifyCueVerification(record, identity, submitted, draft);
  expect(verify({ ...submitted, cues: [{ ...submitted.cues[0], lineOverrides: [] }] })).toBe("confirmed");
  expect(verify(draft)).toBe("unchanged");
  expect(verify({ ...draft, cues: [] })).toBe("different");
  expect(verify({ ...submitted, creatorId: id })).toBe("invalid");
});

function manager(open = true) {
  return <AuthProvider><PerformanceManager nasheed={nasheed} open={open} onClose={jest.fn()} /></AuthProvider>;
}

test("cancel, publish and unpublish require confirmation and persisted visibility", async () => {
  fetch.mockResolvedValueOnce(mine(draft)).mockResolvedValueOnce(response({ ...draft, isPublic: true }))
    .mockResolvedValueOnce(response(draft));
  render(manager());
  window.confirm.mockReturnValueOnce(false);
  fireEvent.click(await findButton("Publish"));
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(button("Publish"));
  fireEvent.click(await findButton("Unpublish"));
  expect(await screen.findByText("Performance unpublished successfully.")).toBeVisible();
  expect(fetch.mock.calls.slice(1).map(([, o]) => [o.method, JSON.parse(o.body)]))
    .toEqual([["PUT", { isPublic: true }], ["PUT", { isPublic: false }]]);
});

test("mismatched publication response locks writes until a successful refresh", async () => {
  fetch.mockResolvedValueOnce(mine(draft)).mockResolvedValueOnce(response(recording))
    .mockResolvedValueOnce(mine({ ...draft, isPublic: true }));
  render(manager());
  fireEvent.click(await findButton("Publish"));
  await screen.findByText(/outcome of the visibility update/i);
  expect(button("Edit timestamps")).toBeDisabled();
  expect(screen.queryByText(/published successfully/)).toBeNull();
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Refresh" }));
  expect(await findButton("Unpublish")).toBeEnabled();
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("foreign records never expose editor actions and a reopened manager can recover", async () => {
  fetch.mockResolvedValueOnce(mine({ ...draft, creatorId: id })).mockResolvedValueOnce(mine(draft));
  const { rerender } = render(manager());
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Edit timestamps" })).toBeNull();
  rerender(manager(false));
  rerender(manager());
  expect(await findButton("Edit timestamps")).toBeEnabled();
});

test("closing during publication aborts the write and ignores late success", async () => {
  const late = deferred();
  fetch.mockResolvedValueOnce(mine(draft)).mockReturnValueOnce(late.promise).mockResolvedValueOnce(mine());
  const { rerender } = render(manager());
  fireEvent.click(await findButton("Publish"));
  rerender(manager(false));
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  rerender(manager());
  await act(async () => { late.resolve(response({ ...draft, isPublic: true })); });
  expect(await findButton("Create Performance")).toBeEnabled();
  expect(screen.queryByText(/published successfully/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Unpublish" })).toBeNull();
});

test("write cooldown blocks publication and recovers without another fetch", async () => {
  jest.useFakeTimers();
  try {
    fetch.mockResolvedValueOnce(mine(draft)).mockResolvedValueOnce(response({}, 429, {
      "RateLimit-Scope": "performance-write", "Retry-After": "2",
    }));
    const { unmount } = render(manager());
    fireEvent.click(await findButton("Publish"));
    expect(await screen.findByRole("group", { name: "Request cooldown" })).toBeVisible();
    expect(button(/^Publish/)).toBeDisabled();
    act(() => { jest.advanceTimersByTime(2000); });
    expect(button("Publish")).toBeEnabled();
    expect(fetch).toHaveBeenCalledTimes(2);
    unmount();
  } finally {
    jest.advanceTimersByTime(3000);
    apiCooldowns.getSize();
    jest.useRealTimers();
  }
});

test("delete requires sign-in, propagates denial and accepts confirmed deletion", async () => {
  localStorage.clear();
  await expect(deletePerformance(draft._id)).rejects.toMatchObject({ status: 401 });
  expect(fetch).not.toHaveBeenCalled();
  localStorage.setItem("token", "creator");
  fetch.mockResolvedValueOnce(response({ message: "Only the creator can delete this performance" }, 403))
    .mockResolvedValueOnce(response({ message: "Performance successfully deleted" }));
  await expect(deletePerformance(draft._id)).rejects.toMatchObject({ status: 403 });
  await expect(deletePerformance(draft._id)).resolves.toEqual({ message: "Performance successfully deleted" });
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/performance/" + draft._id),
    expect.objectContaining({ method: "DELETE" }));
});

function mockWave() {
  const events = {};
  const markers = [];
  const on = (event, callback) => { events[event] = callback; };
  const wave = {
    on, setTime: jest.fn(), getWrapper: () => document.createElement("div"), destroy: jest.fn(),
    registerPlugin: jest.fn(), getActivePlugins: () => [], getDuration: () => 9,
  };
  WaveSurfer.create.mockReturnValue(wave);
  Regions.create.mockReturnValue({
    on, getRegions: () => markers, clearRegions: () => { markers.length = 0; },
    addRegion: options => {
      const marker = { ...options, setOptions: jest.fn() };
      markers.push(marker);
      return marker;
    },
  });
  return { events, markers, wave };
}

test("clicking a current marker seeks to its exact cue without editing it", () => {
  const { events, markers, wave } = mockWave();
  const move = jest.fn();
  let current = true;
  const { unmount } = render(<PerformanceWaveform audioRef={{ current: new Audio() }} audioUrl="fixture"
    cues={[{ startMs: 0 }, { startMs: 3824 }]} onCueMove={move} canInteract={() => true}
    interactionGeneration={1} isInteractionGenerationCurrent={() => current} />);
  act(() => { events.ready(); });
  const marker = markers[1];
  events["region-clicked"](marker);
  expect(wave.setTime).toHaveBeenCalledWith(3.824);
  events["region-clicked"](markers[0]);
  expect(wave.setTime).toHaveBeenLastCalledWith(0);
  current = false;
  events["region-clicked"](marker);
  unmount();
  events["region-clicked"](marker);
  expect(wave.setTime).toHaveBeenCalledTimes(2);
  expect(move).not.toHaveBeenCalled();
});

test("waveform converts cue drag to milliseconds and restores stale gestures", () => {
  const { events, markers, wave } = mockWave();
  let current = true;
  const move = jest.fn(() => true);
  const { unmount } = render(<PerformanceWaveform audioRef={{ current: new Audio() }} audioUrl="fixture"
    cues={draft.cues} onCueMove={move} canInteract={() => true}
    interactionGeneration={1} isInteractionGenerationCurrent={() => current} />);
  act(() => { events.ready(); });
  const marker = markers[0];
  marker.start = 1.234;
  events["region-updated"](marker);
  expect(move).toHaveBeenCalledWith(1000, 1234, draft.cues[0], draft.cues);
  current = false;
  marker.start = 2;
  events["region-updated"](marker);
  expect(move).toHaveBeenCalledTimes(1);
  expect(marker.setOptions).toHaveBeenCalledWith({ start: 1, end: 1 });
  unmount();
  expect(wave.destroy).toHaveBeenCalled();
  events["region-updated"](marker);
  expect(move).toHaveBeenCalledTimes(1);
});

async function saveDraft(result) {
  mockWave();
  HTMLElement.prototype.scrollIntoView = jest.fn();
  jest.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(9);
  fetch.mockResolvedValueOnce(mine(draft)).mockResolvedValueOnce(response(result))
    .mockResolvedValueOnce(mine(draft));
  render(manager());
  fireEvent.click(await findButton("Edit timestamps"));
  const audio = WaveSurfer.create.mock.calls.at(-1)[0].media;
  fireEvent.loadedMetadata(audio);
  fireEvent.click(button("Save 2 cues"));
  expect(fetch.mock.calls[1][1].method).toBe("PUT");
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ durationMs: 9000, cues: draft.cues });
}

test("editor reports success only for a matching timestamp save", async () => {
  await saveDraft(draft);
  expect(await screen.findByText("Performance cues saved successfully.")).toBeVisible();
  expect(button("Save 2 cues")).toBeEnabled();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("editor locks mismatched saves until personal collection verifies the submitted snapshot", async () => {
  await saveDraft(recording);
  expect(await findButton("Verification required")).toBeDisabled();
  expect(screen.queryByText(/saved successfully/i)).toBeNull();
  fireEvent.click(button("Verify saved timestamps"));
  expect(await screen.findByText(/submitted timestamps were confirmed on the server/i)).toBeVisible();
  expect(button("Save 2 cues")).toBeEnabled();
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls[2][0]).toContain("/performance/mine?");
});
