import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "./AuthContext";
import MyModal from "./Modal";

test("the presentation slider jumps between two-line nasheed slides", () => {
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <MyModal
          open
          onClose={() => {}}
          forcePresentationMode
          nasheed={{
            engTitle: "Example nasheed",
            eng: ["First line", "Second line", "Third line"],
          }}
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
          presentationIndex={2}
          onPresentationIndexChange={onPresentationIndexChange}
          sessionMeta={{ isLeader }}
          nasheed={{ engTitle: "Example nasheed", eng: ["First", "Second", "Third"] }}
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
