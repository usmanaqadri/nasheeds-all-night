const LYRIC_FIELDS = Object.freeze([
    "arab",
    "rom",
    "eng",
]);

const isRecord = (value) =>
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value);

const isObjectId = (value) =>
    typeof value === "string" &&
    /^[a-f\d]{24}$/i.test(value);

export const normalizeCueSnapshot = (snapshot) => {
    if (
        !isRecord(snapshot) ||
        !Number.isSafeInteger(snapshot.durationMs) ||
        snapshot.durationMs <= 0 ||
        !Array.isArray(snapshot.cues)
    ) {
        return null;
    }

    const normalizedCues = [];

    let previousStartMs = -1;

    for (const cue of snapshot.cues) {
        if (
            !isRecord(cue) ||
            !Number.isSafeInteger(cue.startMs) ||
            cue.startMs < 0 ||
            cue.startMs >= snapshot.durationMs ||
            cue.startMs <= previousStartMs ||
            !Array.isArray(cue.lineIds) ||
            !cue.lineIds.every(isObjectId)
        ) {
            return null;
        }

        const lineIds = cue.lineIds.map(
            (id) => id.toLowerCase()
        );

        const includedLineIds = new Set(lineIds);

        const normalizedOverrides = [];
        const overriddenLineIds = new Set();

        const overrides =
            cue.lineOverrides === undefined
                ? []
                : cue.lineOverrides;

        if (!Array.isArray(overrides)) {
            return null;
        }

        for (const override of overrides) {
            if (
                !isRecord(override) ||
                !isObjectId(override.lineId)
            ) {
                return null;
            }

            const lineId =
                override.lineId.toLowerCase();

            if (
                !includedLineIds.has(lineId) ||
                overriddenLineIds.has(lineId)
            ) {
                return null;
            }

            const normalizedOverride = {
                lineId,
            };

            let providedFields = 0;

            for (const field of LYRIC_FIELDS) {
                if (override[field] === undefined) {
                    continue;
                }

                if (
                    typeof override[field] !== "string"
                ) {
                    return null;
                }

                normalizedOverride[field] =
                    override[field];

                providedFields++;
            }

            if (providedFields === 0) {
                return null;
            }

            overriddenLineIds.add(lineId);

            normalizedOverrides.push(
                normalizedOverride
            );
        }

        normalizedOverrides.sort((a, b) =>
            a.lineId < b.lineId
                ? -1
                : a.lineId > b.lineId
                    ? 1
                    : 0
        );

        normalizedCues.push({
            startMs: cue.startMs,
            lineIds,
            lineOverrides: normalizedOverrides,
        });

        previousStartMs = cue.startMs;
    }

    return {
        durationMs: snapshot.durationMs,
        cues: normalizedCues,
    };
};

export const cueSnapshotsMatch = (left, right) => {
    const normalizedLeft =
        normalizeCueSnapshot(left);

    const normalizedRight =
        normalizeCueSnapshot(right);

    if (!normalizedLeft || !normalizedRight) {
        return false;
    }

    return (
        JSON.stringify(normalizedLeft) ===
        JSON.stringify(normalizedRight)
    );
};

export const isValidPerformanceCueRecord = (
    record,
    identity,
    {
        allowLegacyUploadStatus = false,
        allowUnsavedDuration = false,
    } = {}
) => {
    if (
        !isRecord(record) ||
        !isRecord(identity) ||
        !isObjectId(identity.performanceId) ||
        !isObjectId(identity.nasheedId) ||
        typeof identity.userId !== "string" ||
        !identity.userId.length ||
        record._id !== identity.performanceId ||
        record.nasheedId !== identity.nasheedId ||
        record.creatorId !== identity.userId ||
        typeof record.isPublic !== "boolean"
    ) {
        return false;
    }

    const validUploadStatus =
        record.uploadStatus === "ready" ||
        (
            allowLegacyUploadStatus &&
            record.uploadStatus === undefined
        );

    if (!validUploadStatus) {
        return false;
    }

    return (
        allowUnsavedDuration
            ? normalizePersistedCueSnapshot(record)
            : normalizeCueSnapshot(record)
    ) !== null;
};

export const isValidCueSaveResponse = (
    record,
    identity,
    submittedSnapshot
) => {
    return (
        isValidPerformanceCueRecord(
            record,
            identity
        ) &&
        cueSnapshotsMatch(
            record,
            submittedSnapshot
        )
    );
};

export const normalizePersistedCueSnapshot = (record) => {
    if (!isRecord(record)) {
        return null;
    }

    if (
        (
            record.durationMs === undefined ||
            record.durationMs === null
        ) &&
        Array.isArray(record.cues) &&
        record.cues.length === 0
    ) {
        return {
            durationMs: null,
            cues: [],
        };
    }

    return normalizeCueSnapshot(record);
};

export const persistedCueSnapshotsMatch = (left, right) => {
    const normalizedLeft =
        normalizePersistedCueSnapshot(left);

    const normalizedRight =
        normalizePersistedCueSnapshot(right);

    if (!normalizedLeft || !normalizedRight) {
        return false;
    }

    return (
        JSON.stringify(normalizedLeft) ===
        JSON.stringify(normalizedRight)
    );
};

export const CUE_VERIFICATION_RESULTS = Object.freeze({
    CONFIRMED: "confirmed",
    UNCHANGED: "unchanged",
    DIFFERENT: "different",
    INVALID: "invalid",
});

export const classifyCueVerification = (
    record,
    identity,
    submittedSnapshot,
    previousSnapshot
) => {
    const results = CUE_VERIFICATION_RESULTS;

    if (
        !isValidPerformanceCueRecord(
            record,
            identity,
            {
                allowLegacyUploadStatus: true,
                allowUnsavedDuration: true,
            }
        ) ||
        !normalizeCueSnapshot(submittedSnapshot)
    ) {
        return results.INVALID;
    }

    if (
        cueSnapshotsMatch(
            record,
            submittedSnapshot
        )
    ) {
        return results.CONFIRMED;
    }

    if (
        persistedCueSnapshotsMatch(
            record,
            previousSnapshot
        )
    ) {
        return results.UNCHANGED;
    }

    return results.DIFFERENT;
};