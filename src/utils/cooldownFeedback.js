export function formatCooldownDuration(seconds) {
    if (
        typeof seconds !== "number" ||
        !Number.isFinite(seconds) ||
        seconds <= 0
    ) {
        return "";
    }

    const total = Math.ceil(seconds);

    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const remainingSeconds = total % 60;

    const parts = [];

    if (hours > 0) {
        parts.push(
            `${hours} hour${hours === 1 ? "" : "s"}`
        );
    }

    if (minutes > 0) {
        parts.push(
            `${minutes} minute${minutes === 1 ? "" : "s"}`
        );
    }

    if (remainingSeconds > 0) {
        parts.push(
            `${remainingSeconds} second${remainingSeconds === 1 ? "" : "s"
            }`
        );
    }

    return parts.join(" ");
}

export function formatCompactCooldown(seconds) {
    if (
        typeof seconds !== "number" ||
        !Number.isFinite(seconds) ||
        seconds <= 0
    ) {
        return "";
    }

    const total = Math.ceil(seconds);

    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const remainingSeconds = total % 60;

    const parts = [];

    if (hours > 0) {
        parts.push(`${hours}h`);
    }

    if (minutes > 0) {
        parts.push(`${minutes}m`);
    }

    if (remainingSeconds > 0) {
        parts.push(`${remainingSeconds}s`);
    }

    return parts.join(" ");
}

export function getCooldownFeedback(
    cooldown,
    { compact = false } = {}
) {
    if (cooldown?.isCoolingDown !== true) {
        return null;
    }

    const duration = compact
        ? formatCompactCooldown(cooldown.retryAfter)
        : formatCooldownDuration(cooldown.retryAfter);

    if (!duration) {
        return null;
    }

    return Object.freeze({
        title: compact
            ? null
            : "Please wait before trying again",

        message: compact
            ? `Try again in ${duration}.`
            : `Too many requests. You can try again in ${duration}.`,

        duration,

        severity: "warning",
    });
}

export function getCooldownButtonLabel(
    label,
    cooldown
) {
    if (cooldown?.isCoolingDown !== true) {
        return label;
    }

    const duration = formatCompactCooldown(
        cooldown.retryAfter
    );

    return duration
        ? `${label} (${duration})`
        : label;
}