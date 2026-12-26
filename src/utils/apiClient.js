import { baseURL } from "./constants";

import {
    ApiError,
    normalizeHttpError,
    normalizeNetworkError,
    parseRetryAfter,
    createCooldownError,
    createRequestBodyTooLargeError
} from "./apiErrors";
import { inspectRequestBody } from "./apiBodyPolicies";

import { apiCooldowns } from "./apiCooldowns";

import {
    DEFAULT_COOLDOWN_SECONDS,
    FALLBACK_COOLDOWN_SCOPE,
    MAX_COOLDOWN_SECONDS,
    getRequestCooldownScopes,
    isRateLimitExemptRequest,
    isKnownRateLimitScope,
    resolveRateLimitScope,
} from "./apiCooldownPolicies";

// Preserve the existing public export.
export { ApiError };

export const AUTH_EXPIRED_EVENT = "dhikrpedia:auth-expired";

function throwIfAborted(signal) {
    if (signal?.aborted) {
        throw signal.reason;
    }
}

async function readJsonResponse(response, signal) {
    throwIfAborted(signal);

    try {
        const data = await response.json();

        throwIfAborted(signal);

        return data;
    } catch (error) {
        throwIfAborted(signal);

        if (error?.name === "SyntaxError") {
            return null;
        }

        throw normalizeNetworkError(error);
    }
}

function resolveRequestCooldownContext(
    path,
    method,
    token
) {
    return {
        exempt: isRateLimitExemptRequest(
            path,
            method
        ),
        scopes: getRequestCooldownScopes(
            path,
            method,
            Boolean(token)
        ),
    };
}

function getActiveRequestCooldown(context) {
    if (context.exempt) {
        return null;
    }

    return apiCooldowns.getActiveCooldown(
        context.scopes
    );
}

export function subscribeToApiCooldowns(listener) {
    return apiCooldowns.subscribe(listener);
}

export function getApiCooldown(
    path,
    options = {}
) {
    const {
        method = "GET",
        auth = "optional",
    } = options;

    if (!["none", "optional", "required"].includes(auth)) {
        throw new Error("Invalid authentication mode");
    }

    const token =
        auth === "none"
            ? null
            : localStorage.getItem("token");

    const context = resolveRequestCooldownContext(
        path,
        method,
        token
    );

    return getActiveRequestCooldown(context);
}

