import { ApiError } from "./apiErrors";

export const PERFORMANCE_SAVE_OUTCOMES = Object.freeze({
    AUTHENTICATION: "authentication",
    PERMISSION: "permission",
    UNAVAILABLE: "unavailable",
    RATE_LIMIT: "rate-limit",
    REJECTED: "rejected",
    UNCERTAIN: "uncertain",
});

const KNOWN_REJECTION_STATUSES = new Set([
    409,
    413,
    415,
    422,
]);

export const classifyPerformanceSaveFailure = (error) => {
    const outcomes = PERFORMANCE_SAVE_OUTCOMES;

    if (!(error instanceof ApiError)) {
        return outcomes.UNCERTAIN;
    }

    switch (error.status) {
        case 401:
            return outcomes.AUTHENTICATION;

        case 403:
            return outcomes.PERMISSION;

        case 404:
            return outcomes.UNAVAILABLE;

        case 429:
            return outcomes.RATE_LIMIT;

        default:
            return KNOWN_REJECTION_STATUSES.has(
                error.status
            )
                ? outcomes.REJECTED
                : outcomes.UNCERTAIN;
    }
};