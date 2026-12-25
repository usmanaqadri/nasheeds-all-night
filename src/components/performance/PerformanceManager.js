import React, {
    useCallback,
    useLayoutEffect,
    useRef,
    useState,
} from "react";

import {
    Box,
    Button,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    Typography,
    Stack,
    Paper,
    CircularProgress,
    Alert,
    Chip,
} from "@mui/material";

import {
    MusicNote,
    EditNote,
    Add,
    Public,
    LockOutlined,
    Refresh,
} from "@mui/icons-material";

import {
    getMyPerformances,
    updatePerformance,
} from "../../utils/performanceApi";

import { useAuth } from "../AuthContext";

import {
    getErrorFeedback,
    FEEDBACK_CATEGORIES,
} from "../../utils/errorFeedback";

import PerformanceEditor from "./PerformanceEditor";
import CreatePerformanceDialog from "./CreatePerformanceDialog";

import { getApiCooldown } from "../../utils/apiClient";

import { useApiCooldown } from "../../hooks/useApiCooldown";

import ApiCooldownNotice from "../ApiCooldownNotice";

import {
    getCooldownButtonLabel,
} from "../../utils/cooldownFeedback";

import {
    classifyPerformanceSaveFailure,
    PERFORMANCE_SAVE_OUTCOMES,
} from "../../utils/performanceSaveOutcome";

const PERSONAL_PERFORMANCE_REQUEST_OPTIONS = Object.freeze({
    method: "GET",
    auth: "required",
});

const PERFORMANCE_WRITE_REQUEST_OPTIONS = Object.freeze({
    method: "PUT",
    auth: "required",
});

const IDLE_EDITOR_OPERATION_STATUS = Object.freeze({
    saving: false,
    verifying: false,
    reconciliationRequired: false,
    lyricsDialogOpen: false,
    acknowledgedSaveUncertainty: false,
});

const getPerformanceWritePath = (performanceId) =>
    `/performance/${encodeURIComponent(performanceId)}`;

const getPersonalPerformancePath = (nasheedId) =>
    `/performance/mine?nasheedId=${encodeURIComponent(nasheedId)}`;

const isValidPerformanceCollection = (
    result,
    nasheedId,
    userId
) => {
    if (!Array.isArray(result)) {
        return false;
    }

    const seenIds = new Set();

    for (const performance of result) {
        if (
            !performance ||
            typeof performance !== "object" ||
            Array.isArray(performance) ||
            typeof performance._id !== "string" ||
            !/^[a-f0-9]{24}$/i.test(performance._id) ||
            seenIds.has(performance._id) ||
            performance.nasheedId !== nasheedId ||
            performance.creatorId !== userId ||
            (
                performance.uploadStatus !== undefined &&
                performance.uploadStatus !== "ready"
            ) ||
            typeof performance.isPublic !== "boolean" ||
            !Array.isArray(performance.cues)
        ) {
            return false;
        }

        seenIds.add(performance._id);
    }

    return true;
};

const isValidPublicationResponse = (
    result,
    performanceId,
    nasheedId,
    userId,
    expectedVisibility
) => {
    return Boolean(
        result &&
        typeof result === "object" &&
        !Array.isArray(result) &&
        result._id === performanceId &&
        result.nasheedId === nasheedId &&
        result.creatorId === userId &&
        result.uploadStatus === "ready" &&
        result.isPublic === expectedVisibility &&
        Array.isArray(result.cues)
    );
};