export async function apiRequest(path, options = {}) {
    const {
        auth = "optional",
        responseType = "json",
        body,
        headers: customHeaders,
        ...fetchOptions
    } = options;

    if (
        typeof path !== "string" ||
        !path.startsWith("/") ||
        path.startsWith("//") ||
        path.includes("\\")
    ) {
        throw new Error("Invalid API path");
    }

    if (!["none", "optional", "required"].includes(auth)) {
        throw new Error("Invalid authentication mode");
    }

    if (!["json", "blob"].includes(responseType)) {
        throw new Error("Invalid response type");
    }

    const signal = fetchOptions.signal;

    throwIfAborted(signal);

    const token =
        auth === "none"
            ? null
            : localStorage.getItem("token");

    if (auth === "required" && !token) {
        throw new ApiError("Sign-in required.", 401);
    }

    const method = fetchOptions.method ?? "GET";

    const cooldownContext =
        resolveRequestCooldownContext(
            path,
            method,
            token
        );

    const {
        exempt: cooldownExempt,
        scopes: cooldownScopes,
    } = cooldownContext;

    const activeCooldown =
        getActiveRequestCooldown(cooldownContext);

    if (activeCooldown) {
        throw createCooldownError(
            activeCooldown.scope,
            activeCooldown.retryAfter
        );
    }

    const headers = new Headers(customHeaders);

    headers.set(
        "Accept",
        responseType === "blob"
            ? "application/pdf, application/json"
            : "application/json"
    );

    headers.delete("Authorization");

    if (token) {
        headers.set("Authorization", `Bearer ${token}`);
    }

    let requestBody;

    if (body !== undefined) {
        headers.set("Content-Type", "application/json");

        requestBody =
            typeof body === "string"
                ? body
                : JSON.stringify(body);

        throwIfAborted(signal);

        const bodyInspection = inspectRequestBody(
            path,
            method,
            requestBody
        );

        if (bodyInspection.exceedsLimit) {
            throw createRequestBodyTooLargeError(
                bodyInspection
            );
        }
    }

    throwIfAborted(signal);

    let response;

    try {
        response = await fetch(`${baseURL}${path}`, {
            ...fetchOptions,
            headers,
            body: requestBody,
            redirect: "error",
        });
    } catch (error) {
        throwIfAborted(signal);

        throw normalizeNetworkError(error);
    }

    // Preserve the token associated with this specific request.
    if (response.status === 401 && token) {
        window.dispatchEvent(
            new CustomEvent(AUTH_EXPIRED_EVENT, {
                detail: { token },
            })
        );
    }

    if (!response.ok) {
        const receivedAt = Date.now();
        const receivedMonotonic = performance.now();

        const retryAfterHeader =
            response.headers.get("Retry-After");

        const scopeHeader =
            response.headers.get("RateLimit-Scope");

        const headerRetryAfter = parseRetryAfter(
            retryAfterHeader,
            receivedAt
        );

        const shouldRecordCooldown =
            response.status === 429 && !cooldownExempt;

        const fallbackScope =
            cooldownScopes[0] ?? FALLBACK_COOLDOWN_SCOPE;

        const validHeaderScope =
            isKnownRateLimitScope(scopeHeader);

        let recordedFromHeaders = false;

        function recordCooldown(scope, seconds) {
            const elapsedSeconds = Math.max(
                0,
                (performance.now() - receivedMonotonic) / 1000
            );

            const boundedSeconds = Math.min(
                seconds,
                MAX_COOLDOWN_SECONDS
            );

            const remainingSeconds = Math.max(
                0,
                boundedSeconds - elapsedSeconds
            );

            apiCooldowns.record(scope, remainingSeconds);
        }

        // When both headers are valid, enforce the
        // cooldown immediately, before reading the body.
        if (
            shouldRecordCooldown &&
            validHeaderScope &&
            headerRetryAfter !== null
        ) {
            recordCooldown(scopeHeader, headerRetryAfter);
            recordedFromHeaders = true;
        }

        let data = null;

        try {
            data = await readJsonResponse(
                response,
                signal
            );
        } catch (error) {
            // Preserve available rate-limit information
            // even when cancellation interrupts the body.
            if (
                shouldRecordCooldown &&
                !recordedFromHeaders
            ) {
                const scope = resolveRateLimitScope(
                    scopeHeader,
                    null,
                    fallbackScope
                );

                recordCooldown(
                    scope,
                    headerRetryAfter ??
                    DEFAULT_COOLDOWN_SECONDS
                );

                recordedFromHeaders = true;
            }

            throwIfAborted(signal);

            if (error?.name === "AbortError") {
                throw error;
            }

            // Preserve the HTTP status and headers
            // when response body transmission fails.
        }

        const error = normalizeHttpError(
            response.status,
            data,
            retryAfterHeader,
            receivedAt,
            scopeHeader
        );

        if (
            shouldRecordCooldown &&
            !recordedFromHeaders
        ) {
            const scope = resolveRateLimitScope(
                scopeHeader,
                error.scope,
                fallbackScope
            );

            recordCooldown(
                scope,
                error.retryAfter ??
                DEFAULT_COOLDOWN_SECONDS
            );
        }

        throw error;
    }

    if (responseType === "blob") {
        const contentType =
            response.headers.get("Content-Type") || "";

        if (
            contentType.split(";")[0].trim().toLowerCase() !==
            "application/pdf"
        ) {
            throw new ApiError(
                "Invalid PDF response.",
                response.status,
                null,
                {
                    code: "INVALID_PDF_RESPONSE",
                    retryable: false,
                }
            );
        }

        try {
            throwIfAborted(signal);

            const blob = await response.blob();

            throwIfAborted(signal);

            return blob;
        } catch (error) {
            throwIfAborted(signal);

            throw normalizeNetworkError(error);
        }
    }

    const data = await readJsonResponse(
        response,
        signal
    );

    if (data === null && response.status !== 204) {
        throw new ApiError(
            "Invalid API response.",
            response.status,
            null,
            {
                code: "INVALID_API_RESPONSE",
                retryable: false,
            }
        );
    }

    return data;
}
