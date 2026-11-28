import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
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
