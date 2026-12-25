export function normalizeRequestMethod(method) {
    if (typeof method !== "string") {
        return "";
    }

    const normalized = method.toUpperCase();

    // Express implicitly supports HEAD for GET routes.
    return normalized === "HEAD"
        ? "GET"
        : normalized;
}

export function normalizeRequestPath(path) {
    if (
        typeof path !== "string" ||
        !path.startsWith("/") ||
        path.startsWith("//") ||
        path.includes("\\")
    ) {
        return null;
    }

    try {
        const url = new URL(
            "https:" + "//api.example.invalid/api/v1" + path
        );

        const prefix = "/api/v1";

        if (!url.pathname.startsWith(prefix + "/")) {
            return null;
        }

        const pathname = url.pathname
            .slice(prefix.length)
            .toLowerCase();

        // Express routes are non-strict by default.
        return pathname.replace(/\/$/, "") || "/";
    } catch {
        return null;
    }
}
