import { ApiError } from "./apiErrors";

export const FEEDBACK_CATEGORIES = Object.freeze({
    RATE_LIMIT: "rate-limit",
    REQUEST_BODY: "request-body",
    AUTHENTICATION: "authentication",
    PERMISSION: "permission",
    NETWORK: "network",
    CONFLICT: "conflict",
    UNAVAILABLE: "unavailable",
    VALIDATION: "validation",
    SERVER: "server",
    GENERAL: "general",
});

const C = FEEDBACK_CATEGORIES;

const DEFAULT_MESSAGE =
    "Unable to complete the request. Please try again.";

const BODY_MESSAGES = Object.freeze({
    REQUEST_BODY_TOO_LARGE:
        "The submitted content is too large. Reduce its size and try again.",

    INVALID_JSON:
        "The submitted content could not be processed.",

    REQUEST_ABORTED:
        "The submission was interrupted. Please try again.",

    INVALID_REQUEST_SIZE:
        "The submitted content has an invalid size.",

    UNSUPPORTED_CONTENT_TYPE:
        "The submitted content format is not supported.",

    UNSUPPORTED_CONTENT_ENCODING:
        "The submitted content encoding is not supported.",

    UNSUPPORTED_CHARSET:
        "The submitted character encoding is not supported.",
});

const BODY_STATUSES = Object.freeze({
    REQUEST_BODY_TOO_LARGE: 413,
    INVALID_JSON: 400,
    REQUEST_ABORTED: 400,
    INVALID_REQUEST_SIZE: 400,
    UNSUPPORTED_CONTENT_TYPE: 415,
    UNSUPPORTED_CONTENT_ENCODING: 415,
    UNSUPPORTED_CHARSET: 415,
});

export const FEEDBACK_AUTO_HIDE_MS = Object.freeze({
    success: 3000,
    info: 5000,
    warning: 8000,
    error: null,
});

export function getFeedbackAutoHideDuration(
    type,
    persistent = false
) {
    if (persistent) {
        return null;
    }

    return Object.hasOwn(FEEDBACK_AUTO_HIDE_MS, type)
        ? FEEDBACK_AUTO_HIDE_MS[type]
        : FEEDBACK_AUTO_HIDE_MS.error;
}

function formatWait(seconds) {
    if (seconds < 60) {
        return `${seconds} second${seconds === 1 ? "" : "s"}`;
    }

    const minutes = Math.ceil(seconds / 60);

    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export function getErrorFeedback(
    error,
    { fallbackMessage = DEFAULT_MESSAGE } = {}
) {
    if (error?.name === "AbortError") {
        return null;
    }

    const normalized = error instanceof ApiError;

    const status = normalized ? error.status : null;

    const code = normalized
        ? error.code
        : "UNEXPECTED_ERROR";

    const retryAfter =
        normalized &&
            Number.isFinite(error.retryAfter) &&
            error.retryAfter >= 0
            ? Math.ceil(error.retryAfter)
            : null;

    function feedback(
        category,
        message,
        type = "error",
        persistent = true,
        feedbackCode = code
    ) {
        return Object.freeze({
            code: feedbackCode,
            category,
            type,
            message,
            persistent,
            retryAfter,
            scope:
                normalized && status === 429
                    ? error.scope ?? null
                    : null,
            locallyBlocked:
                normalized && error.locallyBlocked === true,
        });
    }

    if (status === 429) {
        return feedback(
            C.RATE_LIMIT,
            retryAfter > 0
                ? `Too many requests. Please wait ${formatWait(retryAfter)} before trying again.`
                : "Too many requests. Please wait before trying again.",
            "warning",
            true,
            "RATE_LIMIT_EXCEEDED"
        );
    }

    if (status === 413) {
        return feedback(
            C.REQUEST_BODY,
            BODY_MESSAGES.REQUEST_BODY_TOO_LARGE,
            "error",
            true,
            "REQUEST_BODY_TOO_LARGE"
        );
    }

    if (
        Object.hasOwn(BODY_STATUSES, code) &&
        BODY_STATUSES[code] === status
    ) {
        return feedback(
            C.REQUEST_BODY,
            BODY_MESSAGES[code]
        );
    }

    if (status === 415) {
        return feedback(
            C.REQUEST_BODY,
            BODY_MESSAGES.UNSUPPORTED_CONTENT_TYPE,
            "error",
            true,
            "UNSUPPORTED_CONTENT_TYPE"
        );
    }

    if (status === 401) {
        return feedback(
            C.AUTHENTICATION,
            "Please sign in to continue.",
            "warning"
        );
    }

    if (status === 403) {
        return feedback(
            C.PERMISSION,
            "You do not have permission to perform this action."
        );
    }

    if (code === "NETWORK_ERROR") {
        return feedback(
            C.NETWORK,
            "Unable to connect. Check your internet connection and try again."
        );
    }

    if (
        code === "REQUEST_TIMEOUT" ||
        status === 408 ||
        status === 504
    ) {
        return feedback(
            C.NETWORK,
            "The request timed out. Please try again."
        );
    }

    if (status === 409) {
        return feedback(
            C.CONFLICT,
            "The resource has changed. Refresh its current state before trying again.",
            "warning"
        );
    }

    if (status === 404 || status === 410) {
        return feedback(
            C.UNAVAILABLE,
            "The requested resource is no longer available."
        );
    }

    if (status === 400 || status === 422) {
        return feedback(
            C.VALIDATION,
            "Please review the submitted information and try again."
        );
    }

    if (status === 502 || status === 503) {
        return feedback(
            C.SERVER,
            "The service is temporarily unavailable. Please try again later."
        );
    }

    if (status >= 500) {
        return feedback(
            C.SERVER,
            "The service encountered an error. Please try again later."
        );
    }

    if (
        code === "SIGN_IN_FAILED" ||
        code === "INVALID_AUTH_RESPONSE"
    ) {
        return feedback(
            C.AUTHENTICATION,
            "Unable to complete sign-in. Please try again."
        );
    }

    return feedback(
        C.GENERAL,
        typeof fallbackMessage === "string" &&
            fallbackMessage.trim()
            ? fallbackMessage
            : DEFAULT_MESSAGE
    );
}