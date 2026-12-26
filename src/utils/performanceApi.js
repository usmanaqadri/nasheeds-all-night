
import { apiRequest } from "./apiClient";

const DEFAULT_UPLOAD_TIMEOUT_MS = 15 * 60 * 1000;

const request = (path, options = {}) =>
    apiRequest(`/performance${path}`, options);

const createUploadAbortError = () => {
    const error = new Error("Audio upload cancelled");
    error.name = "AbortError";
    return error;
};

const createUploadError = (message, code, status = 0) => {
    const error = new Error(message);
    error.name = "PerformanceUploadError";
    error.code = code;
    error.status = status;
    return error;
};

export const getPerformances = async (
    nasheedId,
    { signal } = {}
) => {
    const result = await request(
        `?nasheedId=${encodeURIComponent(nasheedId)}`,
        {
            auth: "none",
            signal,
        }
    );

    return result.performances;
};

export const getMyPerformances = async (
    nasheedId,
    { signal } = {}
) => {
    const result = await request(
        `/mine?nasheedId=${encodeURIComponent(nasheedId)}`,
        {
            auth: "required",
            signal,
        }
    );

    return result.performances;
};

export const getPerformance = async (
    id,
    { signal } = {}
) => {
    const result = await request(
        `/${encodeURIComponent(id)}`,
        {
            auth: "none",
            signal,
        }
    );

    return result.foundPerformance;
};

export const initiatePerformanceUpload = (
    data,
    { signal } = {}
) =>
    request("/upload/initiate", {
        auth: "required",
        method: "POST",
        body: data,
        signal,
    });

export const completePerformanceUpload = (
    id,
    { signal } = {}
) =>
    request(`/${encodeURIComponent(id)}/upload/complete`, {
        auth: "required",
        method: "POST",
        signal,
    });

export const uploadPerformanceAudio = (
    uploadUrl,
    uploadHeaders,
    file,
    onProgress,
    {
        signal,
        timeoutMs = DEFAULT_UPLOAD_TIMEOUT_MS,
    } = {}
) =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(createUploadAbortError());
            return;
        }

        if (
            !Number.isInteger(timeoutMs) ||
            timeoutMs <= 0 ||
            timeoutMs > 2147483647
        ) {
            reject(
                createUploadError(
                    "Invalid audio upload timeout",
                    "UPLOAD_CONFIGURATION_ERROR"
                )
            );
            return;
        }

        const xhr = new XMLHttpRequest();
        let settled = false;

        const cleanup = () => {
            signal?.removeEventListener("abort", handleAbort);

            xhr.upload.onprogress = null;
            xhr.onload = null;
            xhr.onerror = null;
            xhr.onabort = null;
            xhr.ontimeout = null;
        };

        const settle = (error = null) => {
            if (settled) return;

            settled = true;
            cleanup();

            if (error) {
                reject(error);
            } else {
                resolve();
            }
        };

        const handleAbort = () => {
            if (settled) return;

            settle(createUploadAbortError());

            try {
                xhr.abort();
            } catch {
                // Cancellation has already been reported.
            }
        };

        try {
            xhr.open("PUT", uploadUrl);

            xhr.timeout = timeoutMs;
            xhr.withCredentials = false;

            Object.entries(uploadHeaders).forEach(
                ([key, value]) => {
                    if (key.toLowerCase() === "authorization") {
                        throw createUploadError(
                            "Unexpected audio upload authorization header",
                            "UPLOAD_CONFIGURATION_ERROR"
                        );
                    }

                    xhr.setRequestHeader(key, value);
                }
            );

            xhr.upload.onprogress = (event) => {
                if (
                    settled ||
                    signal?.aborted ||
                    !event.lengthComputable ||
                    event.total <= 0
                ) {
                    return;
                }

                const percentage = Math.max(
                    0,
                    Math.min(
                        100,
                        Math.round(
                            (event.loaded / event.total) * 100
                        )
                    )
                );

                onProgress?.(percentage);
            };

            xhr.onload = () => {
                if (signal?.aborted) {
                    handleAbort();
                    return;
                }

                if (xhr.status >= 200 && xhr.status < 300) {
                    settle();
                    return;
                }

                settle(
                    createUploadError(
                        `Audio upload failed (${xhr.status})`,
                        "UPLOAD_HTTP_ERROR",
                        xhr.status
                    )
                );
            };

            xhr.onerror = () => {
                settle(
                    createUploadError(
                        "Unable to confirm the audio transfer. Check your network connection.",
                        "UPLOAD_NETWORK_ERROR"
                    )
                );
            };

            xhr.onabort = () => {
                settle(createUploadAbortError());
            };

            xhr.ontimeout = () => {
                settle(
                    createUploadError(
                        "The audio transfer timed out.",
                        "UPLOAD_TIMEOUT"
                    )
                );
            };

            signal?.addEventListener(
                "abort",
                handleAbort,
                { once: true }
            );

            if (signal?.aborted) {
                handleAbort();
                return;
            }

            xhr.send(file);
        } catch (error) {
            settle(
                signal?.aborted
                    ? createUploadAbortError()
                    : error?.name === "PerformanceUploadError"
                        ? error
                        : createUploadError(
                            "Unable to start the audio transfer.",
                            "UPLOAD_CONFIGURATION_ERROR"
                        )
            );
        }
    });

export const updatePerformance = (
    id,
    data,
    { signal } = {}
) =>
    request(`/${encodeURIComponent(id)}`, {
        auth: "required",
        method: "PUT",
        body: data,
        signal,
    });

export const deletePerformance = (
    id,
    { signal } = {}
) =>
    request(`/${encodeURIComponent(id)}`, {
        auth: "required",
        method: "DELETE",
        signal,
    });

export const getPerformanceAudioUrl = (key) =>
    `https://dhikrpedia.com/${key
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;
