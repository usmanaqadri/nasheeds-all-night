import { id } from "./fixtures";

export const owner = "1".repeat(24);
export const line = "2".repeat(24);
export const summary = {
  _id: "3".repeat(24), nasheedId: id, title: "Public take", creatorId: owner,
  isPublic: true, durationMs: 9000, uploadStatus: "ready",
  source: { provider: "s3", key: "performances/example/10.mp3" },
};
export const recording = {
  ...summary,
  cues: [{ startMs: 1000, lineIds: [line] }, { startMs: 5000, lineIds: ["4".repeat(24)] }],
};
export const draft = {
  ...recording, _id: "5".repeat(24), title: "Private take", isPublic: false,
  source: { provider: "s3", key: "performances/example/2.mp3" },
};
export const nasheed = {
  _id: id, engTitle: "Example", slug: "example", isPublic: true, creatorId: owner,
  stanzas: recording.cues.map(({ lineIds }, i) => ({
    _id: String(6 + i).repeat(24), lines: [{ _id: lineIds[0], eng: i ? "Last verse" : "Opening verse" }],
  })),
  sequence: [6, 7].map(n => ({ type: "stanza", stanzaId: String(n).repeat(24) })),
};

export function fakeAudio() {
  const audio = Object.assign(new EventTarget(), {
    paused: true, duration: 9, currentTime: 0, load: jest.fn(), removeAttribute: jest.fn(),
    play: jest.fn(async () => {
      audio.paused = false;
      audio.dispatchEvent(new Event("playing"));
    }),
    pause: jest.fn(() => {
      audio.paused = true;
      audio.dispatchEvent(new Event("pause"));
    }),
  });
  return audio;
}
