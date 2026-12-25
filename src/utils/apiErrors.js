import {
    isKnownRateLimitScope,
    isValidCooldownScope,
} from "./apiCooldownPolicies";

const STATUS_CODES = Object.freeze({
    400: "BAD_REQUEST",
    401: "AUTHENTICATION_REQUIRED",
    403: "ACCESS_DENIED",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    408: "REQUEST_TIMEOUT",
    409: "CONFLICT",
    410: "RESOURCE_UNAVAILABLE",
    413: "REQUEST_BODY_TOO_LARGE",
    415: "UNSUPPORTED_CONTENT_TYPE",
    422: "VALIDATION_FAILED",
    429: "RATE_LIMIT_EXCEEDED",
    500: "INTERNAL_SERVER_ERROR",
    502: "BAD_GATEWAY",
    503: "SERVICE_UNAVAILABLE",
    504: "GATEWAY_TIMEOUT",
});

const STATUS_MESSAGES = Object.freeze({
    400: "The request was invalid.",
    401: "Please sign in to continue.",
    403: "You do not have permission to perform this request.",
    404: "The requested resource was not found.",
    405: "This operation is not supported.",
    408: "The request timed out. Please try again.",
    409: "The resource has changed. Please refresh and try again.",
    410: "The requested resource is no longer available.",
    413: "The submitted content is too large. Please reduce its size and try again.",
    415: "The submitted request format is not supported.",
    422: "Please review the submitted information.",
    429: "Too many requests. Please try again shortly.",
    500: "The server encountered an error. Please try again later.",
    502: "The service is temporarily unavailable.",
    503: "The service is temporarily busy. Please try again shortly.",
    504: "The server took too long to respond. Please try again.",
});

const REQUEST_BODY_ERROR_POLICIES = Object.freeze({
    REQUEST_BODY_TOO_LARGE: Object.freeze({
        status: 413,
        message: STATUS_MESSAGES[413],
    }),

    INVALID_JSON: Object.freeze({
        status: 400,
        message:
            "The submitted content could not be processed as JSON.",
    }),

    REQUEST_ABORTED: Object.freeze({
        status: 400,
        message:
            "The request was interrupted during submission. Please try again.",
    }),

    INVALID_REQUEST_SIZE: Object.freeze({
        status: 400,
        message:
            "The submitted request has an invalid body size.",
    }),

    UNSUPPORTED_CONTENT_TYPE: Object.freeze({
        status: 415,
        message: STATUS_MESSAGES[415],
    }),

    UNSUPPORTED_CONTENT_ENCODING: Object.freeze({
        status: 415,
        message:
            "The submitted request encoding is not supported.",
    }),

    UNSUPPORTED_CHARSET: Object.freeze({
        status: 415,
        message:
            "The submitted character encoding is not supported.",
    }),
});

const RETRYABLE_STATUSES = new Set([
    408,
    429,
    500,
    502,
    503,
    504,
]);

const MAX_MESSAGE_LENGTH = 500;

export function parseRetryAfter(value, now = Date.now()) {
    if (typeof value === "number") {
        return Number.isFinite(value) &&
            value >= 0 &&
            value <= Number.MAX_SAFE_INTEGER
            ? Math.ceil(value)
            : null;
    }

    if (typeof value !== "string") {
        return null;
    }

    const trimmed = value.trim();

    if (!trimmed) {
        return null;
    }

    if (/^\d+$/.test(trimmed)) {
        const seconds = Number(trimmed);

        return Number.isSafeInteger(seconds)
            ? seconds
            : null;
    }

    // Reject arbitrary strings that Date.parse might
    // otherwise interpret as dates.
    if (!/^[A-Za-z]{3},/.test(trimmed)) {
        return null;
    }

    const timestamp = Date.parse(trimmed);

    if (!Number.isFinite(timestamp) ||
        !Number.isFinite(now)) {
        return null;
    }

    return Math.max(
        0,
        Math.ceil((timestamp - now) / 1000)
    );
}

function getResponseData(data) {
    return data &&
        typeof data === "object" &&
        !Array.isArray(data)
        ? data
        : null;
}

function getSafeMessage(value) {
    if (typeof value !== "string") {
        return null;
    }

    const message = value.trim();

    if (
        !message ||
        message.length > MAX_MESSAGE_LENGTH ||
        /[<>]/.test(message) ||
        // eslint-disable-next-line no-control-regex -- Reject control characters in server-provided messages.
        /[\u0000-\u001F\u007F]/.test(message)
    ) {
        return null;
    }

    return message;
}

function getSafeCode(value) {
    return typeof value === "string" &&
        /^[A-Z][A-Z0-9_]{0,79}$/.test(value)
        ? value
        : null;
}

