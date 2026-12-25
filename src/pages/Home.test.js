import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider } from "../components/AuthContext";
import Home from "./Home";

jest.mock("@react-oauth/google", () => ({
  useGoogleLogin: ({ onSuccess }) => () => onSuccess({ code: "google-code" }),
}));
jest.mock("../components/Modal", () => ({ nasheed, onClose, shareUrl }) => (
  <div role="dialog">
    {nasheed.engTitle}
    {shareUrl && <a href={shareUrl}>Share nasheed</a>}
    <button onClick={onClose}>Close nasheed</button>
  </div>
));

const token = `header.${btoa(JSON.stringify({ id: "user-1" }))}.signature`;
const originalFetch = global.fetch;
const Location = () => {
  const { pathname, search } = useLocation();
  return <span>{pathname + search}</span>;
};

afterEach(() => {
  global.fetch = originalFetch;
  localStorage.clear();
});

async function openLibrary({
  tab = "Nasheeds",
  url = "/",
  slideshows = [{ _id: "show-1", title: "Example slideshow" }],
} = {}) {
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => {
      if (url.endsWith("/user/auth")) return { token };
      if (url.includes("/slideshow")) {
        return { slideshows };
      }
      return {
        nasheeds: [{
          _id: "nasheed-1",
          engTitle: "Example Nasheed",
          slug: "example-nasheed",
          isPublic: true,
        }],
      };
    },
  }));

  render(
    <MemoryRouter
      initialEntries={[url]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthProvider>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/create/:type" element={null} />
        </Routes>
        <Location />
      </AuthProvider>
    </MemoryRouter>,
  );
  await screen.findByPlaceholderText("Search for a nasheed");
  if (tab === "Slideshows") {
    fireEvent.click(screen.getByRole("tab", { name: tab }));
  }
}

async function searchWithoutMatches(tab) {
  await openLibrary({ tab });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "unmatched" } });
}

test("a signed-in user can open the add page from an empty search", async () => {
  localStorage.setItem("token", token);
  await searchWithoutMatches();

  const card = screen.getByRole("link", { name: "Add a new nasheed" });
  expect(card).toContainElement(screen.getByText("No nasheeds found"));
  fireEvent.click(screen.getByText("No nasheeds found"));

  expect(await screen.findByText("/create/nasheed")).toBeInTheDocument();
});

test("a guest goes to the add page after successful sign-in", async () => {
  await searchWithoutMatches();

  const card = screen.getByRole("button", { name: "Sign in to add a nasheed" });
  expect(card).toContainElement(screen.getByText("No nasheeds found"));
  fireEvent.click(screen.getByText("No nasheeds found"));

  expect(await screen.findByText("/create/nasheed")).toBeInTheDocument();
  expect(localStorage.getItem("token")).toBe(token);
});

test.each([
  [true, "link", "Create a slideshow"],
  [false, "button", "Sign in to create a slideshow"],
])("an empty slideshow search opens the editor (signed in: %s)", async (signedIn, role, action) => {
  if (signedIn) localStorage.setItem("token", token);
  await searchWithoutMatches("Slideshows");

  const heading = screen.getByText("No slideshows found");
  expect(screen.getByRole(role, { name: action })).toContainElement(heading);
  fireEvent.click(heading);

  expect(await screen.findByText("/create/slideshow")).toBeInTheDocument();
  expect(localStorage.getItem("token")).toBe(token);
});

test("a signed-in user with an empty slideshow library can click the card to create one", async () => {
  localStorage.setItem("token", token);
  await openLibrary({ tab: "Slideshows", slideshows: [] });

  const heading = screen.getByText("You don’t have any slideshows yet");
  expect(screen.getByRole("link", { name: "Create a slideshow" })).toContainElement(heading);
  fireEvent.click(heading);

  expect(await screen.findByText("/create/slideshow")).toBeInTheDocument();
});

test("a guest can open a shared nasheed and close it without clearing unrelated URL parameters", async () => {
  await openLibrary({ url: "/?nasheed=example-nasheed&from=share" });

  expect(screen.getByRole("dialog")).toHaveTextContent("Example Nasheed");
  expect(screen.getByRole("link", { name: "Share nasheed" })).toHaveAttribute(
    "href",
    `${window.location.origin}/?nasheed=example-nasheed`,
  );
  fireEvent.click(screen.getByRole("button", { name: "Close nasheed" }));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("/?from=share")).toBeInTheDocument();
});

test("home shows a dismissible notice after a live session ends", async () => {
  await openLibrary({ url: { pathname: "/", state: { liveSessionEnded: true } } });

  const notice = screen.getByRole("status");
  expect(notice).toHaveTextContent("This live session has ended");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(notice).not.toBeInTheDocument());
  expect(await screen.findByPlaceholderText("Search for a nasheed")).toBeInTheDocument();
});