export default function PerformanceManager({
    nasheed,
    open,
    onClose,
}) {
    const { user, loggedIn } = useAuth();

    const userId = user?.id;
    const nasheedId = nasheed?._id;

    const [performances, setPerformances] = useState([]);
    const [selected, setSelected] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [createOpen, setCreateOpen] = useState(false);
    const [publishingId, setPublishingId] = useState(null);
    const [publishMessage, setPublishMessage] = useState(null);
    const [reconciliationRequired, setReconciliationRequired] = useState(false);
    const [hasLoaded, setHasLoaded] = useState(false);
    const [errorSeverity, setErrorSeverity] = useState("error");

    const [renderedLifecycle, setRenderedLifecycle] =
        useState(null);

    const lifecycleRef = useRef(null);
    const retrievalInFlightRef = useRef(false);
    const publishingInFlightRef = useRef(false);
    const reconciliationRequiredRef = useRef(false);
    const collectionRevisionRef = useRef(0);
    const editorRef = useRef(null);
    const editorSessionRef = useRef(null);
    const editorSessionSequenceRef = useRef(0);

    const [editorSession, setEditorSession] =
        useState(null);
    const [editorOperationStatus, setEditorOperationStatus] =
        useState(IDLE_EDITOR_OPERATION_STATUS);

    const renderedCollectionRevision =
        collectionRevisionRef.current;

    const retrievalCooldownEnabled = Boolean(
        open &&
        loggedIn &&
        userId &&
        nasheedId
    );

    const retrievalPath = nasheedId
        ? getPersonalPerformancePath(nasheedId)
        : null;

    const retrievalCooldown = useApiCooldown(
        retrievalPath,
        {
            ...PERSONAL_PERFORMANCE_REQUEST_OPTIONS,
            enabled: retrievalCooldownEnabled,
        }
    );

    const publicationCooldownEnabled = Boolean(
        retrievalCooldownEnabled &&
        performances.length
    );

    const publicationPath = performances.length
        ? getPerformanceWritePath(performances[0]._id)
        : null;

    const publicationCooldown = useApiCooldown(
        publicationPath,
        {
            ...PERFORMANCE_WRITE_REQUEST_OPTIONS,
            enabled: publicationCooldownEnabled,
        }
    );

    const publicationBlocked =
        !publicationCooldownEnabled ||
        publicationCooldown.isCoolingDown;

    const retrievalBlocked =
        !retrievalCooldownEnabled ||
        retrievalCooldown.isCoolingDown;

    const ownsLifecycle = useCallback((lifecycle) => {
        return Boolean(
            lifecycle &&
            lifecycleRef.current === lifecycle &&
            !lifecycle.controller.signal.aborted
        );
    }, []);

    const isCurrentLifecycle = useCallback(
        (lifecycle) => {
            return Boolean(
                ownsLifecycle(lifecycle) &&
                lifecycle.authenticated &&
                !lifecycle.accessDenied &&
                lifecycle.token === localStorage.getItem("token")
            );
        },
        [ownsLifecycle]
    );

    const ownsEditorSession = useCallback(
        (session) => {
            return Boolean(
                session &&
                editorSessionRef.current === session &&
                ownsLifecycle(session.lifecycle)
            );
        },
        [ownsLifecycle]
    );

    const isCurrentEditorSession = useCallback(
        (session) => {
            return Boolean(
                ownsEditorSession(session) &&
                isCurrentLifecycle(session.lifecycle)
            );
        },
        [ownsEditorSession, isCurrentLifecycle]
    );

    const invalidateEditorSession = useCallback(() => {
        editorSessionRef.current = null;

        setEditorSession(null);
        setEditorOperationStatus(
            IDLE_EDITOR_OPERATION_STATUS
        );
    }, []);

    const beginEditorSession = useCallback(
        (lifecycle, performance) => {
            if (
                !isCurrentLifecycle(lifecycle) ||
                editorSessionRef.current !== null ||
                !isValidPerformanceCollection(
                    [performance],
                    lifecycle.nasheedId,
                    lifecycle.userId
                )
            ) {
                return false;
            }

            const session = Object.freeze({
                id: ++editorSessionSequenceRef.current,
                lifecycle,
                userId: lifecycle.userId,
                nasheedId: lifecycle.nasheedId,
                performanceId: performance._id,
            });

            editorSessionRef.current = session;

            setEditorOperationStatus(
                IDLE_EDITOR_OPERATION_STATUS
            );

            setEditorSession(session);
            setSelected(performance);

            return true;
        },
        [isCurrentLifecycle]
    );

    const requireReconciliation = useCallback(() => {
        reconciliationRequiredRef.current = true;
        setReconciliationRequired(true);
    }, []);

    const clearReconciliation = useCallback(() => {
        reconciliationRequiredRef.current = false;
        setReconciliationRequired(false);
    }, []);

    const revokeLifecycleAccess = useCallback(
        (lifecycle, message, severity = "warning") => {
            if (!ownsLifecycle(lifecycle)) {
                return;
            }

            lifecycle.accessDenied = true;
            collectionRevisionRef.current += 1;

            invalidateEditorSession();
            clearReconciliation();

            setPerformances([]);
            setHasLoaded(false);
            setSelected(null);
            setCreateOpen(false);
            setPublishMessage(null);

            setErrorSeverity(severity);
            setError(message);
        },
        [
            ownsLifecycle,
            clearReconciliation,
            invalidateEditorSession,
        ]
    );

    const invalidateLifecycle = useCallback(
        (lifecycle) => {
            if (!lifecycle) {
                return;
            }

            if (lifecycleRef.current === lifecycle) {
                lifecycleRef.current = null;
                retrievalInFlightRef.current = false;
                publishingInFlightRef.current = false;

                editorSessionRef.current = null;
            }

            lifecycle.controller.abort();
        },
        []
    );

    const retrievePerformances = useCallback(
        async (lifecycle) => {
            if (
                !isCurrentLifecycle(lifecycle) ||
                retrievalInFlightRef.current ||
                publishingInFlightRef.current
            ) {
                return;
            }

            const requestPath = getPersonalPerformancePath(
                lifecycle.nasheedId
            );

            const currentCooldown = getApiCooldown(
                requestPath,
                PERSONAL_PERFORMANCE_REQUEST_OPTIONS
            );

            if (currentCooldown) {
                return;
            }

            retrievalInFlightRef.current = true;
            collectionRevisionRef.current += 1;

            setLoading(true);
            setError(null);
            setErrorSeverity("error");

            try {
                const result = await getMyPerformances(
                    lifecycle.nasheedId,
                    {
                        signal: lifecycle.controller.signal,
                    }
                );

                if (!isCurrentLifecycle(lifecycle)) {
                    return;
                }

                if (
                    !isValidPerformanceCollection(
                        result,
                        lifecycle.nasheedId,
                        lifecycle.userId
                    )
                ) {
                    throw new Error(
                        "Invalid performance collection response"
                    );
                }

                collectionRevisionRef.current += 1;

                setPerformances(result);
                setHasLoaded(true);

                if (reconciliationRequiredRef.current) {
                    clearReconciliation();

                    setPublishMessage({
                        severity: "info",
                        text:
                            "Performances refreshed. The latest retrieved visibility is now displayed.",
                    });
                }
            } catch (error) {
                if (!isCurrentLifecycle(lifecycle)) {
                    return;
                }

                const feedback = getErrorFeedback(error, {
                    fallbackMessage:
                        "Unable to retrieve your performances.",
                });

                if (!feedback) {
                    return;
                }

                if (
                    feedback.category ===
                    FEEDBACK_CATEGORIES.AUTHENTICATION ||
                    feedback.category ===
                    FEEDBACK_CATEGORIES.PERMISSION
                ) {
                    revokeLifecycleAccess(
                        lifecycle,
                        feedback.message,
                        feedback.category ===
                            FEEDBACK_CATEGORIES.AUTHENTICATION
                            ? "warning"
                            : "error"
                    );

                    return;
                }

                if (
                    feedback.category ===
                    FEEDBACK_CATEGORIES.RATE_LIMIT
                ) {
                    setErrorSeverity("warning");

                    setError(
                        "The latest retrieval could not be completed because of a request limit."
                    );

                    return;
                }

                setErrorSeverity(
                    feedback.type === "warning"
                        ? "warning"
                        : "error"
                );

                setError(feedback.message);
            } finally {
                if (ownsLifecycle(lifecycle)) {
                    collectionRevisionRef.current += 1;
                    retrievalInFlightRef.current = false;
                    setLoading(false);

                    if (
                        lifecycle.token !==
                        localStorage.getItem("token")
                    ) {
                        revokeLifecycleAccess(
                            lifecycle,
                            "Your authentication could not be confirmed. Sign in again to continue."
                        );
                    }
                }
            }
        },
        [
            isCurrentLifecycle,
            ownsLifecycle,
            revokeLifecycleAccess,
            clearReconciliation
        ]
    );

    useLayoutEffect(() => {
        retrievalInFlightRef.current = false;
        publishingInFlightRef.current = false;
        collectionRevisionRef.current += 1;

        invalidateEditorSession();
        clearReconciliation();

        setPublishingId(null);
        setPublishMessage(null);

        if (!open) {
            lifecycleRef.current = null;
            setRenderedLifecycle(null);
            setSelected(null);
            setCreateOpen(false);
            setPerformances([]);
            setHasLoaded(false);
            setLoading(false);
            setError(null);
            setErrorSeverity("error");

            return;
        }

        const token = localStorage.getItem("token");

        const lifecycle = {
            controller: new AbortController(),
            token,
            userId,
            nasheedId,
            accessDenied: false,
            authenticated: Boolean(
                loggedIn &&
                userId &&
                token &&
                nasheedId
            ),
        };

        lifecycleRef.current = lifecycle;
        setRenderedLifecycle(lifecycle);
        setSelected(null);
        setCreateOpen(false);
        setPerformances([]);
        setHasLoaded(false);
        setLoading(false);
        setError(null);
        setErrorSeverity("error");

        if (lifecycle.authenticated) {
            void retrievePerformances(lifecycle);
        } else {
            setErrorSeverity("warning");

            setError(
                "Sign in to manage your performances."
            );
        }

        return () => {
            invalidateLifecycle(lifecycle);
        };
    }, [
        open,
        nasheedId,
        userId,
        loggedIn,
        retrievePerformances,
        invalidateLifecycle,
        clearReconciliation,
        invalidateEditorSession
    ]);

    const authenticatedLifecycle =
        isCurrentLifecycle(renderedLifecycle);

    const retrievalFeedbackMessage =
        !authenticatedLifecycle && !error
            ? "Your authentication could not be confirmed. Sign in again to continue."
            : error;

    const showingPreviousCollection = Boolean(
        authenticatedLifecycle &&
        hasLoaded &&
        error
    );

    const retrievalActionDisabled =
        !authenticatedLifecycle ||
        loading ||
        retrievalBlocked ||
        createOpen ||
        Boolean(selected) ||
        Boolean(publishingId);

    const collectionActionsDisabled =
        !authenticatedLifecycle ||
        !hasLoaded ||
        loading ||
        createOpen ||
        Boolean(publishingId) ||
        reconciliationRequired;

    const publicationActionDisabled =
        collectionActionsDisabled ||
        publicationBlocked;

    const handleRetryRetrieval = () => {
        if (
            !open ||
            !isCurrentLifecycle(renderedLifecycle) ||
            retrievalInFlightRef.current ||
            publishingInFlightRef.current ||
            renderedCollectionRevision !==
            collectionRevisionRef.current ||
            retrievalBlocked ||
            createOpen ||
            selected ||
            publishingId
        ) {
            return;
        }

        void retrievePerformances(renderedLifecycle);
    };

    const canManageCollection = () => {
        return Boolean(
            open &&
            isCurrentLifecycle(renderedLifecycle) &&
            !retrievalInFlightRef.current &&
            !publishingInFlightRef.current &&
            !reconciliationRequiredRef.current &&
            renderedCollectionRevision ===
            collectionRevisionRef.current &&
            hasLoaded &&
            !createOpen &&
            !selected &&
            !publishingId
        );
    };

    const handleOpenCreate = () => {
        if (!canManageCollection()) {
            return;
        }

        collectionRevisionRef.current += 1;

        setCreateOpen(true);
    };

    const handleOpenEditor = (performance) => {
        if (!canManageCollection()) {
            return;
        }

        const currentPerformance = performances.find(
            (item) => item._id === performance?._id
        );

        if (!currentPerformance) {
            return;
        }

        if (
            !beginEditorSession(
                renderedLifecycle,
                currentPerformance
            )
        ) {
            return;
        }

        collectionRevisionRef.current += 1;
    };

    const handleCreated = (created) => {
        if (
            !isCurrentLifecycle(renderedLifecycle) ||
            retrievalInFlightRef.current ||
            publishingInFlightRef.current ||
            reconciliationRequiredRef.current ||
            renderedCollectionRevision !==
            collectionRevisionRef.current ||
            !createOpen
        ) {
            return;
        }

        if (
            !beginEditorSession(
                renderedLifecycle,
                created
            )
        ) {
            return;
        }

        collectionRevisionRef.current += 1;

        setPerformances((previous) => [
            created,
            ...previous.filter(
                (performance) =>
                    performance._id !== created._id
            ),
        ]);

        setCreateOpen(false);
    };

    const handleCloseCreate = () => {
        if (
            !isCurrentLifecycle(renderedLifecycle) ||
            !createOpen ||
            renderedCollectionRevision !==
            collectionRevisionRef.current
        ) {
            return;
        }

        collectionRevisionRef.current += 1;

        setCreateOpen(false);
    };

    const canPublishPerformance = (performanceId) => {
        if (
            !canManageCollection() ||
            typeof performanceId !== "string" ||
            !/^[a-f0-9]{24}$/i.test(performanceId)
        ) {
            return false;
        }

        const currentCooldown = getApiCooldown(
            getPerformanceWritePath(performanceId),
            PERFORMANCE_WRITE_REQUEST_OPTIONS
        );

        return !currentCooldown;
    };

    const handleTogglePublish = async (performance) => {
        const lifecycle = renderedLifecycle;

        if (!canManageCollection()) {
            return;
        }

        const currentPerformance = performances.find(
            (item) => item._id === performance?._id
        );

        if (
            !currentPerformance ||
            typeof currentPerformance.isPublic !== "boolean"
        ) {
            return;
        }

        if (!canPublishPerformance(currentPerformance._id)) {
            return;
        }

        setPublishMessage(null);

        const nextIsPublic = !currentPerformance.isPublic;

        if (nextIsPublic) {
            if (!nasheed?.isPublic) {
                setPublishMessage({
                    severity: "error",
                    text: "The nasheed must be public before publishing a performance.",
                });

                return;
            }

            if (
                !Array.isArray(currentPerformance.cues) ||
                !currentPerformance.cues.length ||
                !Number.isInteger(currentPerformance.durationMs) ||
                currentPerformance.durationMs <= 0
            ) {
                setPublishMessage({
                    severity: "error",
                    text: "Save your timestamps before publishing this performance.",
                });

                return;
            }
        }

        const confirmed = window.confirm(
            nextIsPublic
                ? "Publish this performance? Everyone will be able to play this recording with its synchronized lyrics."
                : "Unpublish this performance? It will no longer be available to other listeners in the app."
        );

        if (
            !confirmed ||
            !canPublishPerformance(currentPerformance._id)
        ) {
            return;
        }

        publishingInFlightRef.current = true;
        collectionRevisionRef.current += 1;

        setPublishingId(currentPerformance._id);

        try {
            const updated = await updatePerformance(
                currentPerformance._id,
                {
                    isPublic: nextIsPublic,
                },
                {
                    signal: lifecycle.controller.signal,
                }
            );

            if (!isCurrentLifecycle(lifecycle)) {
                return;
            }

            if (
                !isValidPublicationResponse(
                    updated,
                    currentPerformance._id,
                    lifecycle.nasheedId,
                    lifecycle.userId,
                    nextIsPublic
                )
            ) {
                throw new Error(
                    "Invalid publication response"
                );
            }

            collectionRevisionRef.current += 1;

            setPerformances((previous) =>
                previous.map((item) =>
                    item._id === currentPerformance._id
                        ? updated
                        : item
                )
            );

            setPublishMessage({
                severity: "success",
                text: nextIsPublic
                    ? "Performance published successfully."
                    : "Performance unpublished successfully.",
            });
        } catch (error) {
            if (!isCurrentLifecycle(lifecycle)) {
                return;
            }

            const outcome =
                classifyPerformanceSaveFailure(error);

            const outcomes = PERFORMANCE_SAVE_OUTCOMES;

            const feedback = getErrorFeedback(error, {
                fallbackMessage:
                    "Unable to update performance visibility.",
            });

            if (outcome === outcomes.AUTHENTICATION) {
                revokeLifecycleAccess(
                    lifecycle,
                    feedback?.message ||
                    "Your authentication could not be confirmed. Sign in again to continue."
                );

                return;
            }

            if (outcome === outcomes.PERMISSION) {
                revokeLifecycleAccess(
                    lifecycle,
                    "You do not have permission to change " +
                    "this performance's visibility. Access to " +
                    "the performance collection could not be confirmed.",
                    "error"
                );

                return;
            }

            if (outcome === outcomes.UNAVAILABLE) {
                revokeLifecycleAccess(
                    lifecycle,
                    "This performance is no longer available. " +
                    "Reopen the performance manager to retrieve " +
                    "your performances again.",
                    "warning"
                );

                return;
            }

            if (outcome === outcomes.RATE_LIMIT) {
                setPublishMessage({
                    severity: "warning",
                    text:
                        "The visibility update could not be " +
                        "completed because of a request limit. " +
                        "Try again when the cooldown ends.",
                });

                return;
            }

            if (outcome === outcomes.REJECTED) {
                setPublishMessage({
                    severity: feedback?.type || "error",
                    text:
                        feedback?.message ||
                        "The visibility update was rejected.",
                });

                return;
            }

            requireReconciliation();
        } finally {
            if (ownsLifecycle(lifecycle)) {
                collectionRevisionRef.current += 1;

                publishingInFlightRef.current = false;

                setPublishingId(null);

                if (
                    lifecycle.token !==
                    localStorage.getItem("token")
                ) {
                    revokeLifecycleAccess(
                        lifecycle,
                        "Your authentication could not be confirmed. Sign in again to continue."
                    );
                }
            }
        }
    };


    const handleSaved = (session, saved) => {
        if (
            !isCurrentEditorSession(session) ||
            session !== editorSession ||
            session.lifecycle !== renderedLifecycle ||
            retrievalInFlightRef.current ||
            publishingInFlightRef.current ||
            reconciliationRequiredRef.current ||
            renderedCollectionRevision !==
            collectionRevisionRef.current ||
            !selected ||
            selected._id !== session.performanceId ||
            saved?._id !== session.performanceId ||
            !isValidPerformanceCollection(
                [saved],
                session.nasheedId,
                session.userId
            )
        ) {
            return;
        }

        collectionRevisionRef.current += 1;

        setPerformances((previous) =>
            previous.map((performance) =>
                performance._id === saved._id
                    ? saved
                    : performance
            )
        );

        setSelected(saved);
    };

    const handleDismissPublishMessage = () => {
        if (!isCurrentLifecycle(renderedLifecycle)) {
            return;
        }

        setPublishMessage((current) =>
            current === publishMessage
                ? null
                : current
        );
    };

    const handleEditorOperationStatusChange = useCallback(
        (session, status) => {
            if (
                !ownsEditorSession(session) ||
                !status ||
                typeof status.saving !== "boolean" ||
                typeof status.verifying !== "boolean" ||
                typeof status.reconciliationRequired !== "boolean" ||
                typeof status.lyricsDialogOpen !== "boolean" ||
                typeof status.acknowledgedSaveUncertainty !== "boolean"
            ) {
                return;
            }

            setEditorOperationStatus((previous) => {
                if (!ownsEditorSession(session)) {
                    return previous;
                }

                if (
                    previous.saving === status.saving &&
                    previous.verifying === status.verifying &&
                    previous.reconciliationRequired ===
                    status.reconciliationRequired &&
                    previous.lyricsDialogOpen ===
                    status.lyricsDialogOpen &&
                    previous.acknowledgedSaveUncertainty ===
                    status.acknowledgedSaveUncertainty
                ) {
                    return previous;
                }

                return {
                    saving: status.saving,

                    verifying: status.verifying,

                    reconciliationRequired:
                        status.reconciliationRequired,

                    lyricsDialogOpen:
                        status.lyricsDialogOpen,

                    acknowledgedSaveUncertainty:
                        status.acknowledgedSaveUncertainty,
                };
            });
        },
        [ownsEditorSession]
    );

    const handleCurrentEditorOperationStatusChange =
        useCallback(
            (status) => {
                handleEditorOperationStatusChange(
                    editorSession,
                    status
                );
            },
            [
                editorSession,
                handleEditorOperationStatusChange,
            ]
        );

    const readEditorOperationStatus = () => {
        const session = editorSession;

        if (
            !selected ||
            !ownsEditorSession(session) ||
            session.lifecycle !== renderedLifecycle ||
            session.performanceId !== selected._id
        ) {
            return null;
        }

        const editor = editorRef.current;

        if (
            !editor ||
            editor.editorSession !== session ||
            typeof editor.getOperationStatus !== "function"
        ) {
            return null;
        }

        const status = editor.getOperationStatus();

        if (
            !status ||
            typeof status.saving !== "boolean" ||
            typeof status.verifying !== "boolean" ||
            typeof status.reconciliationRequired !== "boolean" ||
            typeof status.lyricsDialogOpen !== "boolean" ||
            typeof status.acknowledgedSaveUncertainty !== "boolean"
        ) {
            return null;
        }

        return status;
    };

    const hasActiveEditorOperation = () => {
        if (
            editorSessionRef.current !== editorSession
        ) {
            return true;
        }

        if (!selected) {
            return editorSessionRef.current !== null;
        }

        const status = readEditorOperationStatus();

        if (!status) {
            return true;
        }

        return Boolean(
            status.saving ||
            status.verifying ||
            status.lyricsDialogOpen
        );
    };

    const confirmLeave = () => {
        if (!selected) {
            return true;
        }

        const status = readEditorOperationStatus();

        if (
            !status ||
            status.saving ||
            status.verifying ||
            status.lyricsDialogOpen
        ) {
            return false;
        }

        if (
            status.reconciliationRequired &&
            status.acknowledgedSaveUncertainty
        ) {
            return window.confirm(
                "Your latest uncertain timestamp save has not " +
                "been resolved, and uncertainty from an earlier " +
                "acknowledged save also remains. One or more " +
                "earlier requests may still complete and " +
                "overwrite more recent timestamps.\n\n" +

                "Leaving will discard your local draft, " +
                "verification state and uncertainty tracking. " +
                "Retrieve your performances again before " +
                "making further changes.\n\n" +

                "Leave despite the unresolved save uncertainty?"
            );
        }

        if (status.reconciliationRequired) {
            return window.confirm(
                "The outcome of your previous timestamp save " +
                "has not been resolved. The server may already " +
                "have applied your changes, or the request " +
                "may still complete.\n\n" +

                "Leaving will discard your local draft and " +
                "verification state. Retrieve your performances " +
                "again before making further changes.\n\n" +

                "Leave without resolving the previous save?"
            );
        }

        if (status.acknowledgedSaveUncertainty) {
            return window.confirm(
                "An earlier timestamp save remains uncertain, " +
                "even if a subsequent save was successful. " +
                "The earlier request may still complete and " +
                "overwrite more recent timestamps.\n\n" +

                "Leaving will discard your local draft and " +
                "uncertainty tracking. Retrieve your performances " +
                "again before making further changes.\n\n" +

                "Leave despite the acknowledged save uncertainty?"
            );
        }

        return window.confirm(
            "Leave the timestamp editor? Unsaved changes will be lost."
        );
    };

    const handleBackToPerformances = () => {
        const lifecycle = renderedLifecycle;

        const canLeaveEditor = () => {
            return Boolean(
                isCurrentLifecycle(lifecycle) &&
                !publishingInFlightRef.current &&
                !retrievalInFlightRef.current &&
                !hasActiveEditorOperation() &&
                !reconciliationRequiredRef.current &&
                selected &&
                renderedCollectionRevision ===
                collectionRevisionRef.current
            );
        };

        if (!canLeaveEditor()) {
            return;
        }

        if (!confirmLeave()) {
            return;
        }

        if (!canLeaveEditor()) {
            return;
        }

        const editorStatus = readEditorOperationStatus();

        if (!editorStatus) {
            return;
        }

        collectionRevisionRef.current += 1;

        invalidateEditorSession();
        setSelected(null);

        if (
            editorStatus.reconciliationRequired ||
            editorStatus.acknowledgedSaveUncertainty
        ) {
            setHasLoaded(false);
            setPerformances([]);
            setPublishMessage(null);
            setErrorSeverity("warning");

            setError(
                "Timestamp save uncertainty remains. An earlier " +
                "request may still complete on the server. " +
                "Retrieve your performances again before " +
                "making further changes."
            );
        }
    };

    const handleClose = () => {
        const lifecycle = renderedLifecycle;

        const canCloseManager = () => {
            return Boolean(
                ownsLifecycle(lifecycle) &&
                !hasActiveEditorOperation() &&
                !publishingInFlightRef.current &&
                renderedCollectionRevision ===
                collectionRevisionRef.current &&
                !(
                    isCurrentLifecycle(lifecycle) &&
                    createOpen
                )
            );
        };

        if (!canCloseManager()) {
            return;
        }

        if (!confirmLeave()) {
            return;
        }

        if (
            reconciliationRequiredRef.current &&
            !window.confirm(
                "The visibility update could not be confirmed. " +
                "The server may already have applied the change. " +
                "Close without refreshing? Performances will " +
                "need to be retrieved again when you reopen " +
                "this manager."
            )
        ) {
            return;
        }

        if (!canCloseManager()) {
            return;
        }

        invalidateEditorSession();
        invalidateLifecycle(lifecycle);

        setLoading(false);
        setSelected(null);

        onClose();
    };

    const canRenderEditor = Boolean(
        open &&
        selected &&
        ownsEditorSession(editorSession) &&
        editorSession.lifecycle === renderedLifecycle &&
        editorSession.performanceId === selected._id &&
        editorSession.userId === userId &&
        editorSession.nasheedId === nasheedId &&
        loggedIn
    );

    const editorDismissalBlocked = Boolean(
        selected &&
        (
            editorOperationStatus.saving ||
            editorOperationStatus.verifying ||
            editorOperationStatus.lyricsDialogOpen
        )
    );

    return (
        <>
            <Dialog
                open={open}
                onClose={handleClose}
                fullScreen={Boolean(selected)}
                fullWidth
                maxWidth="md"
                disableEscapeKeyDown={editorDismissalBlocked}
            >
                <DialogTitle>
                    {selected
                        ? "Performance Timestamp Editor"
                        : "Manage Performances"}
                </DialogTitle>

                {editorDismissalBlocked && (
                    <Box sx={{ px: 3, pb: 1.5 }}>
                        <Typography
                            role="status"
                            variant="body2"
                            color="text.secondary"
                        >
                            {editorOperationStatus.saving
                                ? "Please wait for the timestamp save to finish before leaving."
                                : editorOperationStatus.verifying
                                    ? "Please wait for verification to finish before leaving."
                                    : "Close the lyric editor before leaving the timestamp editor."}
                        </Typography>
                    </Box>
                )}

                <DialogContent dividers>
                    {!loading &&
                        !selected &&
                        isCurrentLifecycle(renderedLifecycle) &&
                        retrievalCooldown.isCoolingDown && (
                            <ApiCooldownNotice
                                cooldown={retrievalCooldown}
                                sx={{ mb: 2 }}
                            />
                        )}
                    {!loading &&
                        !selected &&
                        !publishingId &&
                        !createOpen &&
                        authenticatedLifecycle &&
                        publicationCooldown.isCoolingDown &&
                        !(
                            retrievalCooldown.isCoolingDown &&
                            retrievalCooldown.scope === publicationCooldown.scope
                        ) && (
                            <ApiCooldownNotice
                                cooldown={publicationCooldown}
                                sx={{ mb: 2 }}
                            />
                        )}
                    {authenticatedLifecycle &&
                        reconciliationRequired && (
                            <Alert
                                severity="warning"
                                sx={{ mb: 2 }}
                                action={
                                    <Button
                                        color="inherit"
                                        size="small"
                                        disabled={retrievalActionDisabled}
                                        onClick={handleRetryRetrieval}
                                    >
                                        {getCooldownButtonLabel(
                                            "Refresh",
                                            retrievalCooldown
                                        )}
                                    </Button>
                                }
                            >
                                The outcome of the visibility update
                                could not be confirmed.

                                <Typography
                                    variant="body2"
                                    sx={{ mt: 0.5 }}
                                >
                                    Previously loaded information may
                                    be outdated. Refresh performances
                                    before making further changes.
                                </Typography>
                            </Alert>
                        )}
                    {retrievalFeedbackMessage && (
                        <Alert
                            severity={
                                !authenticatedLifecycle && !error
                                    ? "warning"
                                    : errorSeverity
                            }
                            sx={{ mb: 2 }}
                            action={
                                authenticatedLifecycle && !selected && (
                                    <Button
                                        color="inherit"
                                        size="small"
                                        disabled={retrievalActionDisabled}
                                        onClick={handleRetryRetrieval}
                                    >
                                        {getCooldownButtonLabel(
                                            "Retry",
                                            retrievalCooldown
                                        )}
                                    </Button>
                                )
                            }
                        >
                            {retrievalFeedbackMessage}

                            {showingPreviousCollection && (
                                <Typography
                                    variant="body2"
                                    sx={{ mt: 0.5 }}
                                >
                                    Showing previously loaded performances.
                                    Refresh to retrieve the latest collection.
                                </Typography>
                            )}
                        </Alert>
                    )}

                    {loading && hasLoaded && authenticatedLifecycle && (
                        <Stack
                            direction="row"
                            alignItems="center"
                            spacing={1}
                            role="status"
                            sx={{ mb: 2 }}
                        >
                            <CircularProgress size={18} />

                            <Typography
                                variant="body2"
                                color="text.secondary"
                            >
                                Refreshing performances...
                            </Typography>
                        </Stack>
                    )}
                    {publishingId && authenticatedLifecycle && (
                        <Stack
                            direction="row"
                            alignItems="center"
                            spacing={1}
                            role="status"
                            sx={{ mb: 2 }}
                        >
                            <CircularProgress
                                size={18}
                                aria-hidden="true"
                            />

                            <Typography
                                variant="body2"
                                color="text.secondary"
                            >
                                Updating performance visibility...
                            </Typography>
                        </Stack>
                    )}
                    {!authenticatedLifecycle && !canRenderEditor ? null : loading && !hasLoaded && !canRenderEditor ? (
                        <Box sx={{ textAlign: "center", p: 4 }}>
                            <CircularProgress
                                aria-label="Loading performances"
                            />
                        </Box>
                    ) : canRenderEditor ? (
                        <PerformanceEditor
                            ref={editorRef}
                            key={editorSession.id}
                            editorSession={editorSession}
                            nasheed={nasheed}
                            performance={selected}
                            onSaved={(saved) =>
                                handleSaved(editorSession, saved)
                            }
                            onOperationStatusChange={
                                handleCurrentEditorOperationStatusChange
                            }
                        />
                    ) : (
                        <Stack spacing={2}>
                            <Stack
                                direction={{ xs: "column", sm: "row" }}
                                alignItems={{ xs: "stretch", sm: "center" }}
                                justifyContent="space-between"
                                spacing={2}
                            >
                                {publishMessage && (
                                    <Alert
                                        severity={publishMessage.severity}
                                        onClose={handleDismissPublishMessage}
                                    >
                                        {publishMessage.text}
                                    </Alert>
                                )}
                                <Typography variant="h6">
                                    {nasheed?.engTitle}
                                </Typography>

                                <Stack
                                    direction="row"
                                    spacing={1}
                                    flexWrap="wrap"
                                    useFlexGap
                                >
                                    {hasLoaded && (
                                        <Button
                                            variant="outlined"
                                            startIcon={<Refresh />}
                                            disabled={retrievalActionDisabled}
                                            onClick={handleRetryRetrieval}
                                        >
                                            {getCooldownButtonLabel(
                                                "Refresh",
                                                retrievalCooldown
                                            )}
                                        </Button>
                                    )}

                                    <Button
                                        variant="contained"
                                        startIcon={<Add />}
                                        onClick={handleOpenCreate}
                                        disabled={collectionActionsDisabled}
                                    >
                                        Create Performance
                                    </Button>
                                </Stack>
                            </Stack>
                            {!hasLoaded &&
                                !loading &&
                                !error &&
                                isCurrentLifecycle(renderedLifecycle) && (
                                    <Button
                                        variant="outlined"
                                        disabled={retrievalActionDisabled}
                                        onClick={handleRetryRetrieval}
                                    >
                                        {getCooldownButtonLabel(
                                            "Load performances",
                                            retrievalCooldown
                                        )}
                                    </Button>
                                )}
                            {hasLoaded &&
                                !performances.length &&
                                !loading &&
                                !error &&
                                !retrievalCooldown.isCoolingDown && (
                                    <Alert severity="info">
                                        You have no performances for this nasheed.
                                    </Alert>
                                )}

                            {showingPreviousCollection &&
                                !performances.length && (
                                    <Alert severity="info">
                                        The previously loaded collection was empty.
                                        Its current contents could not be confirmed.
                                    </Alert>
                                )}
                            {performances.map((performance) => (
                                <Paper
                                    key={performance._id}
                                    variant="outlined"
                                    sx={{ p: 2 }}
                                >
                                    <Stack spacing={2}>
                                        <Stack
                                            direction="row"
                                            alignItems="center"
                                            spacing={2}
                                        >
                                            <MusicNote color="primary" />

                                            <Box sx={{ flex: 1 }}>
                                                <Typography fontWeight={600}>
                                                    {performance.title}
                                                </Typography>

                                                {performance.performer && (
                                                    <Typography color="text.secondary">
                                                        {performance.performer}
                                                    </Typography>
                                                )}

                                                <Typography
                                                    variant="body2"
                                                    color="text.secondary"
                                                >
                                                    {performance.cues?.length || 0} cues
                                                </Typography>
                                            </Box>

                                            <Chip
                                                size="small"
                                                icon={
                                                    reconciliationRequired
                                                        ? undefined
                                                        : performance.isPublic
                                                            ? <Public />
                                                            : <LockOutlined />
                                                }
                                                label={
                                                    reconciliationRequired
                                                        ? performance.isPublic
                                                            ? "Previously published"
                                                            : "Previously draft"
                                                        : performance.isPublic
                                                            ? "Published"
                                                            : "Draft"
                                                }
                                                color={
                                                    reconciliationRequired
                                                        ? "warning"
                                                        : performance.isPublic
                                                            ? "success"
                                                            : "default"
                                                }
                                                variant="outlined"
                                            />
                                        </Stack>

                                        <Stack
                                            direction="row"
                                            justifyContent="flex-end"
                                            spacing={1}
                                            flexWrap="wrap"
                                            useFlexGap
                                        >
                                            <Button
                                                startIcon={<EditNote />}
                                                disabled={collectionActionsDisabled}
                                                onClick={() => handleOpenEditor(performance)}
                                            >
                                                Edit timestamps
                                            </Button>

                                            <Button
                                                variant={
                                                    performance.isPublic
                                                        ? "outlined"
                                                        : "contained"
                                                }
                                                color={
                                                    performance.isPublic
                                                        ? "inherit"
                                                        : "primary"
                                                }
                                                disabled={publicationActionDisabled}
                                                startIcon={
                                                    publishingId === performance._id
                                                        ? (
                                                            <CircularProgress
                                                                size={18}
                                                                color="inherit"
                                                            />
                                                        )
                                                        : performance.isPublic
                                                            ? <LockOutlined />
                                                            : <Public />
                                                }
                                                onClick={() =>
                                                    handleTogglePublish(performance)
                                                }
                                            >
                                                {publishingId === performance._id
                                                    ? "Please wait..."
                                                    : getCooldownButtonLabel(
                                                        performance.isPublic
                                                            ? "Unpublish"
                                                            : "Publish",
                                                        publicationCooldown
                                                    )}
                                            </Button>
                                        </Stack>
                                    </Stack>
                                </Paper>
                            ))}

                        </Stack>
                    )}
                </DialogContent>

                <DialogActions>
                    {authenticatedLifecycle && selected && (
                        <Button disabled={editorDismissalBlocked} onClick={handleBackToPerformances}>
                            Back to performances
                        </Button>
                    )}

                    <Button
                        onClick={handleClose}
                        disabled={
                            Boolean(publishingId) ||
                            editorDismissalBlocked
                        }
                    >
                        Close
                    </Button>
                </DialogActions>
            </Dialog>

            <CreatePerformanceDialog
                nasheed={nasheed}
                open={
                    open &&
                    createOpen &&
                    authenticatedLifecycle
                }
                onClose={handleCloseCreate}
                onCreated={handleCreated}
            />
        </>
    );
}