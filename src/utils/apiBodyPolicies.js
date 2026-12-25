import {
    normalizeRequestMethod,
    normalizeRequestPath,
} from "./apiRequestRouting";

// Keep aligned with backend utils/requestBodyPolicies.js.
export const BODY_LIMITS = Object.freeze({
    small: 8 * 1024,
    standard: 16 * 1024,
    document: 100 * 1024,
});

// Only exceptions to the standard policy need explicit
// classification.
const REQUEST_BODY_POLICIES = [
    // Small authentication requests.
    ["POST", /^\/user\/auth$/, "small"],

    // Live-session mutations.
    ["POST", /^\/live-session\/create$/, "small"],
    ["PUT", /^\/live-session\/[^/]+$/, "small"],
    ["DELETE", /^\/live-session\/[^/]+$/, "small"],

    // PDF generation.
    ["POST", /^\/nasheed\/generate-pdf$/, "small"],

    // Performance upload completion.
    [
        "POST",
        /^\/performance\/[^/]+\/upload\/complete$/,
        "small",
    ],

    // Nasheed documents.
    ["POST", /^\/nasheed\/create$/, "document"],
    ["PUT", /^\/nasheed\/[^/]+$/, "document"],

    // Slideshow documents.
    ["POST", /^\/slideshow\/create$/, "document"],
    ["PUT", /^\/slideshow\/[^/]+$/, "document"],

    // Performance documents.
    ["PUT", /^\/performance\/[^/]+$/, "document"],
];

export function getRequestBodyPolicy(path, method = "GET") {
    const normalizedPath = normalizeRequestPath(path);
    const normalizedMethod = normalizeRequestMethod(method);

    // Health checks bypass backend body parsing.
    if (
        normalizedPath === "/" &&
        normalizedMethod === "GET"
    ) {
        return null;
    }

    if (normalizedPath !== null) {
        for (const [
            routeMethod,
            pattern,
            policy,
        ] of REQUEST_BODY_POLICIES) {
            if (
                routeMethod === normalizedMethod &&
                pattern.test(normalizedPath)
            ) {
                return policy;
            }
        }
    }

    // Includes unmatched application endpoints.
    return "standard";
}

export function getRequestBodyLimit(path, method = "GET") {
    const policy = getRequestBodyPolicy(path, method);

    return policy === null
        ? null
        : BODY_LIMITS[policy];
}

const utf8Encoder = new TextEncoder();

export function getUtf8ByteLength(serializedBody) {
    if (typeof serializedBody !== "string") {
        throw new TypeError(
            "Request body must be a serialized string"
        );
    }

    return utf8Encoder.encode(serializedBody).byteLength;
}

export function inspectRequestBody(
    path,
    method,
    serializedBody
) {
    const policy = getRequestBodyPolicy(path, method);

    const limitBytes =
        policy === null
            ? null
            : BODY_LIMITS[policy];

    const sizeBytes =
        serializedBody === undefined
            ? 0
            : getUtf8ByteLength(serializedBody);

    return {
        policy,
        sizeBytes,
        limitBytes,
        exceedsLimit:
            limitBytes !== null &&
            sizeBytes > limitBytes,
    };
}