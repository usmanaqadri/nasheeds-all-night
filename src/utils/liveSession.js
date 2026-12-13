import { baseURL } from "./constants";
import { buildSlideshowModalData } from "./slideshowHelpers";

async function request(path, options) {
  const response = await fetch(`${baseURL}${path}`, options);
  if (response.status === 401) {
    throw Object.assign(new Error("Sign-in expired."), { status: 401 });
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Object.assign(
      new Error(data.message || data.error || "Live session request failed."),
      { status: response.status },
    );
  }
  return response.json();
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

export async function createLiveSession(
  presentation,
  token,
  { currentSlideIndex = 0, replaceActive = false } = {},
) {
  const { sessionId } = await request(
    "/live-session/create",
    sessionWrite("POST", token, { presentation, currentSlideIndex, replaceActive }),
  );
  return sessionId;
}

export async function getLiveSession(code, signal) {
  const { foundLiveSession } = await request(
    `/live-session/session/${encodeURIComponent(code)}`,
    { signal },
  );
  if (!foundLiveSession?.isActive) {
    throw Object.assign(new Error("This live session is no longer active."), { status: 410 });
  }
  return foundLiveSession;
}

export async function getHostedLiveSession(userId, signal) {
  const { liveSessions } = await request(
    `/live-session?userId=${encodeURIComponent(userId)}`,
    { signal },
  );
  return liveSessions.filter((session) => session.isActive)
    .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))[0] || null;
}

export function updateLiveSession({ _id, sessionId }, token, changes) {
  return request(`/live-session/${_id}`, sessionWrite("PUT", token, { ...changes, sessionId }));
}

export function endLiveSession({ _id, sessionId }, token) {
  return request(`/live-session/${_id}`, sessionWrite("DELETE", token, { sessionId }));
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
