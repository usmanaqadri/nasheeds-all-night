import "@testing-library/jest-dom";
import { deserialize, serialize } from "v8";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "../components/AuthContext";
import NasheedBoard from "../components/NasheedBoard";
import { apiCooldowns } from "../utils/apiCooldowns";
import { deferred, id, mockHttp, response, tokenFor } from "../testSupport/fixtures";
import { nasheed, owner } from "../testSupport/recordings";
import Create from "./Create";
import Edit from "./Edit";
import Home from "./Home";
import CreateSlideshow from "./CreateSlideshow";

jest.mock("@react-oauth/google", () => ({ useGoogleLogin: () => jest.fn() }));
jest.mock("../components/performance/PerformanceManager", () => () => null);

mockHttp();
const first = {
  ...nasheed, arabTitle: "ذكر", refrains: [], footnotes: [], tags: [], alternateTitles: [],
  performers: [], language: ["ar"], description: "", poet: "", recordings: [],
  stanzas: nasheed.stanzas.map(stanza => ({
    ...stanza, lines: stanza.lines.map(l => ({ ...l, arab: "ذكر", rom: "Dhikr", language: "ar" })),
  })),
};
const second = { ...first, _id: "8".repeat(24), slug: "second", engTitle: "Second" };
const moderator = { id: "a".repeat(24), admin: true };
const author = { id: owner };
const found = foundNasheed => response({ foundNasheed });
const button = name => screen.getByRole("button", { name });
const change = (element, value) => fireEvent.change(element, { target: { value } });
const writes = () => fetch.mock.calls.filter(([, o]) => ["PUT", "POST"].includes(o.method));

const savedClone = global.structuredClone;
const savedCrypto = global.crypto;
const savedScroll = HTMLElement.prototype.scrollTo;
beforeAll(() => {
  // jsdom lacks the browser clone, random-id and scrolling APIs used by these editors.
  if (!savedClone) global.structuredClone = value => deserialize(serialize(value));
  if (!savedCrypto) {
    let n = 0;
    global.crypto = { getRandomValues: bytes => bytes.fill(++n) };
  }
  HTMLElement.prototype.scrollTo = jest.fn();
});
afterAll(() => {
  if (!savedClone) delete global.structuredClone;
  if (!savedCrypto) delete global.crypto;
  if (savedScroll) HTMLElement.prototype.scrollTo = savedScroll;
  else delete HTMLElement.prototype.scrollTo;
});

function Navigation() {
  const { signOut, setUser } = useAuth();
  return <>
    <span>{useLocation().pathname}</span>
    <button onClick={signOut}>Sign out fixture</button>
    <button onClick={() => {
      localStorage.setItem("token", tokenFor(moderator));
      setUser(moderator);
    }}>Change account</button>
    <Link to="/second">Switch record</Link>
  </>;
}

function visit(path, user = author) {
  if (user) localStorage.setItem("token", tokenFor(user));
  return render(<MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <AuthProvider>
      <Navigation />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/:slug" element={<Edit />} />
        <Route path="/create/nasheed" element={<Create />} />
        <Route path="/create/slideshow/:id?" element={<CreateSlideshow />} />
      </Routes>
    </AuthProvider>
  </MemoryRouter>);
}

test("library search and logout remove private cards before anonymous reload finishes", async () => {
  const reload = deferred();
  const privateCard = { ...second, isPublic: false };
  fetch.mockImplementation(async (url, options) => {
    if (url.endsWith("/slideshow")) return response({ slideshows: [] });
    return options.headers.has("Authorization") ? response({ nasheeds: [first, privateCard] }) : reload.promise;
  });
  visit("/");
  await screen.findByText("Second");
  change(screen.getByRole("textbox"), "Second");
  expect(screen.queryByText("Example")).toBeNull();
  fireEvent.click(button("Sign out fixture"));
  expect(screen.queryByText("Second")).toBeNull();
  await act(async () => { reload.resolve(response({ nasheeds: [first] })); });
  expect(await screen.findByText("Example")).toBeVisible();
  expect(screen.queryByText("Second")).toBeNull();
});

