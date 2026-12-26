import {
    getSocketServerDelayMs,
} from "./sessionSocketRetryPolicies";

export function createSocketCooldownRegistry({
    now = () => performance.now(),
} = {}) {
    let deadline = 0;

    function record(retryAfter) {
        const delayMs =
            getSocketServerDelayMs(retryAfter);

        if (delayMs === 0) {
            return getRemainingMs();
        }

        deadline = Math.max(
            deadline,
            now() + delayMs
        );

        return getRemainingMs();
    }

    function getRemainingMs() {
        return Math.max(
            0,
            Math.ceil(deadline - now())
        );
    }

    function getDeadline() {
        return getRemainingMs() > 0
            ? deadline
            : null;
    }

    return Object.freeze({
        record,
        getRemainingMs,
        getDeadline,
    });
}

export const sessionSocketCooldowns =
    createSocketCooldownRegistry();