import { parseRetryAfter } from "./apiErrors";

import {
    DEFAULT_COOLDOWN_SECONDS,
    MAX_COOLDOWN_SECONDS,
    GLOBAL_COOLDOWN_SCOPE,
    isValidCooldownScope,
} from "./apiCooldownPolicies";

export function createCooldownRegistry({
    now = () => performance.now(),
} = {}) {
    const deadlines = new Map();

    const listeners = new Set();

    function subscribe(listener) {
        if (typeof listener !== "function") {
            throw new TypeError(
                "A cooldown listener must be a function."
            );
        }

        listeners.add(listener);

        let subscribed = true;

        return function unsubscribe() {
            if (!subscribed) {
                return;
            }

            subscribed = false;
            listeners.delete(listener);
        };
    }

    function notifyListeners() {
        for (const listener of [...listeners]) {
            if (!listeners.has(listener)) {
                continue;
            }

            try {
                listener();
            } catch {
                // A presentation-layer failure must not
                // interrupt cooldown enforcement.
            }
        }
    }

    function removeExpired(currentTime) {
        for (const [scope, deadline] of deadlines) {
            if (deadline <= currentTime) {
                deadlines.delete(scope);
            }
        }
    }

    function record(scope, retryAfter) {
        if (!isValidCooldownScope(scope)) {
            return 0;
        }

        const currentTime = now();

        removeExpired(currentTime);

        const parsed = parseRetryAfter(retryAfter);

        const seconds = Math.min(
            parsed ?? DEFAULT_COOLDOWN_SECONDS,
            MAX_COOLDOWN_SECONDS
        );

        const existingDeadline =
            deadlines.get(scope) ?? currentTime;

        const proposedDeadline =
            currentTime + seconds * 1000;

        const deadline = Math.max(
            existingDeadline,
            proposedDeadline
        );

        if (
            deadline > currentTime &&
            deadline > existingDeadline
        ) {
            deadlines.set(scope, deadline);
            notifyListeners();
        }

        return Math.max(
            0,
            Math.ceil((deadline - currentTime) / 1000)
        );
    }

    function getRemaining(scope) {
        if (!isValidCooldownScope(scope)) {
            return 0;
        }

        const currentTime = now();

        removeExpired(currentTime);

        const deadline = deadlines.get(scope);

        if (deadline === undefined) {
            return 0;
        }

        return Math.max(
            0,
            Math.ceil((deadline - currentTime) / 1000)
        );
    }

    function getActiveCooldown(scopes = []) {
        const currentTime = now();

        removeExpired(currentTime);

        const applicableScopes = new Set([
            GLOBAL_COOLDOWN_SCOPE,
            ...scopes,
        ]);

        let activeCooldown = null;

        for (const scope of applicableScopes) {
            if (!isValidCooldownScope(scope)) {
                continue;
            }

            const deadline = deadlines.get(scope);

            if (deadline === undefined) {
                continue;
            }

            const retryAfter = Math.ceil(
                (deadline - currentTime) / 1000
            );

            if (
                retryAfter > 0 &&
                (
                    !activeCooldown ||
                    retryAfter > activeCooldown.retryAfter
                )
            ) {
                activeCooldown = {
                    scope,
                    retryAfter,
                };
            }
        }

        return activeCooldown;
    }

    function getSize() {
        removeExpired(now());

        return deadlines.size;
    }

    return Object.freeze({
        record,
        getRemaining,
        getActiveCooldown,
        getSize,
        subscribe,
    });
}

export const apiCooldowns = createCooldownRegistry();