test("board supports keyboard activation but ignores repeats and disabled activation", () => {
  const select = jest.fn();
  const view = disabled => <NasheedBoard nasheeds={[first]} disabled={disabled} onClick={() => select} />;
  const { rerender } = render(view(false));
  const card = button(/Example/);
  fireEvent.keyDown(card, { key: "Enter", repeat: true });
  fireEvent.keyDown(card, { key: " " });
  expect(select).toHaveBeenCalledTimes(1);
  rerender(view(true));
  fireEvent.click(card);
  fireEvent.keyDown(card, { key: "Enter" });
  expect(select).toHaveBeenCalledTimes(1);
});

test.each([
  ["guest", null, true, false], ["ordinary", { id: moderator.id }, true, false],
  ["owner", author, false, true], ["moderator", moderator, true, true],
  ["private non-owner admin", moderator, false, false],
])("%s edit controls respect ownership and visibility", async (_, user, isPublic, allowed) => {
  // Even an unexpected private payload must not enable non-owner controls.
  fetch.mockImplementation(async () => found({ ...first, isPublic }));
  visit("/example", user);
  await screen.findByText("Opening verse");
  expect(Boolean(screen.queryByRole("button", { name: "Edit" }))).toBe(allowed);
  expect(screen.queryByRole("button", { name: /delete nasheed/i })).toBeNull();
  expect(writes()).toHaveLength(0);
});

test("public moderation sends editable content only, blocks double save and displays server confirmation", async () => {
  const pending = deferred();
  fetch.mockImplementation(async (_, o) => o.method === "PUT" ? pending.promise : found(first));
  visit("/example", moderator);
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  change(screen.getByPlaceholderText("English title"), "Revised");
  fireEvent.click(button("Save"));
  const busy = button(/Saving/);
  expect(busy).toBeDisabled();
  fireEvent.click(busy);
  expect(writes()).toHaveLength(1);
  const [path, options] = writes()[0];
  expect(path.endsWith("/nasheed/" + id)).toBe(true);
  const body = JSON.parse(options.body);
  expect(body.engTitle).toBe("Revised");
  for (const key of ["isPublic", "creatorId", "slug", "_id"]) expect(body).not.toHaveProperty(key);
  await act(async () => { pending.resolve(response({ ...first, engTitle: "Revised" })); });
  expect(await screen.findByText("Nasheed updated successfully.")).toBeVisible();
  expect(button("Edit")).toBeEnabled();
});

test("creation validates titles, defaults private and follows server-generated collision slug", async () => {
  const created = { ...first, slug: "example-2", isPublic: false };
  fetch.mockImplementation(async (_, o) => o.method === "POST" ? response(created) : found(created));
  visit("/create/nasheed");
  fireEvent.click(button("Create Nasheed"));
  expect(screen.getByText("Both titles are required.")).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
  change(screen.getByPlaceholderText("Arabic / Urdu title"), "ذكر");
  change(screen.getByPlaceholderText("English title"), "Example");
  fireEvent.click(button("Create Nasheed"));
  expect(await screen.findByText("/example-2")).toBeVisible();
  await screen.findByText("Opening verse");
  const payload = JSON.parse(writes()[0][1].body);
  expect(payload).toMatchObject({ engTitle: "Example", isPublic: false });
  expect(payload).not.toHaveProperty("slug");
  expect(payload).not.toHaveProperty("creatorId");
});

test("navigating to another slug aborts stale reads", async () => {
  const previous = deferred();
  fetch.mockImplementation(async url => url.endsWith("/second") ? found(second) : previous.promise);
  visit("/example");
  const signal = fetch.mock.calls.at(-1)[1].signal;
  fireEvent.click(screen.getByText("Switch record"));
  expect(await screen.findByText("Second")).toBeVisible();
  expect(signal.aborted).toBe(true);
  await act(async () => { previous.resolve(found(first)); });
  expect(screen.queryByText("Example")).toBeNull();
});