function formatRetryDelay(seconds) {
    if (seconds < 60) {
        return `${seconds} second${seconds === 1 ? "" : "s"}`;
    }

    const minutes = Math.ceil(seconds / 60);

    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export class ApiError extends Error {
    constructor(message, status, data = null, options = {}) {
        super(message);

        this.name = "ApiError";
        this.status = status;
        this.data = data;

        this.code =
            options.code ||
            getSafeCode(getResponseData(data)?.code) ||
            STATUS_CODES[status] ||
            "HTTP_ERROR";

        this.retryAfter =
            parseRetryAfter(options.retryAfter) ??
            parseRetryAfter(getResponseData(data)?.retryAfter);

        this.retryable =
            options.retryable ??
            RETRYABLE_STATUSES.has(status);

        this.scope =
            status === 429
                ? options.locallyBlocked === true &&
                    isValidCooldownScope(options.scope)
                    ? options.scope
                    : isKnownRateLimitScope(options.scope)
                        ? options.scope
                        : isKnownRateLimitScope(
                            getResponseData(data)?.scope
                        )
                            ? getResponseData(data).scope
                            : null
                : null;

        this.locallyBlocked = options.locallyBlocked === true;
    }
}

function resolveRequestBodyError(status, code) {
    // HTTP 413 always represents a payload-size rejection,
    // including responses generated by upstream infrastructure.
    if (status === 413) {
        return {
            code: "REQUEST_BODY_TOO_LARGE",
            message: STATUS_MESSAGES[413],
        };
    }

    if (
        typeof code === "string" &&
        Object.hasOwn(REQUEST_BODY_ERROR_POLICIES, code)
    ) {
        const policy = REQUEST_BODY_ERROR_POLICIES[code];

        if (policy.status === status) {
            return {
                code,
                message: policy.message,
            };
        }
    }

    // Preserve a meaningful fallback for unstructured
    // HTTP 415 responses.
    if (status === 415) {
        return {
            code: "UNSUPPORTED_CONTENT_TYPE",
            message: STATUS_MESSAGES[415],
        };
    }

    return null;
}

export function normalizeHttpError(
    status,
    data = null,
    retryAfterHeader = null,
    now = Date.now(),
    scopeHeader = null
) {
    const responseData = getResponseData(data);

    const retryAfter =
        parseRetryAfter(retryAfterHeader, now) ??
        parseRetryAfter(responseData?.retryAfter, now);

    const responseCode = getSafeCode(responseData?.code);

    const bodyError = resolveRequestBodyError(
        status,
        responseCode
    );

    const code =
        bodyError?.code ||
        (
            responseCode &&
                !Object.hasOwn(
                    REQUEST_BODY_ERROR_POLICIES,
                    responseCode
                )
                ? responseCode
                : null
        ) ||
        STATUS_CODES[status] ||
        "HTTP_ERROR";

    let message =
        STATUS_MESSAGES[status] ||
        `Request failed (${status}).`;

    // Preserve useful application-specific messages
    // for client errors, but not arbitrary server errors.
    if (status >= 400 && status < 500) {
        message =
            getSafeMessage(responseData?.message) ||
            getSafeMessage(responseData?.error) ||
            message;
    }

    if (bodyError) {
        message = bodyError.message;
    }

    if (status === 413) {
        message = STATUS_MESSAGES[413];
    }

    if (status === 503 && retryAfter > 0) {
        message =
            `The service is temporarily busy. Please try again in ${formatRetryDelay(retryAfter)}.`;
    }

    const error = new ApiError(message, status, data, {
        code,
        retryAfter: bodyError ? null : retryAfter,
        retryable:
            !bodyError && RETRYABLE_STATUSES.has(status),
        scope: scopeHeader,
    });

    // Body rejections do not carry retry-delay instructions.
    // Clear any metadata inherited from the response body.
    if (bodyError) {
        error.retryAfter = null;
    }

    return error;
}

export function normalizeNetworkError(error) {
    if (
        error instanceof ApiError ||
        error?.name === "AbortError"
    ) {
        return error;
    }

    if (error?.name === "TimeoutError") {
        return new ApiError(
            "The request timed out. Please try again.",
            0,
            null,
            {
                code: "REQUEST_TIMEOUT",
                retryable: true,
            }
        );
    }

    return new ApiError(
        "Unable to connect to the service. Please check your connection and try again.",
        0,
        null,
        {
            code: "NETWORK_ERROR",
            retryable: true,
        }
    );
}
export function createCooldownError(scope, retryAfter) {
    const error = new ApiError(
        `Too many requests. Please try again in ${formatRetryDelay(retryAfter)}.`,
        429,
        null,
        {
            code: "RATE_LIMIT_EXCEEDED",
            retryAfter,
            retryable: true,
            scope,
            locallyBlocked: true,
        }
    );

    return error;
}

export function createRequestBodyTooLargeError({
    policy,
    sizeBytes,
    limitBytes,
}) {
    const limitKiB = limitBytes / 1024;

    return new ApiError(
        `The submitted content exceeds the ${limitKiB} KiB limit. Please reduce its size and try again.`,
        413,
        {
            policy,
            sizeBytes,
            limitBytes,
        },
        {
            code: "REQUEST_BODY_TOO_LARGE",
            retryable: false,
            locallyBlocked: true,
        }
    );
}