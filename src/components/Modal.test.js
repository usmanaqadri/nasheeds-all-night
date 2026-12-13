import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "./AuthContext";
import MyModal from "./Modal";

const exampleNasheed = {
  engTitle: "Example nasheed",
  stanzas: [
    { _id: "first", lines: [{ _id: "1", eng: "First line" }, { _id: "2", eng: "Second line" }] },
    { _id: "second", lines: [{ _id: "3", eng: "Third line" }] },
  ],
  sequence: [
    { type: "stanza", stanzaId: "first" },
    { type: "stanza", stanzaId: "second" },
  ],
};

test("the presentation slider jumps between nasheed stanzas without a version marker", () => {
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <MyModal
          open
          onClose={() => {}}
          forcePresentationMode
          nasheed={exampleNasheed}
        />
      </AuthProvider>
    </MemoryRouter>,
  );

  const slider = screen.getByRole("slider", { name: "Go to slide" });
  expect(screen.getByText("1 / 2")).toBeInTheDocument();
  fireEvent.change(slider, { target: { value: "2" } });

  expect(screen.getByText("2 / 2")).toBeInTheDocument();
  expect(screen.getByText("Third line")).toBeInTheDocument();
  fireEvent.change(slider, { target: { value: "1" } });

  expect(screen.getByText("1 / 2")).toBeInTheDocument();
  expect(screen.getByText("First line")).toBeInTheDocument();
});

test("slideshow chapter markers jump to each item's first visible screen", () => {
  const verse = { arab: "", rom: "", eng: "Example verse", blockIndex: 0 };
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <MyModal
          open
          onClose={() => {}}
          forcePresentationMode
          nasheed={{
            type: "slideshow",
            engTitle: "Example slideshow",
            slides: [
              { id: "1", type: "custom", title: "Opening" },
              { id: "2", engTitle: "With introduction", showTitleIntro: true, verses: [verse] },
              { id: "3", engTitle: "Without introduction", verses: [verse] },
            ],
          }}
        />
      </AuthProvider>
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("button", { name: "With introduction, slide 2" }));
  expect(screen.getByText("2 / 4")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Without introduction, slide 4" }));
  expect(screen.getByText("4 / 4")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Opening, slide 1" }));
  expect(screen.getByText("1 / 4")).toBeInTheDocument();
});

test.each([
  [true, "end", "End session"],
  [false, "leave", "Leave session"],
])("Escape confirms the session exit (host: %s)", async (isLeader, action, buttonLabel) => {
  const onClose = jest.fn();
  const onPresentationIndexChange = jest.fn();
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <MyModal
          open
          onClose={onClose}
          forcePresentationMode
          presentationIndex={1}
          onPresentationIndexChange={onPresentationIndexChange}
          sessionMeta={{ isLeader }}
          nasheed={exampleNasheed}
        />
      </AuthProvider>
    </MemoryRouter>,
  );

  fireEvent.keyDown(document.activeElement, { key: "Escape", code: "Escape" });

  const dialog = screen.getByRole("dialog", {
    name: `Are you sure you want to ${action} the session?`,
  });
  expect(dialog).toContainElement(screen.getByRole("button", { name: buttonLabel }));
  expect(onClose).not.toHaveBeenCalled();
  expect(onPresentationIndexChange).not.toHaveBeenCalled();

  fireEvent.keyDown(document.activeElement, { key: "Escape", code: "Escape" });
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(onClose).not.toHaveBeenCalled();
});

test("starting a live session from the modal opts into replacing an active session", async () => {
  const token = `header.${btoa(JSON.stringify({ id: "host" }))}.signature`;
  const originalFetch = global.fetch;
  localStorage.setItem("token", token);
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({ sessionId: "new-code", performances: [] }),
  }));
  try {
    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AuthProvider>
          <MyModal
            open
            onClose={() => {}}
            forcePresentationMode
            nasheed={{ ...exampleNasheed, _id: "nasheed-id", isPublic: true }}
          />
        </AuthProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Start live session" }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining("/live-session/create"),
      expect.objectContaining({
        body: JSON.stringify({
          presentation: { type: "nasheed", id: "nasheed-id" },
          currentSlideIndex: 0,
          replaceActive: true,
        }),
      }),
    ));
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem("token");
  }
});