test("a late nasheed save cannot replace the next slug's editor", async () => {
  const pending = deferred();
  fetch.mockImplementation(async (url, o) => {
    if (o.method === "PUT") return pending.promise;
    return found(url.endsWith("/second") ? second : first);
  });
  visit("/example");
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  fireEvent.click(button("Save"));
  expect(writes()).toHaveLength(1);
  fireEvent.click(screen.getByText("Switch record"));
  await screen.findByText("Second");
  await act(async () => { pending.resolve(response(first)); });
  expect(screen.getByText("/second")).toBeVisible();
  expect(screen.queryByText("Example")).toBeNull();
  expect(screen.getByText("Second")).toBeVisible();
});

test("a 429 retains the nasheed draft and allows saving again only after expiry", async () => {
  jest.useFakeTimers();
  try {
    fetch.mockImplementation(async (_, o) => o.method === "PUT"
      ? response({}, 429, { "RateLimit-Scope": "nasheed-write", "Retry-After": "3" }) : found(first));
    const { unmount } = visit("/example");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    change(screen.getByPlaceholderText("English title"), "Keep me");
    fireEvent.click(button("Save"));
    await screen.findByRole("group", { name: "Request cooldown" });
    expect(button(/^Save/)).toBeDisabled();
    expect(screen.getByDisplayValue("Keep me")).toBeVisible();
    act(() => { jest.advanceTimersByTime(3000); });
    expect(button("Save")).toBeEnabled();
    expect(writes()).toHaveLength(1);
    unmount();
  } finally {
    jest.advanceTimersByTime(3000);
    apiCooldowns.getSize();
    jest.useRealTimers();
  }
});

const slidePath = "/create/slideshow";
const catalog = () => response({ nasheeds: [first, second] });
test("guest cannot open the slideshow editor or request personal data", () => {
  visit(slidePath, null);
  expect(screen.getByText(/must be signed in to create or edit/i)).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
});

test("non-owner administrator cannot edit a foreign slideshow", async () => {
  fetch.mockResolvedValueOnce(catalog()).mockResolvedValueOnce(response({
    foundSlideshow: { _id: id, creatorId: owner, title: "Private show", slides: [] },
  }));
  visit(slidePath + "/" + id, moderator);
  expect(await screen.findByText(/Slideshow not found or not accessible/)).toBeVisible();
  expect(screen.queryByDisplayValue("Private show")).toBeNull();
  expect(writes()).toHaveLength(0);
});

test("slideshow creation reorders two sources, persists references and reopens for owner update", async () => {
  let stored;
  fetch.mockImplementation(async (url, options) => {
    if (url.endsWith("/nasheed")) return catalog();
    if (options.method === "GET" || !options.method) return response({ foundSlideshow: stored });
    stored = { ...JSON.parse(options.body), _id: id, creatorId: owner };
    return response({ slideshow: stored }, options.method === "POST" ? 201 : 200);
  });
  const { unmount } = visit(slidePath);
  change(await screen.findByLabelText("Slideshow title"), "Evening");
  fireEvent.click(screen.getByText("Example"));
  fireEvent.click(screen.getByText("Second"));
  fireEvent.click(button(/Add 2 nasheeds/));
  fireEvent.click(screen.getAllByTestId("ArrowDownwardIcon")[0]);
  fireEvent.click(button("Save slideshow"));
  await screen.findByText("Slideshow created.");
  expect(stored.slides.map(slide => slide.nasheedId)).toEqual([second._id, id]);
  expect(stored.slides[0].blocks[0].lineIds).toEqual([first.stanzas[0].lines[0]._id]);
  expect(writes()[0][1].method).toBe("POST");
  unmount();
  visit(slidePath + "/" + id);
  change(await screen.findByDisplayValue("Evening"), "Revised show");
  fireEvent.click(button("Update slideshow"));
  await screen.findByText("Slideshow updated.");
  expect(writes()[1][1].method).toBe("PUT");
  expect(stored.title).toBe("Revised show");
  expect(stored.slides.map(slide => slide.nasheedId)).toEqual([second._id, id]);
});

