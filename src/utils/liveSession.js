import { baseURL } from "./constants";
import { buildSlideshowModalData } from "./slideshowHelpers";

async function request(path, options) {
  const response = await fetch(`${baseURL}${path}`, options);
  if (response.status === 401) {
    throw Object.assign(new Error("Sign-in expired."), { status: 401 });
  }
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || data.error || "Live session request failed.");
  }
  return data;
}

function sessionWrite(method, token, payload) {
  return {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  };
}

export async function createLiveSession(presentation, token, currentSlideIndex = 0) {
  const { sessionId } = await request(
    "/live-session/create",
    sessionWrite("POST", token, { presentation, currentSlideIndex }),
  );
  return sessionId;
}

export async function getLiveSession(code, signal) {
  const { foundLiveSession } = await request(
    `/live-session/session/${encodeURIComponent(code)}`,
    { signal },
  );
  if (!foundLiveSession?.isActive) throw new Error("This live session is no longer active.");
  return foundLiveSession;
}

export function updateLiveSession(id, token, changes) {
  return request(`/live-session/${id}`, sessionWrite("PUT", token, changes));
}

export function endLiveSession(id, token) {
  return request(`/live-session/${id}`, sessionWrite("DELETE", token));
}

export async function loadLivePresentation(nasheedId, slideshowId, signal) {
  async function loadNasheed(id) {
    const { foundNasheed } = await request(`/nasheed/id/${id}`, { signal });
    if (!foundNasheed) throw new Error("Nasheed not found.");
    return foundNasheed;
  }

  if (nasheedId) {
    const nasheed = await loadNasheed(nasheedId);
    if (!nasheed.isPublic) throw new Error("This nasheed is no longer public.");
    return nasheed;
  }

  const { foundSlideshow } = await request(`/slideshow/${slideshowId}`, { signal });
  if (!foundSlideshow) throw new Error("Slideshow not found.");

  const ids = new Set(
    (foundSlideshow.slides || []).map((slide) => slide.nasheedId).filter(Boolean).map(String),
  );
  const entries = await Promise.all(
    Array.from(ids, async (id) => [id, await loadNasheed(id)]),
  );
  return buildSlideshowModalData(foundSlideshow, Object.fromEntries(entries));
}
