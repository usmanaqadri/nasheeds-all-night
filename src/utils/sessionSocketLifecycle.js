import { createSessionSocket } from "./socket";

export const SOCKET_JOIN_TIMEOUT_MS = 15000;
export const SOCKET_MAX_RETRY_AFTER_SECONDS = 60;

export const SERVER_SOCKET_ERROR_CODES = Object.freeze([
    "INVALID_SESSION_CODE",

    "SOCKET_EVENT_LIMIT",

    "SOCKET_JOIN_LIMIT",
    "IP_JOIN_LIMIT",

    "SOCKET_LEAVE_LIMIT",
    "IP_LEAVE_LIMIT",

    "SOCKET_JOIN_BUSY",
    "GLOBAL_JOIN_BUSY",

    "SOCKET_DATABASE_UNAVAILABLE",
    "SOCKET_DATABASE_TIMEOUT",

    "PROTECTION_CLOSED",

    "SESSION_JOIN_FAILED",
    "SESSION_LEAVE_FAILED",
    "SOCKET_OPERATION_FAILED",
]);

const knownServerErrorCodes = new Set(
    SERVER_SOCKET_ERROR_CODES
);

export function normalizeSocketSessionError(payload) {
    const code =
        typeof payload?.code === "string" &&
            knownServerErrorCodes.has(payload.code)
            ? payload.code
            : "SOCKET_OPERATION_FAILED";

    const retryAfter =
        Number.isFinite(payload?.retryAfter) &&
            payload.retryAfter > 0
            ? Math.min(
                SOCKET_MAX_RETRY_AFTER_SECONDS,
                Math.ceil(payload.retryAfter)
            )
            : 0;

    return {
        code,
        message:
            "Unable to maintain the live session connection.",
        retryAfter,
    };
}

export const SOCKET_STATES = Object.freeze({
    IDLE: "idle",
    CONNECTING: "connecting",
    JOINING: "joining",
    SUBSCRIBED: "subscribed",
    DISCONNECTED: "disconnected",
    FAILED: "failed",
    ENDED: "ended",
    DISPOSED: "disposed",
});