test("slideshow logout cancels pending data loads and hides late content", async () => {
  const pending = deferred();
  fetch.mockReturnValue(pending.promise);
  visit(slidePath);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  fireEvent.click(button("Sign out fixture"));
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => { pending.resolve(catalog()); });
  expect(screen.queryByText("Example")).toBeNull();
  expect(screen.queryByLabelText("Slideshow title")).toBeNull();
});

test("a late private save cannot restore protected content after sign-out", async () => {
  const privateRecord = { ...first, engTitle: "Owner only", isPublic: false };
  const pending = deferred();
  fetch.mockImplementation(async (_, options) => {
    if (options.method === "PUT") return pending.promise;
    return options.headers.has("Authorization")
      ? found(privateRecord) : response({ error: "Nasheed not found" }, 404);
  });
  visit("/example");
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  fireEvent.click(button("Save"));
  expect(writes()).toHaveLength(1);
  fireEvent.click(button("Sign out fixture"));
  await screen.findByRole("alert");
  expect(localStorage.getItem("token")).toBeNull();
  expect(screen.queryByText("Owner only")).toBeNull();
  expect(screen.queryByText("Opening verse")).toBeNull();
  await act(async () => { pending.resolve(response(privateRecord)); });
  expect(screen.queryByText("Owner only")).toBeNull();
  expect(screen.queryByText("Opening verse")).toBeNull();
});

test("manual carousel scroll after programmatic navigation updates the active item", async () => {
  fetch.mockResolvedValueOnce(catalog());
  visit(slidePath);
  fireEvent.click(await screen.findByText("Example"));
  fireEvent.click(screen.getByText("Second"));
  let viewport;
  HTMLElement.prototype.scrollTo.mockImplementationOnce(function ({ left }) {
    viewport = this;
    Object.defineProperty(this, "clientWidth", { value: 400, configurable: true });
    this.scrollLeft = left;
  });
  fireEvent.click(button(/Add 2 nasheeds/));
  fireEvent(viewport, new Event("scrollend"));
  fireEvent.click(button("Next"));
  expect(HTMLElement.prototype.scrollTo).toHaveBeenLastCalledWith({ left: 400, behavior: "smooth" });
  fireEvent.scroll(viewport, { target: { scrollLeft: 400 } });
  expect(screen.getByText("2 of 2")).toBeVisible();
  fireEvent(viewport, new Event("scrollend"));
  fireEvent.scroll(viewport, { target: { scrollLeft: 0 } });
  fireEvent(viewport, new Event("scrollend"));
  expect(button("Previous")).toBeDisabled();
  expect(screen.getByText("1 of 2")).toBeVisible();
});

test("slideshow cooldown retains the title and prevents duplicate submissions", async () => {
  jest.useFakeTimers();
  try {
    fetch.mockResolvedValueOnce(catalog()).mockResolvedValueOnce(response({}, 429, {
      "Retry-After": "4", "RateLimit-Scope": "slideshow-write",
    }));
    const { unmount } = visit(slidePath);
    change(await screen.findByLabelText("Slideshow title"), "Draft");
    fireEvent.click(screen.getByText("Example"));
    fireEvent.click(button(/Add 1 nasheed/));
    fireEvent.click(button("Save slideshow"));
    await screen.findByRole("group", { name: "Request cooldown" });
    expect(button(/^Save slideshow/)).toBeDisabled();
    expect(screen.getByDisplayValue("Draft")).toBeVisible();
    act(() => { jest.advanceTimersByTime(4000); });
    expect(button("Save slideshow")).toBeEnabled();
    expect(writes()).toHaveLength(1);
    unmount();
  } finally {
    jest.advanceTimersByTime(4000);
    apiCooldowns.getSize();
    jest.useRealTimers();
  }
});

