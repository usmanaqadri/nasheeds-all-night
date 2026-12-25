import {
    normalizeRequestMethod,
    normalizeRequestPath,
} from "./apiRequestRouting";

export const DEFAULT_COOLDOWN_SECONDS = 5;

export const MAX_COOLDOWN_SECONDS = 24 * 60 * 60;

export const GLOBAL_COOLDOWN_SCOPE = "api";

export const FALLBACK_COOLDOWN_SCOPE = "unknown-operation";

export const RATE_LIMIT_SCOPES = Object.freeze([
    "api",
    "auth",
    "current-user",
    "share-preview",
    "audience-session",
    "audience-presentation",
    "live-session-read",
    "live-session-create",
    "live-session-update",
    "live-session-delete",
    "nasheed-read",
    "nasheed-write",
    "pdf-ip",
    "pdf-user",
    "slideshow-read",
    "slideshow-write",
    "performance-read",
    "performance-mine",
    "performance-upload-initiate",
    "performance-upload-complete",
    "performance-write",
]);

const knownScopes = new Set(RATE_LIMIT_SCOPES);

export function isKnownRateLimitScope(scope) {
    return (
        typeof scope === "string" &&
        knownScopes.has(scope)
    );
}

export function isValidCooldownScope(scope) {
    return (
        isKnownRateLimitScope(scope) ||
        scope === FALLBACK_COOLDOWN_SCOPE
    );
}

export function resolveRateLimitScope(
    headerScope,
    bodyScope,
    fallbackScope = FALLBACK_COOLDOWN_SCOPE
) {
    if (isKnownRateLimitScope(headerScope)) {
        return headerScope;
    }

    if (isKnownRateLimitScope(bodyScope)) {
        return bodyScope;
    }

    return isValidCooldownScope(fallbackScope)
        ? fallbackScope
        : FALLBACK_COOLDOWN_SCOPE;
}

// Match specific routes before parameterized routes.
// Keep this table aligned with backend router definitions.

const REQUEST_POLICIES = [
    // Share previews
    ["GET", /^\/share-preview$/, "share-preview"],

    // Authentication
    ["POST", /^\/user\/auth$/, "auth"],
    ["GET", /^\/user\/me$/, "current-user"],

    // Public live-session access
    [
        "GET",
        /^\/live-session\/session\/[^/]+\/presentation$/,
        "audience-presentation",
    ],
    [
        "GET",
        /^\/live-session\/session\/[^/]+$/,
        "audience-session",
    ],

    // Authenticated live-session management
    [
        "GET",
        /^\/live-session(?:\/[^/]+)?$/,
        "live-session-read",
    ],
    [
        "POST",
        /^\/live-session\/create$/,
        "live-session-create",
    ],
    [
        "PUT",
        /^\/live-session\/[^/]+$/,
        "live-session-update",
    ],
    [
        "DELETE",
        /^\/live-session\/[^/]+$/,
        "live-session-delete",
    ],

    // Nasheed browsing
    [
        "GET",
        /^\/nasheed\/id\/[^/]+$/,
        "nasheed-read",
    ],
    [
        "GET",
        /^\/nasheed(?:\/[^/]+)?$/,
        "nasheed-read",
    ],

    // PDF generation
    [
        "POST",
        /^\/nasheed\/generate-pdf$/,
        "pdf-ip",
    ],

    // Nasheed management
    [
        "POST",
        /^\/nasheed\/create$/,
        "nasheed-write",
    ],
    [
        "PUT",
        /^\/nasheed\/[^/]+$/,
        "nasheed-write",
    ],
    [
        "DELETE",
        /^\/nasheed\/[^/]+$/,
        "nasheed-write",
    ],

    // Slideshow management
    [
        "GET",
        /^\/slideshow(?:\/[^/]+)?$/,
        "slideshow-read",
    ],
    [
        "POST",
        /^\/slideshow\/create$/,
        "slideshow-write",
    ],
    [
        "PUT",
        /^\/slideshow\/[^/]+$/,
        "slideshow-write",
    ],
    [
        "DELETE",
        /^\/slideshow\/[^/]+$/,
        "slideshow-write",
    ],

    // Performance management
    [
        "GET",
        /^\/performance\/mine$/,
        "performance-mine",
    ],
    [
        "POST",
        /^\/performance\/upload\/initiate$/,
        "performance-upload-initiate",
    ],
    [
        "POST",
        /^\/performance\/[^/]+\/upload\/complete$/,
        "performance-upload-complete",
    ],
    [
        "GET",
        /^\/performance(?:\/[^/]+)?$/,
        "performance-read",
    ],
    [
        "PUT",
        /^\/performance\/[^/]+$/,
        "performance-write",
    ],
    [
        "DELETE",
        /^\/performance\/[^/]+$/,
        "performance-write",
    ],
];

export function isRateLimitExemptRequest(
    path,
    method = "GET"
) {
    return (
        normalizeRequestMethod(method) === "GET" &&
        normalizeRequestPath(path) === "/"
    );
}

export function getRequestCooldownScopes(
    path,
    method = "GET",
    authenticated = false
) {
    const normalizedPath = normalizeRequestPath(path);

    const normalizedMethod =
        normalizeRequestMethod(method);

    if (normalizedPath === null) {
        return [FALLBACK_COOLDOWN_SCOPE];
    }

    if (
        normalizedPath === "/" &&
        normalizedMethod === "GET"
    ) {
        return [];
    }

    for (const [
        routeMethod,
        pattern,
        scope,
    ] of REQUEST_POLICIES) {
        if (
            routeMethod !== normalizedMethod ||
            !pattern.test(normalizedPath)
        ) {
            continue;
        }

        if (scope === "pdf-ip" && authenticated) {
            return ["pdf-ip", "pdf-user"];
        }

        return [scope];
    }

    return [FALLBACK_COOLDOWN_SCOPE];
}