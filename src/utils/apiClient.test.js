import "@testing-library/jest-dom";
import { act, render, screen } from "@testing-library/react";
import { AuthProvider } from "../components/AuthContext";
import ApiCooldownNotice from "../components/ApiCooldownNotice";
import { useApiCooldown } from "../hooks/useApiCooldown";
import { deferred, mockHttp, response, tokenFor } from "../testSupport/fixtures";
import { apiRequest, getApiCooldown } from "./apiClient";
import { apiCooldowns } from "./apiCooldowns";
import { baseURL } from "./constants";

mockHttp();

test.each(["//elsewhere", "relative", "/bad\\path", "https://example.invalid"])(
  "rejects unsafe path %s before fetch", async path => {
    await expect(apiRequest(path)).rejects.toThrow("Invalid API path");
    expect(fetch).not.toHaveBeenCalled();
  },
);

test("required auth fails closed and optional auth replaces supplied credentials", async () => {
  await expect(apiRequest("/slideshow", { auth: "required" })).rejects.toMatchObject({ status: 401 });
  expect(fetch).not.toHaveBeenCalled();
  localStorage.setItem("token", "current");
  fetch.mockResolvedValue(response({ nasheeds: [] }));
  for (const auth of ["optional", "required", "none"]) {
    await apiRequest("/nasheed", { auth, headers: { Authorization: "incorrect" }, redirect: "follow" });
    const [url, options] = fetch.mock.calls.at(-1);
    expect(url).toBe(baseURL + "/nasheed");
    expect(options.redirect).toBe("error");
    expect(options.headers.get("Authorization")).toBe(auth === "none" ? null : "Bearer current");
  }
});

test.each([
  ["/user/auth", 8192], ["/performance/upload/initiate", 16384],
  ["/nasheed/create", 102400], ["/SLIDESHOW/create/?draft=1", 102400],
])("enforces serialized UTF-8 byte boundaries on %s", async (path, bytes) => {
  const text = "ذکر نعت Ḥādī 🌙";
  const length = Buffer.byteLength(JSON.stringify({ text }), "utf8");
  const body = { text: text + "x".repeat(bytes - length) };
  fetch.mockResolvedValue(response({}));
  await apiRequest(path, { method: "POST", body });
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: "POST", body: JSON.stringify(body) });
  await expect(apiRequest(path, { method: "POST", body: { text: body.text + "x" } }))
    .rejects.toMatchObject({ status: 413, locallyBlocked: true, retryable: false });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("invalid JSON, offline errors and private server details produce safe failures", async () => {
  fetch.mockResolvedValueOnce({ ...response(null), json: async () => { throw new SyntaxError(); } })
    .mockRejectedValueOnce(new TypeError("internal detail"))
    .mockResolvedValueOnce(response({ message: "internal detail" }, 500));
  await expect(apiRequest("/nasheed")).rejects.toMatchObject({ code: "INVALID_API_RESPONSE" });
  await expect(apiRequest("/nasheed")).rejects.toMatchObject({ code: "NETWORK_ERROR", retryable: true });
  await expect(apiRequest("/nasheed")).rejects.toMatchObject({
    status: 500, message: expect.not.stringContaining("internal detail"),
  });
});

test("late authenticated and anonymous 401 responses leave the new sign-in intact", async () => {
  localStorage.setItem("token", tokenFor({ id: "old" }));
  render(<AuthProvider><span>Library</span></AuthProvider>);
  const pending = deferred();
  fetch.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(response({}, 401));
  const old = apiRequest("/slideshow", { auth: "required" });
  const current = tokenFor({ id: "new" });
  localStorage.setItem("token", current);
  pending.resolve(response({}, 401));
  await expect(old).rejects.toMatchObject({ status: 401 });
  await expect(apiRequest("/nasheed", { auth: "none" })).rejects.toMatchObject({ status: 401 });
  expect(localStorage.getItem("token")).toBe(current);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

describe("429 enforcement", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  });
  afterEach(() => {
    jest.advanceTimersByTime(86401000);
    apiCooldowns.getSize();
    jest.useRealTimers();
  });

  test.each([
    ["3", "nasheed-read", 3], ["Thu, 01 Jan 2026 00:00:04 GMT", "nasheed-read", 4],
    ["invalid", "unknown", 5], [null, null, 5], ["999999", "nasheed-read", 86400],
  ])("Retry-After %s blocks only the affected scope until expiry", async (delay, scope, seconds) => {
    const headers = delay ? { "Retry-After": delay, "RateLimit-Scope": scope } : {};
    fetch.mockResolvedValueOnce(response({ code: "RATE_LIMIT_EXCEEDED" }, 429, headers))
      .mockResolvedValue(response({}));
    await expect(apiRequest("/nasheed")).rejects.toMatchObject({ status: 429 });
    jest.advanceTimersByTime(seconds * 1000 - 1);
    await expect(apiRequest("/nasheed?x=1")).rejects.toMatchObject({
      locallyBlocked: true, retryAfter: 1, scope: "nasheed-read",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    await apiRequest("/performance");
    jest.advanceTimersByTime(1);
    await apiRequest("/nasheed");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test("global headers block before interrupted JSON finishes, except health checks", async () => {
    const body = deferred();
    const started = deferred();
    fetch.mockResolvedValueOnce({
      ...response(null, 429, { "Retry-After": "8", "RateLimit-Scope": "api" }),
      json: () => { started.resolve(); return body.promise; },
    }).mockResolvedValue(response({}));
    const pending = apiRequest("/nasheed");
    await started.promise;
    await expect(apiRequest("/slideshow")).rejects.toMatchObject({ locallyBlocked: true });
    await apiRequest("/");
    body.reject(new TypeError("interrupted"));
    await expect(pending).rejects.toMatchObject({ status: 429 });
    expect(getApiCooldown("/performance")).toMatchObject({ scope: "api", retryAfter: 8 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("body scope drives accessible feedback, re-enables retry and releases observer", async () => {
    function Retry() {
      const cooldown = useApiCooldown("/nasheed");
      return <><button disabled={cooldown.isCoolingDown}>Retry</button><ApiCooldownNotice cooldown={cooldown} /></>;
    }
    const { unmount } = render(<Retry />);
    fetch.mockResolvedValue(response({
      code: "RATE_LIMIT_EXCEEDED", scope: "nasheed-read", retryAfter: 2, message: "Too many requests",
    }, 429));
    await act(async () => {
      await expect(apiRequest("/nasheed")).rejects.toMatchObject({ status: 429 });
    });
    expect(screen.getByRole("button")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Too many requests");
    act(() => jest.advanceTimersByTime(2000));
    expect(screen.getByRole("button")).toBeEnabled();
    expect(screen.queryByRole("status")).toBeNull();
    act(() => { apiCooldowns.record("nasheed-read", 5); });
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  });
});
