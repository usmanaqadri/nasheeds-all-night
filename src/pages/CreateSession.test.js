import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../components/AuthContext";
import CreateSession from "./CreateSession";

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  localStorage.clear();
});

function renderCreateSession(exp) {
  const token = `header.${btoa(JSON.stringify({ id: "user-1", exp }))}.signature`;
  localStorage.setItem("token", token);
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <CreateSession />
      </AuthProvider>
    </MemoryRouter>,
  );
}

test("reloading Create Session clears an expired token", async () => {
  renderCreateSession(Date.now() / 1000 - 60);

  expect(await screen.findByText("Sign in first to start a live session.")).toBeInTheDocument();
  expect(localStorage.getItem("token")).toBeNull();
});

test("a rejected session token signs the user out and asks them to sign in again", async () => {
  global.fetch = jest.fn(async (url) => {
    if (url.endsWith("/live-session/create")) return { status: 401 };
    return {
      ok: true,
      json: async () => ({ slideshows: [{ _id: "show-1", title: "Example", slides: [] }] }),
    };
  });

  renderCreateSession(Date.now() / 1000 + 60);
  fireEvent.click(await screen.findByRole("button", { name: "Start session" }));

  expect(await screen.findByText("Your sign-in expired. Sign in again to continue.")).toBeInTheDocument();
  expect(screen.getByText("Sign in first to start a live session.")).toBeInTheDocument();
  expect(localStorage.getItem("token")).toBeNull();
});
