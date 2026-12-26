import {
    getApiCooldown,
    subscribeToApiCooldowns,
} from "./apiClient";

export const COOLDOWN_REFRESH_INTERVAL_MS = 250;

export const INACTIVE_API_COOLDOWN = Object.freeze({
    isCoolingDown: false,
    retryAfter: 0,
    scope: null,
});

export function getApiCooldownSnapshot(
    path,
    {
        method = "GET",
        auth = "optional",
        enabled = true,
    } = {},
    readCooldown = getApiCooldown
) {
    if (!enabled || !path) {
        return INACTIVE_API_COOLDOWN;
    }

    const cooldown = readCooldown(path, {
        method,
        auth,
    });

    if (
        !cooldown ||
        !Number.isFinite(cooldown.retryAfter) ||
        cooldown.retryAfter <= 0
    ) {
        return INACTIVE_API_COOLDOWN;
    }

    return Object.freeze({
        isCoolingDown: true,
        retryAfter: Math.ceil(cooldown.retryAfter),
        scope: cooldown.scope ?? null,
    });
}

export function areCooldownSnapshotsEqual(
    first,
    second
) {
    return (
        first.isCoolingDown === second.isCoolingDown &&
        first.retryAfter === second.retryAfter &&
        first.scope === second.scope
    );
}

export function createApiCooldownObserver({
    path,
    method = "GET",
    auth = "optional",
    enabled = true,
    onChange,
    readCooldown = getApiCooldown,
    subscribe = subscribeToApiCooldowns,
    scheduleTimeout = setTimeout,
    cancelTimeout = clearTimeout,
}) {
    if (typeof onChange !== "function") {
        throw new TypeError(
            "A cooldown change callback is required."
        );
    }

    let started = false;
    let disposed = false;

    let timer = null;
    let timerGeneration = 0;
    let unsubscribe = null;
    let previousSnapshot = null;

    function clearTimer() {
        timerGeneration++;

        if (timer === null) {
            return;
        }

        const pendingTimer = timer;
        timer = null;

        cancelTimeout(pendingTimer);
    }

    function refresh() {
        if (!started || disposed) {
            return;
        }

        clearTimer();

        const snapshot = getApiCooldownSnapshot(
            path,
            { method, auth, enabled },
            readCooldown
        );

        if (
            previousSnapshot === null ||
            !areCooldownSnapshotsEqual(
                previousSnapshot,
                snapshot
            )
        ) {
            previousSnapshot = snapshot;
            onChange(snapshot);
        }

        if (
            disposed ||
            !snapshot.isCoolingDown
        ) {
            return;
        }

        const generation = ++timerGeneration;

        timer = scheduleTimeout(() => {
            if (
                disposed ||
                generation !== timerGeneration
            ) {
                return;
            }

            timer = null;
            refresh();
        }, COOLDOWN_REFRESH_INTERVAL_MS);
    }

    function start() {
        if (started || disposed) {
            return;
        }

        started = true;

        if (enabled && path) {
            unsubscribe = subscribe(refresh);
        }

        refresh();
    }

    function dispose() {
        if (disposed) {
            return;
        }

        disposed = true;

        clearTimer();

        if (unsubscribe !== null) {
            unsubscribe();
            unsubscribe = null;
        }
    }

    return Object.freeze({
        start,
        dispose,
    });
}