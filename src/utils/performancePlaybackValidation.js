import {
    normalizePersistedCueSnapshot,
} from "./performanceCueSnapshot";

const isRecord = (value) =>
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value);

const isObjectId = (value) =>
    typeof value === "string" &&
    /^[a-f\d]{24}$/i.test(value);

const isNonEmptyString = (value) =>
    typeof value === "string" &&
    value.trim().length > 0;

const isOptionalString = (value) =>
    value === undefined ||
    typeof value === "string";

const isValidDuration = (value) =>
    Number.isSafeInteger(value) &&
    value > 0;

export const isValidPerformanceSourceKey = (key) => {
    if (
        typeof key !== "string" ||
        !key.startsWith("performances/") ||
        !key.toLowerCase().endsWith(".mp3") ||
        /[\\?#%]/.test(key) ||
        Array.from(key).some((character) => {
            const code = character.charCodeAt(0);
            return code <= 31 || code === 127;
        })
    ) {
        return false;
    }

    return key.split("/").every(
        (part) =>
            part.trim().length > 0 &&
            part === part.trim() &&
            part !== "." &&
            part !== ".."
    );
};

export const isValidPlaybackRecord = (
    record,
    nasheedId
) => {
    if (
        !isRecord(record) ||
        !isObjectId(nasheedId) ||
        !isObjectId(record._id) ||
        record.nasheedId !== nasheedId ||
        !isNonEmptyString(record.creatorId) ||
        !isNonEmptyString(record.title) ||
        !isOptionalString(record.performer) ||
        !isOptionalString(record.description) ||
        typeof record.isPublic !== "boolean" ||
        !isRecord(record.source) ||
        !isValidPerformanceSourceKey(record.source.key) ||
        (
            record.source.provider !== undefined &&
            record.source.provider !== "s3"
        ) ||
        (
            record.uploadStatus !== undefined &&
            record.uploadStatus !== "ready"
        )
    ) {
        return false;
    }

    if (record.isPublic) {
        return isValidDuration(record.durationMs);
    }

    return (
        record.durationMs === undefined ||
        record.durationMs === null ||
        isValidDuration(record.durationMs)
    );
};

const hasValidPlaybackCues = (record) => {
    if (!normalizePersistedCueSnapshot(record)) {
        return false;
    }

    return (
        !record.isPublic ||
        record.cues.length > 0
    );
};

const isValidCollection = (
    records,
    validateRecord
) => {
    if (!Array.isArray(records)) {
        return false;
    }

    const seenIds = new Set();

    for (const record of records) {
        if (!validateRecord(record)) {
            return false;
        }

        const id = record._id.toLowerCase();

        if (seenIds.has(id)) {
            return false;
        }

        seenIds.add(id);
    }

    return true;
};

export const isValidPublicPerformanceCollection = (
    records,
    nasheedId
) =>
    isObjectId(nasheedId) &&
    isValidCollection(
        records,
        (record) =>
            isValidPlaybackRecord(record, nasheedId) &&
            record.isPublic === true &&
            (
                record.cues === undefined ||
                hasValidPlaybackCues(record)
            )
    );

export const isValidPrivatePerformanceCollection = (
    records,
    nasheedId,
    userId
) =>
    isObjectId(nasheedId) &&
    isNonEmptyString(userId) &&
    isValidCollection(
        records,
        (record) =>
            isValidPlaybackRecord(record, nasheedId) &&
            record.creatorId === userId &&
            hasValidPlaybackCues(record)
    );

export const isValidPlaybackDetail = (
    record,
    {
        nasheedId,
        performanceId,
        userId,
        expectedPublic = true,
    } = {}
) => {
    if (
        !isObjectId(performanceId) ||
        typeof expectedPublic !== "boolean" ||
        !isValidPlaybackRecord(record, nasheedId) ||
        record._id !== performanceId ||
        record.isPublic !== expectedPublic ||
        !hasValidPlaybackCues(record)
    ) {
        return false;
    }

    if (!expectedPublic) {
        return (
            isNonEmptyString(userId) &&
            record.creatorId === userId
        );
    }

    return true;
};

export const mergePlaybackCollections = (
    publicRecords,
    personalRecords
) => {
    const available = new Map();

    for (const item of publicRecords) {
        available.set(
            item._id.toLowerCase(),
            item
        );
    }

    for (const item of personalRecords) {
        const id = item._id.toLowerCase();

        if (!available.has(id)) {
            available.set(id, item);
        }
    }

    return Array.from(available.values()).sort((a, b) => {
        const filenameA = a.source.key.split("/").pop();
        const filenameB = b.source.key.split("/").pop();

        return filenameA.localeCompare(
            filenameB,
            undefined,
            {
                numeric: true,
                sensitivity: "base",
            }
        );
    });
};

export const resolvePlaybackSelection = (
    records,
    selectedPerformanceId = null
) => {
    if (typeof selectedPerformanceId === "string") {
        const selected = records.find(
            (item) =>
                item._id.toLowerCase() ===
                selectedPerformanceId.toLowerCase()
        );

        if (selected) {
            return selected._id;
        }
    }

    const initial =
        records.find((item) => item.isPublic) ||
        records[0];

    return initial?._id || null;
};

export const getPlaybackDetailIdentity = (record) => {
    if (!record) return null;

    const snapshot = record.isPublic
        ? null
        : normalizePersistedCueSnapshot(record);

    return JSON.stringify({
        performanceId: record._id,
        nasheedId: record.nasheedId,
        creatorId: record.creatorId,
        isPublic: record.isPublic,
        uploadStatus: record.uploadStatus ?? "ready",
        sourceKey: record.source.key,
        sourceProvider: record.source.provider ?? "s3",
        title: record.title,
        performer: record.performer ?? null,
        description: record.description ?? null,
        durationMs: record.durationMs ?? null,
        updatedAt: record.updatedAt ?? null,
        snapshot,
    });
};
