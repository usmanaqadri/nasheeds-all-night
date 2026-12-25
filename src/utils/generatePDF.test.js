import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../components/AuthContext";
import Modal from "../components/Modal";
import { deferred, id, mockHttp, response } from "../testSupport/fixtures";
import { nasheed } from "../testSupport/recordings";
import { generatePDF } from "./generatePDF";
import { apiCooldowns } from "./apiCooldowns";

mockHttp();
const pdf = new Blob(["%PDF-fixture"], { type: "application/pdf" });
const success = () => response(pdf, 200, { "Content-Type": "application/pdf; charset=binary" });
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
let download;
beforeEach(() => {
  URL.createObjectURL = jest.fn(() => "blob:fixture");
  URL.revokeObjectURL = jest.fn();
  download = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => {
  if (originalCreate) URL.createObjectURL = originalCreate;
  else delete URL.createObjectURL;
  if (originalRevoke) URL.revokeObjectURL = originalRevoke;
  else delete URL.revokeObjectURL;
});

test.each([
  ["nasheed", false, undefined], ["nasheed", true, undefined],
  ["slideshow", true, undefined], ["slideshow", false, "abc123"],
])("exports %s with signed-in=%s and session=%s, then revokes the download", async (type, signed, sessionId) => {
  if (signed) localStorage.setItem("token", "synthetic");
  fetch.mockResolvedValue(success());
  await generatePDF({ _id: id, type, title: "Evening" }, { sessionId });
  const [url, options] = fetch.mock.calls[0];
  expect(url.endsWith("/nasheed/generate-pdf")).toBe(true);
  expect(options.method).toBe("POST");
  expect(JSON.parse(options.body)).toStrictEqual({ id, type, ...(sessionId ? { sessionId } : {}) });
  expect(options.headers.get("Authorization")).toBe(signed ? "Bearer synthetic" : null);
  expect(options.headers.get("Accept")).toContain("application/pdf");
  expect(URL.createObjectURL).toHaveBeenCalledWith(pdf);
  expect(download).toHaveBeenCalledTimes(1);
  expect(download.mock.instances[0].download).toBe("Evening.pdf");
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fixture");
});

test("unsaved, inaccessible and non-PDF responses do not start a download", async () => {
  await expect(generatePDF({})).rejects.toThrow(/Save the nasheed/);
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(response({ message: "Not found" }, 404)).mockResolvedValueOnce(response({}));
  await expect(generatePDF(nasheed)).rejects.toMatchObject({ status: 404 });
  await expect(generatePDF(nasheed)).rejects.toMatchObject({ code: "INVALID_PDF_RESPONSE" });
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

test("download failure still removes the link and releases the blob", async () => {
  fetch.mockResolvedValue(success());
  download.mockImplementationOnce(() => { throw new Error("Download blocked"); });
  await expect(generatePDF(nasheed)).rejects.toThrow("Download blocked");
  expect(download.mock.instances[0]).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
});

function openExport() {
  const view = render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <AuthProvider><Modal open forcePresentationMode nasheed={nasheed}
      sessionMeta={{ sessionCode: "abc123", isLeader: false }} onClose={jest.fn()} /></AuthProvider>
  </MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Export as PDF" }));
  return view;
}

test("session export cancels pending blob reads on close and never downloads late data", async () => {
  const body = deferred();
  const reading = deferred();
  fetch.mockResolvedValueOnce({ ...success(), blob: () => { reading.resolve(); return body.promise; } });
  const { unmount } = openExport();
  await reading.promise;
  const options = fetch.mock.calls[0][1];
  expect(JSON.parse(options.body).sessionId).toBe("abc123");
  unmount();
  expect(options.signal.aborted).toBe(true);
  await act(async () => { body.resolve(pdf); });
  expect(download).not.toHaveBeenCalled();
});

test("network failure shows actionable PDF feedback", async () => {
  fetch.mockRejectedValueOnce(new TypeError("offline"));
  openExport();
  expect(await screen.findByText(/Unable to download the PDF/)).toBeVisible();
  expect(download).not.toHaveBeenCalled();
});

test("PDF rate limit disables export until the IP deadline", async () => {
  jest.useFakeTimers();
  try {
    fetch.mockResolvedValueOnce(response({}, 429, { "RateLimit-Scope": "pdf-ip", "Retry-After": "3" }));
    const { unmount } = openExport();
    await screen.findByRole("group", { name: "Request cooldown" });
    expect(screen.getByRole("button", { name: /^Export as PDF/ })).toBeDisabled();
    act(() => { jest.advanceTimersByTime(3000); });
    expect(screen.getByRole("button", { name: "Export as PDF" })).toBeEnabled();
    expect(fetch).toHaveBeenCalledTimes(1);
    unmount();
  } finally {
    jest.advanceTimersByTime(3000);
    apiCooldowns.getSize();
    jest.useRealTimers();
  }
});
