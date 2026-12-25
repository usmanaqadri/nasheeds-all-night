import {
    sessionSocketCooldowns,
} from "./sessionSocketCooldowns";

import {
    createSessionSocketLifecycle,
    SOCKET_STATES,
} from "./sessionSocketLifecycle";

import {
    SOCKET_RETRY_POLICY,
    isRecoverableSocketError,
    getSocketRetryDelayMs,
} from "./sessionSocketRetryPolicies";

export const SOCKET_RECOVERY_STATES = Object.freeze({
    IDLE: "idle",
    CONNECTING: "connecting",
    JOINING: "joining",
    SUBSCRIBED: "subscribed",
    WAITING: "waiting",
    EXHAUSTED: "exhausted",
    FAILED: "failed",
    ENDED: "ended",
    DISPOSED: "disposed",
});

const R = SOCKET_RECOVERY_STATES;

export function createSessionSocketRecovery({
    sessionId,

    onSession,

    onError = () => { },

    onStateChange = () => { },

    isCurrent = () => true,

    lifecycleFactory = createSessionSocketLifecycle,

    scheduleTimeout = setTimeout,

    cancelTimeout = clearTimeout,

    random = Math.random,

    now = () => performance.now(),

    cooldowns = sessionSocketCooldowns,
}) {
    if (
        typeof sessionId !== "string" ||
        !sessionId.trim()
    ) {
        throw new TypeError(
            "A session ID is required."
        );
    }

    if (typeof onSession !== "function") {
        throw new TypeError(
            "A session callback is required."
        );
    }

    let state = R.IDLE;

    let disposed = false;

    let activeAttempt = null;

    let attemptGeneration = 0;

    let retryGeneration = 0;

    let retriesUsed = 0;

    let retryTimer = null;

    let subscribedAt = null;

    let retryDeadline = null;

    let pendingRetryNumber = null;

    let lastErrorCode = null;

    function isLive() {
        return !disposed && isCurrent();
    }

    function isTerminal() {
        return [
            R.EXHAUSTED,
            R.FAILED,
            R.ENDED,
            R.DISPOSED,
        ].includes(state);
    }

    function transition(nextState) {
        if (state === nextState) return;

        state = nextState;

        if (isLive()) {
            onStateChange(nextState);
        }
    }

    function clearRetryTimer() {
        retryGeneration++;

        retryDeadline = null;

        pendingRetryNumber = null;

        if (retryTimer === null) return;

        const timer = retryTimer;

        retryTimer = null;

        cancelTimeout(timer);
    }

    function releaseAttempt() {
        attemptGeneration++;

        const attempt = activeAttempt;

        activeAttempt = null;

        subscribedAt = null;

        attempt?.dispose();
    }

    function ownsAttempt(generation) {
        return (
            isLive() &&
            !isTerminal() &&
            activeAttempt !== null &&
            generation === attemptGeneration
        );
    }

    function terminate(nextState, error) {
        clearRetryTimer();

        releaseAttempt();

        transition(nextState);

        if (
            error &&
            isLive() &&
            state === nextState
        ) {
            onError(error);
        }
    }

    function scheduleAttempt(
        retryNumber,
        delayMs
    ) {
        clearRetryTimer();

        retryDeadline = now() + delayMs;

        pendingRetryNumber = retryNumber;

        transition(R.WAITING);

        if (
            !isLive() ||
            state !== R.WAITING
        ) {
            dispose();
            return;
        }

        armRetryTimer();
    }

    function armRetryTimer() {
        if (
            !isLive() ||
            state !== R.WAITING ||
            retryDeadline === null ||
            retryTimer !== null
        ) {
            return;
        }

        const remainingMs = Math.max(
            0,

            Math.ceil(
                retryDeadline - now()
            ),

            cooldowns.getRemainingMs()
        );

        const generation =
            ++retryGeneration;

        retryTimer = scheduleTimeout(() => {
            if (
                generation !== retryGeneration
            ) {
                return;
            }

            retryTimer = null;

            retryGeneration++;

            if (
                !isLive() ||
                state !== R.WAITING
            ) {
                dispose();
                return;
            }

            const remaining = Math.max(
                0,

                Math.ceil(
                    retryDeadline - now()
                ),

                cooldowns.getRemainingMs()
            );

            if (remaining > 0) {
                armRetryTimer();
                return;
            }

            const retryNumber =
                pendingRetryNumber;

            clearRetryTimer();

            if (retryNumber !== null) {
                retriesUsed = retryNumber;
            }

            beginAttempt();
        }, remainingMs);
    }

    function handleAttemptError(
        generation,
        error
    ) {
        if (!ownsAttempt(generation)) return;

        lastErrorCode =
            typeof error?.code === "string"
                ? error.code
                : "SOCKET_OPERATION_FAILED";

        cooldowns.record(error?.retryAfter);

        const stableSubscription =
            subscribedAt !== null &&
            now() - subscribedAt >=
            SOCKET_RETRY_POLICY.stableSubscriptionMs;

        if (stableSubscription) {
            retriesUsed = 0;
        }

        releaseAttempt();

        if (!isRecoverableSocketError(error)) {
            terminate(
                R.FAILED,

                error || {
                    code: "SOCKET_OPERATION_FAILED",

                    message:
                        "Unable to maintain the live session connection.",

                    retryAfter: 0,
                }
            );

            return;
        }

        if (
            retriesUsed >=
            SOCKET_RETRY_POLICY.maxRetries
        ) {
            terminate(R.EXHAUSTED, {
                code: "SOCKET_RETRY_EXHAUSTED",

                message:
                    "Unable to restore the live session connection.",

                retryAfter: Math.ceil(
                    cooldowns.getRemainingMs() / 1000
                ),

                lastErrorCode,
            });

            return;
        }

        const retryNumber =
            retriesUsed + 1;

        const delay = getSocketRetryDelayMs(
            retryNumber,
            error.retryAfter,
            random
        );

        if (delay === null) {
            terminate(R.EXHAUSTED, {
                code: "SOCKET_RETRY_EXHAUSTED",

                message:
                    "Unable to restore the live session connection.",

                retryAfter: Math.ceil(
                    cooldowns.getRemainingMs() / 1000
                ),

                lastErrorCode,
            });

            return;
        }

        scheduleAttempt(
            retryNumber,
            delay
        );
    }

    function handleAttemptState(
        generation,
        attemptState
    ) {
        if (!ownsAttempt(generation)) return;

        switch (attemptState) {
            case SOCKET_STATES.CONNECTING:
                transition(R.CONNECTING);
                break;

            case SOCKET_STATES.JOINING:
                transition(R.JOINING);
                break;

            case SOCKET_STATES.SUBSCRIBED:
                if (subscribedAt === null) {
                    subscribedAt = now();
                }

                transition(R.SUBSCRIBED);
                break;

            default:
                break;
        }
    }

    function handleAttemptSession(
        generation,
        payload
    ) {
        if (!ownsAttempt(generation)) return;

        if (
            payload?.sessionId !== sessionId
        ) {
            return;
        }

        if (payload.isActive === false) {
            terminate(R.ENDED);

            if (
                isLive() &&
                state === R.ENDED
            ) {
                onSession(payload);
            }

            return;
        }

        if (
            payload.isActive === true &&
            [
                R.JOINING,
                R.SUBSCRIBED,
            ].includes(state)
        ) {
            onSession(payload);
        }
    }

    function beginAttempt() {
        if (
            !isLive() ||
            isTerminal() ||
            activeAttempt !== null ||
            retryTimer !== null ||
            ![R.IDLE, R.WAITING].includes(state)
        ) {
            return;
        }

        const generation =
            ++attemptGeneration;

        try {
            const attempt = lifecycleFactory({
                sessionId,

                isCurrent: () =>
                    ownsAttempt(generation),

                onSession: payload =>
                    handleAttemptSession(
                        generation,
                        payload
                    ),

                onError: error =>
                    handleAttemptError(
                        generation,
                        error
                    ),

                onStateChange: attemptState =>
                    handleAttemptState(
                        generation,
                        attemptState
                    ),
            });

            activeAttempt = attempt;

            if (!isLive()) {
                dispose();
                return;
            }

            attempt.start();
        } catch {
            if (
                !isLive() ||
                isTerminal()
            ) {
                return;
            }

            terminate(R.FAILED, {
                code: "SOCKET_INITIALIZATION_FAILED",

                message:
                    "Unable to initialize the live session connection.",

                retryAfter: 0,
            });
        }
    }

    function start() {
        if (
            !isLive() ||
            state !== R.IDLE
        ) {
            return;
        }

        const remainingMs =
            cooldowns.getRemainingMs();

        if (remainingMs > 0) {
            scheduleAttempt(
                null,
                remainingMs
            );

            return;
        }

        beginAttempt();
    }

    function dispose() {
        if (disposed) return;

        disposed = true;

        state = R.DISPOSED;

        clearRetryTimer();

        releaseAttempt();
    }

    function getSnapshot() {
        const cooldownRemainingMs =
            cooldowns.getRemainingMs();

        const retryRemainingMs =
            state === R.WAITING &&
                retryDeadline !== null
                ? Math.max(
                    0,

                    Math.ceil(
                        retryDeadline - now()
                    ),

                    cooldownRemainingMs
                )
                : 0;

        return Object.freeze({
            state,

            retriesUsed,

            maxRetries:
                SOCKET_RETRY_POLICY.maxRetries,

            retriesRemaining: Math.max(
                0,

                SOCKET_RETRY_POLICY.maxRetries -
                retriesUsed
            ),

            hasActiveAttempt:
                activeAttempt !== null,

            hasPendingRetry:
                retryTimer !== null,

            pendingRetryNumber,

            retryRemainingMs,

            cooldownRemainingMs,

            lastErrorCode,
        });
    }

    return Object.freeze({
        start,
        dispose,
        getSnapshot,
    });
}