test("library exposes failed lookup feedback and a fresh visit reloads the collection", async () => {
  fetch.mockResolvedValueOnce(response({ message: "Unavailable" }, 503)).mockResolvedValueOnce(catalog());
  const { unmount } = visit("/", null);
  expect(await screen.findByRole("alert")).toHaveTextContent(/temporarily busy/i);
  expect(screen.queryByText("Example")).toBeNull();
  unmount();
  visit("/", null);
  expect(await screen.findByText("Example")).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("sign-out invalidates pending private library results even after public content loads", async () => {
  const late = deferred();
  fetch.mockImplementation(async (url, options) => {
    if (url.endsWith("/slideshow")) return response({ slideshows: [] });
    return options.headers.has("Authorization") ? late.promise : response({ nasheeds: [first] });
  });
  visit("/");
  const personal = fetch.mock.calls.find(([, options]) => options.headers.has("Authorization"));
  fireEvent.click(button("Sign out fixture"));
  expect(personal[1].signal.aborted).toBe(true);
  await screen.findByText("Example");
  await act(async () => { late.resolve(response({ nasheeds: [{ ...second, isPublic: false }] })); });
  expect(screen.queryByText("Second")).toBeNull();
  expect(screen.getByText("Example")).toBeVisible();
});

test("an obsolete failed write cannot clear the next record's busy state or show feedback", async () => {
  const old = deferred();
  const current = deferred();
  fetch.mockImplementation(async (url, options) => {
    if (options.method === "PUT") return url.endsWith(id) ? old.promise : current.promise;
    return found(url.endsWith("/second") ? second : first);
  });
  visit("/example");
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  fireEvent.click(button("Save"));
  fireEvent.click(screen.getByText("Switch record"));
  await screen.findByText("Second");
  expect(writes()[0][1].signal.aborted).toBe(true);
  fireEvent.click(button("Edit"));
  fireEvent.click(button("Save"));
  expect(writes()).toHaveLength(2);
  await act(async () => { old.reject(new TypeError("offline")); });
  expect(button(/Saving/)).toBeDisabled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(writes()[1][1].signal.aborted).toBe(false);
  await act(async () => { current.resolve(response(second)); });
  expect(screen.getByText("Second")).toBeVisible();
  expect(button("Edit")).toBeEnabled();
});

test.each(["Change account", "Sign out fixture", "Switch record"])(
  "pending creation cannot navigate after %s", async action => {
    const pending = deferred();
    fetch.mockImplementation(async (_, options) => options.method === "POST" ? pending.promise : found(second));
    visit("/create/nasheed");
    change(screen.getByPlaceholderText("Arabic / Urdu title"), "ذكر");
    change(screen.getByPlaceholderText("English title"), "Old draft");
    fireEvent.click(button("Create Nasheed"));
    const signal = writes()[0][1].signal;
    fireEvent.click(screen.getByText(action));
    await act(async () => { pending.resolve(response(first)); });
    expect(signal.aborted).toBe(true);
    expect(screen.queryByText("/example")).toBeNull();
    expect(screen.queryByDisplayValue("Old draft")).toBeNull();
    expect(writes()).toHaveLength(1);
  },
);

test("a replaced token invalidates a completed request even without an auth rerender", async () => {
  const pending = deferred();
  fetch.mockImplementation(async (_, o) => o.method === "PUT" ? pending.promise : found(first));
  visit("/example");
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  fireEvent.click(button("Save"));
  localStorage.setItem("token", tokenFor({ ...author, renewed: true }));
  await act(async () => { pending.resolve(response({ ...first, engTitle: "Obsolete result" })); });
  expect(screen.queryByText("Obsolete result")).toBeNull();
  expect(screen.queryByText("Nasheed updated successfully.")).toBeNull();
  expect(button("Save")).toBeEnabled();
});

test("interrupted and repeated carousel navigation follows the viewport without scrollend", async () => {
  fetch.mockResolvedValueOnce(catalog());
  const { unmount } = visit(slidePath);
  fireEvent.click(await screen.findByText("Example"));
  fireEvent.click(screen.getByText("Second"));
  let viewport;
  HTMLElement.prototype.scrollTo.mockImplementationOnce(function () {
    viewport = this;
    Object.defineProperty(this, "clientWidth", { value: 400, configurable: true });
  });
  fireEvent.click(button(/Add 2 nasheeds/));
  fireEvent.click(button("Next"));
  fireEvent.scroll(viewport, { target: { scrollLeft: 100 } });
  expect(button("Previous")).toBeDisabled();
  expect(button("Next")).toBeEnabled();
  fireEvent.click(button("Next"));
  fireEvent.click(button("Previous"));
  fireEvent.click(button("Next"));
  fireEvent.scroll(viewport, { target: { scrollLeft: 390 } });
  expect(button("Next")).toBeDisabled();
  fireEvent.scroll(viewport, { target: { scrollLeft: 0 } });
  expect(screen.getByText("1 of 2")).toBeVisible();
  expect(button("Previous")).toBeDisabled();
  unmount();
});

test("bulk and individual toggles cover stanzas and editable and repeated refrains", () => {
  visit("/create/nasheed");
  change(screen.getAllByPlaceholderText("English translation")[0], "Opening lyric");
  fireEvent.click(screen.getByTitle("Make refrain"));
  fireEvent.click(screen.getAllByTitle("Repeat this block")[1]);
  fireEvent.click(button(/Add Stanza at End/));
  expect(button("Expand All")).toBeDisabled();
  fireEvent.click(button("Collapse All"));
  expect(screen.queryByPlaceholderText("English translation")).toBeNull();
  expect(screen.getAllByText("Opening lyric")).toHaveLength(3);
  expect(button("Collapse All")).toBeDisabled();
  for (const title of ["Drag to reorder", "Repeat this block", "Remove from sequence"]) {
    expect(screen.getAllByTitle(title)).toHaveLength(4);
  }
  fireEvent.click(button("Expand Repeated Refrain 3"));
  expect(screen.getAllByPlaceholderText("English translation")).toHaveLength(2);
  fireEvent.click(button("Collapse Repeated Refrain 3"));
  fireEvent.click(button("Expand All"));
  expect(screen.getAllByPlaceholderText("English translation")).toHaveLength(8);
  expect(screen.getAllByPlaceholderText("English translation")[0]).toHaveValue("Opening lyric");
  fireEvent.click(button("Collapse Stanza 1"));
  expect(screen.getAllByPlaceholderText("English translation")).toHaveLength(6);
});

test("collapsed state follows sequence occurrences through insertion, repetition and removal", () => {
  visit("/create/nasheed");
  fireEvent.click(button("Collapse All"));
  fireEvent.click(screen.getByTitle("Repeat this block"));
  expect(button("Collapse Stanza 2")).toBeEnabled();
  fireEvent.click(screen.getAllByTitle("Remove from sequence")[0]);
  expect(button("Collapse Stanza 1")).toBeEnabled();
  expect(button("Expand All")).toBeDisabled();
  fireEvent.click(button("Collapse All"));
  expect(screen.queryByRole("button", { name: /Insert New Stanza/ })).toBeNull();
  fireEvent.click(button("Insert new stanza after Stanza 1"));
  expect(button("Expand Stanza 1")).toBeEnabled();
  expect(button("Collapse Stanza 2")).toBeEnabled();
});

test("dragging a collapsed stanza keeps its preview and expansion state together", () => {
  // jsdom has no layout for collision detection. Supply the resulting drop to the editor.
  const dnd = require("@dnd-kit/core");
  const OriginalContext = dnd.DndContext;
  let drop;
  dnd.DndContext = function CaptureDrop(props) {
    drop = props.onDragEnd;
    return <OriginalContext {...props} />;
  };
  try {
    visit("/create/nasheed");
    change(screen.getAllByPlaceholderText("English translation")[0], "Moved lyric");
    fireEvent.click(button(/Add Stanza at End/));
    fireEvent.click(button("Collapse Stanza 1"));
    act(() => drop({ active: { id: "seq-0" }, over: { id: "seq-1" } }));
    expect(button("Collapse Stanza 1")).toHaveAttribute("aria-expanded", "true");
    expect(button("Expand Stanza 2")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Moved lyric")).toBeVisible();
  } finally {
    dnd.DndContext = OriginalContext;
  }
});
