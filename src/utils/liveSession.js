import { apiRequest } from "./apiClient";
import { buildSlideshowModalData } from "./slideshowHelpers";


export async function createLiveSession(
  presentation,
  {
    currentSlideIndex = 0,
    replaceActive = false,
    signal,
  } = {}
) {
  const { sessionId } = await apiRequest(
    "/live-session/create",
    {
      method: "POST",
      auth: "required",
      signal,
      body: {
        presentation,
        currentSlideIndex,
        replaceActive,
      },
    },
  );

  return sessionId;
}

export async function getLiveSession(code, signal) {
  const { foundLiveSession } = await apiRequest(
    `/live-session/session/${encodeURIComponent(code)}`,
    {
      auth: "none",
      signal,
    },
  );

  if (!foundLiveSession?.isActive) {
    throw Object.assign(
      new Error("This live session is no longer active."),
      { status: 410 },
    );
  }

  return foundLiveSession;
}

export async function getHostedLiveSession(signal) {
  const { liveSessions } = await apiRequest(
    "/live-session",
    {
      auth: "required",
      signal,
    },
  );

  return (
    liveSessions
      .filter((session) => session.isActive)
      .sort(
        (a, b) =>
          new Date(b.startedAt) - new Date(a.startedAt),
      )[0] || null
  );
}

export function updateLiveSession(
  { _id, sessionId },
  changes,
  signal
) {
  return apiRequest(`/live-session/${_id}`, {
    method: "PUT",
    auth: "required",
    signal,
    body: {
      ...changes,
      sessionId,
    },
  });
}

export function endLiveSession(
  { _id, sessionId },
  signal
) {
  return apiRequest(`/live-session/${_id}`, {
    method: "DELETE",
    auth: "required",
    signal,
    body: { sessionId },
  });
}

export async function loadLivePresentation(
  sessionId,
  signal,
) {
  const result = await apiRequest(
    `/live-session/session/${encodeURIComponent(sessionId)}/presentation`,
    {
      auth: "none",
      signal,
    },
  );

  const {
    presentation,
    presentationVersion,
  } = result;

  let data = null;

  if (presentation?.type === "nasheed") {
    if (!presentation.nasheed?._id) {
      throw new Error("Invalid nasheed response.");
    }

    data = presentation.nasheed;
  } else if (presentation?.type === "slideshow") {
    const { slideshow, nasheeds } = presentation;

    if (!slideshow || !Array.isArray(nasheeds)) {
      throw new Error("Invalid slideshow response.");
    }

    const nasheedMap = Object.fromEntries(
      nasheeds.map((nasheed) => [
        String(nasheed._id),
        nasheed,
      ]),
    );

    data = buildSlideshowModalData(
      slideshow,
      nasheedMap,
    );
  } else if (presentation !== null) {
    throw new Error("Invalid presentation response.");
  }

  return {
    sessionId: result.sessionId,
    presentationVersion,
    data,
  };
}

