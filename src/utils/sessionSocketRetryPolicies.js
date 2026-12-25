export const SOCKET_RETRY_POLICY = Object.freeze({
    maxRetries: 5,

    initialDelayMs: 2000,

    multiplier: 2,

    maxBackoffMs: 30000,

    jitterRatio: 0.25,

    maxServerDelayMs: 60000,

    stableSubscriptionMs: 60000,
});

export const RECOVERABLE_SOCKET_ERROR_CODES = Object.freeze([
    "SOCKET_CONNECTION_FAILED",
    "SOCKET_DISCONNECTED",
    "SESSION_JOIN_TIMEOUT",

    "SOCKET_JOIN_BUSY",
    "GLOBAL_JOIN_BUSY",

    "SOCKET_DATABASE_UNAVAILABLE",
    "SOCKET_DATABASE_TIMEOUT",

    "SOCKET_JOIN_LIMIT",
    "IP_JOIN_LIMIT",
]);

const recoverableCodes = new Set(
    RECOVERABLE_SOCKET_ERROR_CODES
);

export function isRecoverableSocketError(error) {
    return (
        typeof error?.code === "string" &&
        recoverableCodes.has(error.code)
    );
}

export function isValidSocketRetryNumber(retryNumber) {
    return (
        Number.isInteger(retryNumber) &&
        retryNumber >= 1 &&
        retryNumber <= SOCKET_RETRY_POLICY.maxRetries
    );
}

export function getSocketBaseBackoffMs(retryNumber) {
    if (!isValidSocketRetryNumber(retryNumber)) {
        return null;
    }

    const {
        initialDelayMs,
        multiplier,
        maxBackoffMs,
    } = SOCKET_RETRY_POLICY;

    return Math.min(
        maxBackoffMs,
        initialDelayMs *
        multiplier ** (retryNumber - 1)
    );
}

export function getSocketServerDelayMs(retryAfter) {
    if (
        typeof retryAfter !== "number" ||
        !Number.isFinite(retryAfter) ||
        retryAfter <= 0
    ) {
        return 0;
    }

    return Math.min(
        SOCKET_RETRY_POLICY.maxServerDelayMs,
        Math.ceil(retryAfter) * 1000
    );
}

export function getSocketRetryDelayMs(
    retryNumber,
    retryAfter = 0,
    random = Math.random
) {
    const baseDelayMs =
        getSocketBaseBackoffMs(retryNumber);

    if (baseDelayMs === null) {
        return null;
    }

    const {
        jitterRatio,
        maxBackoffMs,
    } = SOCKET_RETRY_POLICY;

    const sample = random();

    const normalizedSample =
        typeof sample === "number" &&
            Number.isFinite(sample)
            ? Math.min(1, Math.max(0, sample))
            : 0.5;

    const jitterMultiplier =
        1 - jitterRatio +
        2 * jitterRatio * normalizedSample;

    const localDelayMs = Math.min(
        maxBackoffMs,
        Math.ceil(baseDelayMs * jitterMultiplier)
    );

    const serverDelayMs =
        getSocketServerDelayMs(retryAfter);

    return Math.max(
        localDelayMs,
        serverDelayMs
    );
}