export function createSessionSocketLifecycle({
    sessionId,
    onSession,
    onError = () => { },
    onStateChange = () => { },
    isCurrent = () => true,
    socketFactory = createSessionSocket,
    scheduleTimeout = setTimeout,
    cancelTimeout = clearTimeout,
}) {
    if (
        typeof sessionId !== "string" ||
        !sessionId.trim()
    ) {
        throw new TypeError("A session ID is required.");
    }

    if (typeof onSession !== "function") {
        throw new TypeError("A session callback is required.");
    }

    const socket = socketFactory();

    let state = SOCKET_STATES.IDLE;
    let joinTimer = null;
    let joinGeneration = 0;
    let disposed = false;
    let resourcesReleased = false;
    let listenersAttached = false;

    function isLive() {
        return !disposed && isCurrent();
    }

    function transition(nextState) {
        if (state === nextState) return;

        state = nextState;

        if (isLive()) {
            onStateChange(nextState);
        }
    }

    function clearJoinTimer() {
        joinGeneration++;

        if (joinTimer === null) return;

        const timer = joinTimer;

        joinTimer = null;

        cancelTimeout(timer);
    }

    function matchesSession(payload) {
        return (
            payload !== null &&
            typeof payload === "object" &&
            !Array.isArray(payload) &&
            payload.sessionId === sessionId
        );
    }

    function fail(error) {
        if (
            !isLive() ||
            ![
                SOCKET_STATES.CONNECTING,
                SOCKET_STATES.JOINING,
                SOCKET_STATES.SUBSCRIBED,
            ].includes(state)
        ) {
            return;
        }

        clearJoinTimer();

        try {
            transition(SOCKET_STATES.FAILED);
        } finally {
            releaseResources();
        }

        if (
            isLive() &&
            state === SOCKET_STATES.FAILED
        ) {
            onError(error);
        }
    }

    function handleConnect() {
        if (
            !isLive() ||
            state !== SOCKET_STATES.CONNECTING ||
            !socket.connected
        ) {
            return;
        }

        transition(SOCKET_STATES.JOINING);

        if (
            !isLive() ||
            state !== SOCKET_STATES.JOINING ||
            !socket.connected
        ) {
            return;
        }

        const generation = ++joinGeneration;

        joinTimer = scheduleTimeout(() => {
            if (generation !== joinGeneration) {
                return;
            }

            joinTimer = null;

            if (
                !isLive() ||
                state !== SOCKET_STATES.JOINING
            ) {
                return;
            }

            fail({
                code: "SESSION_JOIN_TIMEOUT",
                message:
                    "Unable to confirm the live session connection.",
                retryAfter: 0,
            });
        }, SOCKET_JOIN_TIMEOUT_MS);

        if (
            !isLive() ||
            state !== SOCKET_STATES.JOINING ||
            !socket.connected ||
            generation !== joinGeneration
        ) {
            clearJoinTimer();
            return;
        }

        socket.volatile.emit("join-session", {
            sessionId,
        });
    }

    function handleJoined(payload) {
        if (
            !isLive() ||
            !socket.connected ||
            state !== SOCKET_STATES.JOINING ||
            !matchesSession(payload) ||
            payload.isActive !== true
        ) {
            return;
        }

        clearJoinTimer();

        transition(SOCKET_STATES.SUBSCRIBED);

        if (
            isLive() &&
            socket.connected &&
            state === SOCKET_STATES.SUBSCRIBED
        ) {
            onSession(payload);
        }
    }

    function handleUpdated(payload) {
        if (
            !isLive() ||
            !socket.connected ||
            ![
                SOCKET_STATES.JOINING,
                SOCKET_STATES.SUBSCRIBED,
            ].includes(state) ||
            !matchesSession(payload) ||
            payload.isActive !== true
        ) {
            return;
        }

        onSession(payload);
    }

    function handleEnded(payload) {
        if (
            !isLive() ||
            !socket.connected ||
            ![
                SOCKET_STATES.JOINING,
                SOCKET_STATES.SUBSCRIBED,
            ].includes(state) ||
            !matchesSession(payload) ||
            payload.isActive !== false
        ) {
            return;
        }

        clearJoinTimer();

        try {
            transition(SOCKET_STATES.ENDED);
        } finally {
            releaseResources();
        }

        if (
            isLive() &&
            state === SOCKET_STATES.ENDED
        ) {
            onSession(payload);
        }
    }

    function handleSessionError(payload) {
        if (
            !isLive() ||
            !socket.connected ||
            ![
                SOCKET_STATES.JOINING,
                SOCKET_STATES.SUBSCRIBED,
            ].includes(state)
        ) {
            return;
        }

        fail(normalizeSocketSessionError(payload));
    }

    function handleConnectError() {
        if (
            !isLive() ||
            state !== SOCKET_STATES.CONNECTING
        ) {
            return;
        }

        fail({
            code: "SOCKET_CONNECTION_FAILED",
            message:
                "Unable to connect to the live session.",
            retryAfter: 0,
        });
    }

    function handleDisconnect() {
        if (
            !isLive() ||
            ![
                SOCKET_STATES.CONNECTING,
                SOCKET_STATES.JOINING,
                SOCKET_STATES.SUBSCRIBED,
            ].includes(state)
        ) {
            return;
        }

        clearJoinTimer();

        try {
            transition(SOCKET_STATES.DISCONNECTED);
        } finally {
            releaseResources();
        }

        if (
            isLive() &&
            state === SOCKET_STATES.DISCONNECTED
        ) {
            onError({
                code: "SOCKET_DISCONNECTED",
                message:
                    "The live session connection was interrupted.",
                retryAfter: 0,
            });
        }
    }

    const listeners = [
        ["connect", handleConnect],
        ["connect_error", handleConnectError],
        ["disconnect", handleDisconnect],
        ["session-joined", handleJoined],
        ["session-updated", handleUpdated],
        ["session-ended", handleEnded],
        ["session-error", handleSessionError],
    ];

    function releaseResources() {
        if (resourcesReleased) return;

        resourcesReleased = true;

        clearJoinTimer();

        if (listenersAttached) {
            listenersAttached = false;

            for (const [event, listener] of listeners) {
                socket.off(event, listener);
            }
        }

        socket.disconnect();
    }

    function start() {
        if (
            !isLive() ||
            resourcesReleased ||
            state !== SOCKET_STATES.IDLE
        ) {
            return;
        }

        try {
            listenersAttached = true;

            for (const [event, listener] of listeners) {
                socket.on(event, listener);
            }

            transition(SOCKET_STATES.CONNECTING);

            if (
                isLive() &&
                state === SOCKET_STATES.CONNECTING
            ) {
                socket.connect();
            } else {
                dispose();
            }
        } catch (error) {
            dispose();
            throw error;
        }
    }

    function dispose() {
        if (disposed) return;

        disposed = true;

        state = SOCKET_STATES.DISPOSED;

        releaseResources();
    }

    return Object.freeze({
        start,
        dispose,
        getState: () => state,
    });
}