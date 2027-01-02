import React, {
    useState,
    useRef,
    useMemo,
    useEffect,
    useCallback,
    useLayoutEffect,
    forwardRef,
    useImperativeHandle,
} from "react";

import {
    Box,
    Button,
    Typography,
    Paper,
    Stack,
    IconButton,
    Checkbox,
    FormControlLabel,
    TextField,
    MenuItem,
    Alert,
    Slider,
    Chip,
} from "@mui/material";

import {
    PlayArrow,
    Pause,
    DeleteOutline,
    EditOutlined,
} from "@mui/icons-material";

import { getNasheedSlides } from "../../utils/nasheedSlides";
import { getNasheedLineMap, resolvePerformanceCueLines } from "../../utils/performanceSlides";

import {
    getPerformanceAudioUrl,
    updatePerformance,
    getMyPerformances
} from "../../utils/performanceApi";
import PerformanceWaveform from "./PerformanceWaveform";
import CueLyricsDialog from "./CueLyricsDialog";
import { useAuth } from "../AuthContext";

import { getErrorFeedback } from "../../utils/errorFeedback";

import { getApiCooldown } from "../../utils/apiClient";

import { useApiCooldown } from "../../hooks/useApiCooldown";

import ApiCooldownNotice from "../ApiCooldownNotice";

import {
    getCooldownButtonLabel,
} from "../../utils/cooldownFeedback";

import {
    normalizeCueSnapshot,
    normalizePersistedCueSnapshot,
    isValidCueSaveResponse,
    classifyCueVerification,
    CUE_VERIFICATION_RESULTS,
} from "../../utils/performanceCueSnapshot";

import {
    PERFORMANCE_SAVE_OUTCOMES,
    classifyPerformanceSaveFailure,
} from "../../utils/performanceSaveOutcome";

const formatTime = (ms) => {
    const value = Math.max(0, Math.round(ms));
    const minutes = Math.floor(value / 60000);
    const seconds = Math.floor((value % 60000) / 1000);
    const milliseconds = value % 1000;

    return (
        `${String(minutes).padStart(2, "0")}:` +
        `${String(seconds).padStart(2, "0")}.` +
        `${String(milliseconds).padStart(3, "0")}`
    );
};

const PERFORMANCE_WRITE_REQUEST_OPTIONS = Object.freeze({
    method: "PUT",
    auth: "required",
});

const getPerformanceWritePath = (performanceId) =>
    `/performance/${encodeURIComponent(performanceId)}`;

const PERFORMANCE_VERIFICATION_REQUEST_OPTIONS =
    Object.freeze({
        method: "GET",
        auth: "required",
    });

const getPerformanceVerificationPath = (nasheedId) =>
    `/performance/mine?nasheedId=${encodeURIComponent(nasheedId)}`;

const buildCueSavePayload = (durationMs, cues) => ({
    durationMs,
    cues: cues.map(({ startMs, lineIds, lineOverrides }) => ({
        startMs,
        lineIds: [...lineIds],
        ...(lineOverrides?.length
            ? {
                lineOverrides: lineOverrides.map((override) => ({
                    ...override,
                })),
            }
            : {}),
    })),
});

const PerformanceEditor = forwardRef(
    function PerformanceEditor(
        {
            nasheed,
            performance,
            editorSession,
            onSaved,
            onOperationStatusChange,
        },
        ref
    ) {
        const audioRef = useRef(null);
        const slideRefs = useRef({});
        const savingInFlightRef = useRef(false);
        const reconciliationRequiredRef = useRef(null);
        const acknowledgedSaveUncertaintyRef = useRef(null);
        const verificationInFlightRef = useRef(null);
        const lastConfirmedSnapshotRef = useRef(null);
        const latestPerformanceRef = useRef(performance);
        const lyricsDialogSessionRef = useRef(null);
        const lyricsDialogSequenceRef = useRef(0);
        const lifecycleRef = useRef(null);
        const operationGenerationRef = useRef(0);
        const interactionGenerationRef = useRef(0);
        const keyboardGesturesRef = useRef(new Map());
        const playbackRequestRef = useRef(null);

        const [operationGeneration, setOperationGeneration] =
            useState(0);

        const [interactionGeneration, setInteractionGeneration] =
            useState(0);

        const interruptPlayback = useCallback(() => {
            playbackRequestRef.current = null;

            const audio = audioRef.current;

            if (audio) {
                audio.pause();
            }
        }, []);

        const advanceOperationGeneration = useCallback(() => {
            const next = operationGenerationRef.current + 1;

            operationGenerationRef.current = next;

            setOperationGeneration(next);

            return next;
        }, []);

        const advanceInteractionGeneration = useCallback(() => {
            const next = interactionGenerationRef.current + 1;

            interactionGenerationRef.current = next;

            keyboardGesturesRef.current.clear();

            interruptPlayback();

            setInteractionGeneration(next);

            return next;
        }, [interruptPlayback]);

        const { loggedIn, user } = useAuth();

        const userId = user?.id;
        const performanceId = performance?._id;
        const nasheedId = nasheed?._id;

        const [renderedLifecycle, setRenderedLifecycle] =
            useState(null);

        const [authenticationMessage, setAuthenticationMessage] =
            useState(null);

        const slides = useMemo(
            () => getNasheedSlides(nasheed),
            [nasheed]
        );

        const lineMap = useMemo(
            () => getNasheedLineMap(nasheed),
            [nasheed]
        );

        const [draft, setDraft] = useState(() => ({
            revision: 0,
            cues: performance.cues || [],
            durationMs: 0,
        }));

        const draftRef = useRef(draft);

        const { cues, durationMs } = draft;
        const updateDraft = useCallback((update) => {
            const previous = draftRef.current;

            const next = update(previous);

            if (
                !next ||
                !Array.isArray(next.cues) ||
                !Number.isSafeInteger(next.durationMs) ||
                next.durationMs < 0
            ) {
                return false;
            }

            if (
                next.cues === previous.cues &&
                next.durationMs === previous.durationMs
            ) {
                return true;
            }

            const nextDraft = {
                revision: previous.revision + 1,
                cues: next.cues,
                durationMs: next.durationMs,
            };

            draftRef.current = nextDraft;

            setDraft(nextDraft);

            return true;
        }, []);

        const setCues = useCallback(
            (update) => {
                return updateDraft((previous) => ({
                    ...previous,
                    cues:
                        typeof update === "function"
                            ? update(previous.cues)
                            : update,
                }));
            },
            [updateDraft]
        );

        const setDurationMs = useCallback(
            (duration) => {
                return updateDraft((previous) => ({
                    ...previous,
                    durationMs: duration,
                }));
            },
            [updateDraft]
        );

        const [selection, setSelection] = useState(() => ({
            revision: 0,
            selectedSlide: 0,
            selectedLineIds:
                slides[0]?.lines.map((line) => String(line._id)) || [],
            editingCue: null,
        }));

        const selectionRef = useRef(selection);

        const {
            selectedSlide,
            selectedLineIds,
            editingCue,
        } = selection;

        const updateSelection = useCallback((update) => {
            const previous = selectionRef.current;

            const next = update(previous);

            if (
                !next ||
                !Number.isSafeInteger(next.selectedSlide) ||
                next.selectedSlide < 0 ||
                !Array.isArray(next.selectedLineIds) ||
                !next.selectedLineIds.every(
                    (id) => typeof id === "string"
                ) ||
                (
                    next.editingCue !== null &&
                    (
                        !Number.isSafeInteger(next.editingCue) ||
                        next.editingCue < 0
                    )
                )
            ) {
                return false;
            }

            if (
                next.selectedSlide === previous.selectedSlide &&
                next.editingCue === previous.editingCue &&
                next.selectedLineIds.length ===
                previous.selectedLineIds.length &&
                next.selectedLineIds.every(
                    (id, index) =>
                        id === previous.selectedLineIds[index]
                )
            ) {
                return true;
            }

            const nextSelection = {
                revision: previous.revision + 1,
                selectedSlide: next.selectedSlide,
                selectedLineIds: [...next.selectedLineIds],
                editingCue: next.editingCue,
            };

            selectionRef.current = nextSelection;

            setSelection(nextSelection);

            return true;
        }, []);

        const [currentMs, setCurrentMs] = useState(0);
        const [isPlaying, setIsPlaying] = useState(false);
        const [playbackRate, setPlaybackRate] = useState(1);

        const [lyricsDialogSession, setLyricsDialogSession] =
            useState(null);

        const lyricsCueStartMs =
            lyricsDialogSession?.startMs ?? null;
        const [saving, setSaving] = useState(false);
        const [message, setMessage] = useState(null);
        const [reconciliationRequired, setReconciliationRequired] = useState(null);
        const [acknowledgedSaveUncertainty, setAcknowledgedSaveUncertainty] = useState(null);

        const [saveMessage, setSaveMessage] = useState(null);

        const [verifying, setVerifying] = useState(false);

        const [verificationMessage, setVerificationMessage] =
            useState(null);

        const ownsLifecycle = useCallback((lifecycle) => {
            return Boolean(
                lifecycle &&
                lifecycleRef.current === lifecycle &&
                !lifecycle.controller.signal.aborted
            );
        }, []);

        const isCurrentLifecycle = useCallback((lifecycle) => {
            return Boolean(
                ownsLifecycle(lifecycle) &&
                lifecycle.authenticated &&
                !lifecycle.accessDenied &&
                lifecycle.token === localStorage.getItem("token")
            );
        }, [ownsLifecycle]);

        const getOperationStatus = useCallback(() => {
            return {
                saving:
                    savingInFlightRef.current === true,

                verifying:
                    verificationInFlightRef.current !== null,

                reconciliationRequired:
                    reconciliationRequiredRef.current !== null,

                lyricsDialogOpen:
                    lyricsDialogSessionRef.current !== null,

                acknowledgedSaveUncertainty:
                    acknowledgedSaveUncertaintyRef.current !== null,
            };
        }, []);

        useImperativeHandle(
            ref,
            () => ({
                editorSession,
                getOperationStatus,
            }),
            [
                editorSession,
                getOperationStatus,
            ]
        );

        const requireReconciliation = useCallback(
            (lifecycle, submittedSnapshot) => {
                if (!isCurrentLifecycle(lifecycle)) {
                    return false;
                }

                const snapshot =
                    normalizeCueSnapshot(submittedSnapshot);

                if (!snapshot) {
                    return false;
                }

                const recovery = {
                    lifecycle,
                    submittedSnapshot: snapshot,
                    retryAcknowledgementAllowed: false,
                    previousSnapshot:
                        normalizePersistedCueSnapshot(
                            lastConfirmedSnapshotRef.current
                        ),
                };

                reconciliationRequiredRef.current =
                    recovery;

                setReconciliationRequired(recovery);

                setSaveMessage(null);
                setVerificationMessage(null);

                return true;
            },
            [isCurrentLifecycle]
        );

        const clearReconciliation = useCallback(() => {
            setVerificationMessage(null);
            reconciliationRequiredRef.current = null;

            setReconciliationRequired(null);
        }, []);

        const retainAcknowledgedSaveUncertainty = useCallback(
            (lifecycle, recovery) => {
                if (
                    !isCurrentLifecycle(lifecycle) ||
                    !recovery ||
                    recovery !== reconciliationRequiredRef.current ||
                    recovery.lifecycle !== lifecycle ||
                    recovery.retryAcknowledgementAllowed !== true
                ) {
                    return false;
                }

                const existing =
                    acknowledgedSaveUncertaintyRef.current;

                if (existing !== null) {
                    return existing.lifecycle === lifecycle;
                }

                const uncertainty = Object.freeze({
                    lifecycle,
                });

                acknowledgedSaveUncertaintyRef.current =
                    uncertainty;

                setAcknowledgedSaveUncertainty(uncertainty);

                return true;
            },
            [isCurrentLifecycle]
        );

        const clearAcknowledgedSaveUncertainty = useCallback(() => {
            acknowledgedSaveUncertaintyRef.current = null;

            setAcknowledgedSaveUncertainty(null);
        }, []);

        const isCurrentOperationGeneration = useCallback(() => {
            return (
                operationGenerationRef.current ===
                operationGeneration
            );
        }, [operationGeneration]);

        const isCurrentInteractionGeneration = useCallback(() => {
            return (
                interactionGenerationRef.current ===
                interactionGeneration
            );
        }, [interactionGeneration]);

        const isInteractionGenerationCurrent = useCallback(
            (generation) => {
                return (
                    Number.isSafeInteger(generation) &&
                    generation >= 0 &&
                    interactionGenerationRef.current === generation
                );
            },
            []
        );

        const canInteractWithDraft = useCallback(() => {
            return Boolean(
                isCurrentLifecycle(renderedLifecycle) &&
                isCurrentInteractionGeneration() &&
                !savingInFlightRef.current &&
                lyricsDialogSessionRef.current === null &&
                lyricsDialogSession === null
            );
        }, [
            isCurrentLifecycle,
            renderedLifecycle,
            isCurrentInteractionGeneration,
            lyricsDialogSession,
        ]);

        const canInteractWithCurrentDraft = useCallback(
            () => {
                return (
                    canInteractWithDraft() &&
                    draftRef.current === draft
                );
            },
            [canInteractWithDraft, draft]
        );

        const canInteractWithCurrentSelection = useCallback(
            () => {
                return (
                    canInteractWithDraft() &&
                    selectionRef.current === selection
                );
            },
            [canInteractWithDraft, selection]
        );

        const canInteractWithCurrentDraftAndSelection = useCallback(
            () => {
                return (
                    canInteractWithDraft() &&
                    draftRef.current === draft &&
                    selectionRef.current === selection
                );
            },
            [canInteractWithDraft, draft, selection]
        );

        const canInteractWithLyricsDialog = useCallback(
            (session) => {
                return Boolean(
                    session &&
                    lyricsDialogSessionRef.current === session &&
                    isCurrentLifecycle(session.lifecycle) &&
                    !savingInFlightRef.current
                );
            },
            [isCurrentLifecycle]
        );

        const invalidateLifecycle = useCallback((lifecycle) => {
            if (lifecycleRef.current !== lifecycle) {
                return;
            }

            lifecycleRef.current = null;
            keyboardGesturesRef.current.clear();
            interruptPlayback();
            savingInFlightRef.current = false;
            reconciliationRequiredRef.current = null;
            acknowledgedSaveUncertaintyRef.current = null;
            verificationInFlightRef.current = null;
            lastConfirmedSnapshotRef.current = null;
            lyricsDialogSessionRef.current = null;

            lifecycle.controller.abort();
        }, [interruptPlayback]);

        const revokeLifecycleAccess = useCallback((
            lifecycle,
            message
        ) => {
            if (!ownsLifecycle(lifecycle)) {
                return;
            }

            lifecycle.accessDenied = true;
            keyboardGesturesRef.current.clear();
            interruptPlayback();
            lyricsDialogSessionRef.current = null;
            setLyricsDialogSession(null);

            setAuthenticationMessage(message);
        }, [ownsLifecycle, interruptPlayback]);

        useLayoutEffect(() => {
            latestPerformanceRef.current = performance;
        }, [performance]);

        useLayoutEffect(() => {
            const token = localStorage.getItem("token");

            const lifecycle = {
                controller: new AbortController(),
                token,
                userId,
                performanceId,
                nasheedId,
                accessDenied: false,

                authenticated: Boolean(
                    loggedIn &&
                    userId &&
                    token &&
                    performanceId &&
                    nasheedId &&
                    performance?.creatorId === userId &&
                    performance?.nasheedId === nasheedId
                ),
            };

            lifecycleRef.current = lifecycle;
            keyboardGesturesRef.current.clear();
            interruptPlayback();
            savingInFlightRef.current = false;
            verificationInFlightRef.current = null;
            lastConfirmedSnapshotRef.current =
                lifecycle.authenticated
                    ? normalizePersistedCueSnapshot(
                        latestPerformanceRef.current
                    )
                    : null;
            lyricsDialogSessionRef.current = null;
            setLyricsDialogSession(null);

            setRenderedLifecycle(lifecycle);
            setSaving(false);
            setVerifying(false);
            setMessage(null);
            clearReconciliation();
            clearAcknowledgedSaveUncertainty();
            setSaveMessage(null);

            setAuthenticationMessage(
                lifecycle.authenticated
                    ? null
                    : "Sign in with the owning account to save performance cues."
            );

            return () => {
                invalidateLifecycle(lifecycle);
            };
        }, [
            loggedIn,
            userId,
            performanceId,
            nasheedId,
            performance?.creatorId,
            performance?.nasheedId,
            invalidateLifecycle,
            clearReconciliation,
            clearAcknowledgedSaveUncertainty,
            interruptPlayback
        ]);

        const authenticatedLifecycle =
            isCurrentLifecycle(renderedLifecycle);

        useLayoutEffect(() => {
            onOperationStatusChange?.(
                getOperationStatus()
            );
        }, [
            renderedLifecycle,
            saving,
            verifying,
            reconciliationRequired,
            acknowledgedSaveUncertainty,
            lyricsDialogSession,
            authenticationMessage,
            getOperationStatus,
            onOperationStatusChange,
        ]);

        useLayoutEffect(() => {
            const shouldProtectUnload = Boolean(
                saving ||
                verifying ||
                reconciliationRequired !== null ||
                acknowledgedSaveUncertainty !== null
            );

            if (!shouldProtectUnload) {
                return;
            }

            const handleBeforeUnload = (event) => {
                const status = getOperationStatus();

                if (
                    !status.saving &&
                    !status.verifying &&
                    !status.reconciliationRequired &&
                    !status.acknowledgedSaveUncertainty
                ) {
                    return;
                }

                event.preventDefault();
                event.returnValue = "";
            };

            window.addEventListener(
                "beforeunload",
                handleBeforeUnload
            );

            return () => {
                window.removeEventListener(
                    "beforeunload",
                    handleBeforeUnload
                );
            };
        }, [
            saving,
            verifying,
            reconciliationRequired,
            acknowledgedSaveUncertainty,
            getOperationStatus,
        ]);

        const draftInteractionDisabled =
            saving ||
            !authenticatedLifecycle ||
            lyricsDialogSession !== null;

        const lyricsDialogInteractionDisabled =
            saving ||
            !authenticatedLifecycle ||
            !canInteractWithLyricsDialog(lyricsDialogSession);

        const saveCooldownEnabled = Boolean(
            authenticatedLifecycle &&
            typeof performanceId === "string" &&
            /^[a-f\d]{24}$/i.test(performanceId)
        );

        const saveRequestPath = saveCooldownEnabled
            ? getPerformanceWritePath(performanceId)
            : null;

        const saveCooldown = useApiCooldown(
            saveRequestPath,
            {
                ...PERFORMANCE_WRITE_REQUEST_OPTIONS,
                enabled: saveCooldownEnabled,
            }
        );

        const saveBlockedByCooldown =
            !saveCooldownEnabled ||
            saveCooldown.isCoolingDown;

        const verificationCooldownEnabled = Boolean(
            authenticatedLifecycle &&
            reconciliationRequired &&
            reconciliationRequired.lifecycle === renderedLifecycle &&
            typeof nasheedId === "string" &&
            /^[a-f\d]{24}$/i.test(nasheedId)
        );

        const verificationRequestPath =
            verificationCooldownEnabled
                ? getPerformanceVerificationPath(nasheedId)
                : null;

        const verificationCooldown = useApiCooldown(
            verificationRequestPath,
            {
                ...PERFORMANCE_VERIFICATION_REQUEST_OPTIONS,
                enabled: verificationCooldownEnabled,
            }
        );

        const verificationBlockedByCooldown =
            !verificationCooldownEnabled ||
            verificationCooldown.isCoolingDown;

        const lyricsCue = lyricsDialogSession?.cue ?? null;

        const audioUrl = getPerformanceAudioUrl(
            performance.source.key
        );

        const currentAudioUrlRef = useRef(audioUrl);

        useLayoutEffect(() => {
            if (currentAudioUrlRef.current === audioUrl) {
                return;
            }

            currentAudioUrlRef.current = audioUrl;

            advanceInteractionGeneration();
        }, [
            audioUrl,
            advanceInteractionGeneration,
        ]);

        const ownsAudioElement = useCallback((audio) => {
            return Boolean(
                audio &&
                audioRef.current === audio &&
                currentAudioUrlRef.current === audioUrl &&
                audio.getAttribute("src") === audioUrl
            );
        }, [audioUrl]);

        const isAuthorizedPlayback = useCallback((audio) => {
            const request = playbackRequestRef.current;

            return Boolean(
                request &&
                ownsAudioElement(audio) &&
                request.audio === audio &&
                request.audioUrl === audioUrl &&
                request.lifecycle === renderedLifecycle &&
                isCurrentLifecycle(request.lifecycle) &&
                request.generation === interactionGeneration &&
                isInteractionGenerationCurrent(
                    request.generation
                ) &&
                canInteractWithDraft()
            );
        }, [
            ownsAudioElement,
            audioUrl,
            renderedLifecycle,
            interactionGeneration,
            isCurrentLifecycle,
            isInteractionGenerationCurrent,
            canInteractWithDraft,
        ]);

        useLayoutEffect(() => {
            const audio = audioRef.current;

            if (!audio) return;

            playbackRequestRef.current = null;

            audio.pause();

            setIsPlaying(false);
            setCurrentMs(0);
            setDurationMs(0);

            return () => {
                if (
                    playbackRequestRef.current?.audio === audio
                ) {
                    playbackRequestRef.current = null;
                }

                audio.pause();
            };
        }, [audioUrl, setDurationMs]);

        useLayoutEffect(() => {
            const audio = audioRef.current;

            if (!ownsAudioElement(audio)) return;

            audio.playbackRate = playbackRate;
        }, [
            ownsAudioElement,
            playbackRate,
        ]);

        useLayoutEffect(() => {
            if (!canInteractWithDraft()) {
                return;
            }

            const audio = audioRef.current;

            if (!ownsAudioElement(audio)) {
                return;
            }

            const nextDurationMs = Math.round(
                audio.duration * 1000
            );

            const nextCurrentMs = Math.round(
                audio.currentTime * 1000
            );

            if (
                Number.isSafeInteger(nextDurationMs) &&
                nextDurationMs > 0
            ) {
                setDurationMs(nextDurationMs);
            }

            if (
                Number.isSafeInteger(nextCurrentMs) &&
                nextCurrentMs >= 0
            ) {
                setCurrentMs(nextCurrentMs);
            }

            if (audio.paused || audio.ended) {
                playbackRequestRef.current = null;
                setIsPlaying(false);
                return;
            }

            if (!isAuthorizedPlayback(audio)) {
                interruptPlayback();
                setIsPlaying(false);
                return;
            }

            setIsPlaying(true);
        }, [
            canInteractWithDraft,
            ownsAudioElement,
            isAuthorizedPlayback,
            interruptPlayback,
            setDurationMs,
        ]);

        const selectSlide = useCallback(
            (index) => {
                if (!canInteractWithCurrentSelection()) {
                    return false;
                }

                if (
                    !Number.isSafeInteger(index) ||
                    index < 0 ||
                    index >= slides.length
                ) {
                    return false;
                }

                return updateSelection((previous) => ({
                    ...previous,
                    selectedSlide: index,
                    selectedLineIds: slides[index].lines.map(
                        (line) => String(line._id)
                    ),
                }));
            },
            [
                slides,
                canInteractWithCurrentSelection,
                updateSelection,
            ]
        );

        useEffect(() => {
            slideRefs.current[selectedSlide]?.scrollIntoView({
                behavior: "smooth",
                block: "nearest",
            });
        }, [selectedSlide]);

        const toggleLine = (lineId) => {
            if (!canInteractWithCurrentSelection()) {
                return false;
            }

            const id = String(lineId);

            const selectedSourceSlide =
                slides[selection.selectedSlide];

            if (
                !selectedSourceSlide?.lines.some(
                    (line) => String(line._id) === id
                )
            ) {
                return false;
            }

            return updateSelection((previous) => ({
                ...previous,
                selectedLineIds:
                    previous.selectedLineIds.includes(id)
                        ? previous.selectedLineIds.filter(
                            (value) => value !== id
                        )
                        : [...previous.selectedLineIds, id],
            }));
        };

        const handleAudioMetadata = (event) => {
            const audio = event.currentTarget;

            if (
                !ownsAudioElement(audio) ||
                !canInteractWithDraft()
            ) {
                return;
            }

            const nextDurationMs = Math.round(
                audio.duration * 1000
            );

            if (
                !Number.isSafeInteger(nextDurationMs) ||
                nextDurationMs <= 0
            ) {
                return;
            }

            setDurationMs(nextDurationMs);
        };

        const handleAudioTimeUpdate = (event) => {
            const audio = event.currentTarget;

            if (
                !ownsAudioElement(audio) ||
                !canInteractWithDraft()
            ) {
                return;
            }

            const nextCurrentMs = Math.round(
                audio.currentTime * 1000
            );

            if (
                !Number.isSafeInteger(nextCurrentMs) ||
                nextCurrentMs < 0
            ) {
                return;
            }

            setCurrentMs(nextCurrentMs);
        };

        const handleAudioPlaybackState = (event) => {
            const audio = event.currentTarget;

            if (!ownsAudioElement(audio)) {
                return;
            }

            if (audio.paused || audio.ended) {
                if (
                    playbackRequestRef.current?.audio === audio
                ) {
                    playbackRequestRef.current = null;
                }

                setIsPlaying(false);

                return;
            }

            if (!isAuthorizedPlayback(audio)) {
                interruptPlayback();

                setIsPlaying(false);

                return;
            }

            setIsPlaying(true);
        };

        const handleAudioError = (event) => {
            const audio = event.currentTarget;

            if (
                !ownsAudioElement(audio) ||
                !audio.error
            ) {
                return;
            }

            interruptPlayback();

            setIsPlaying(false);

            if (!canInteractWithDraft()) {
                return;
            }

            setMessage({
                type: "error",
                text: "Unable to load the recording.",
            });
        };

        const togglePlayback = useCallback(async () => {
            if (!canInteractWithDraft()) return;

            const audio = audioRef.current;

            if (!ownsAudioElement(audio)) return;

            if (!audio.paused) {
                interruptPlayback();
                setIsPlaying(false);
                return;
            }

            const request = Object.freeze({
                audio,
                audioUrl,
                lifecycle: renderedLifecycle,
                generation: interactionGeneration,
            });

            playbackRequestRef.current = request;

            const ownsPlaybackRequest = () => {
                return (
                    playbackRequestRef.current === request &&
                    isAuthorizedPlayback(audio)
                );
            };

            try {
                if (!ownsPlaybackRequest()) return;

                await audio.play();

                if (!ownsPlaybackRequest()) return;

                setIsPlaying(
                    !audio.paused && !audio.ended
                );
            } catch {
                if (!ownsPlaybackRequest()) return;

                interruptPlayback();

                setIsPlaying(false);

                setMessage({
                    type: "error",
                    text:
                        "Unable to play the performance audio. " +
                        "Please try again.",
                });
            }
        }, [
            canInteractWithDraft,
            ownsAudioElement,
            audioUrl,
            renderedLifecycle,
            interactionGeneration,
            isAuthorizedPlayback,
            interruptPlayback,
        ]);

        const seekTo = useCallback((ms) => {
            if (
                !canInteractWithDraft() ||
                !Number.isFinite(ms)
            ) {
                return;
            }

            const audio = audioRef.current;

            if (
                !ownsAudioElement(audio) ||
                !Number.isFinite(audio.duration) ||
                audio.duration <= 0
            ) {
                return;
            }

            const nextTime = Math.max(
                0,
                Math.min(ms / 1000, audio.duration)
            );

            const nextCurrentMs = Math.round(
                nextTime * 1000
            );

            if (
                !Number.isSafeInteger(nextCurrentMs) ||
                nextCurrentMs < 0
            ) {
                return;
            }

            audio.currentTime = nextTime;

            setCurrentMs(nextCurrentMs);
        }, [
            canInteractWithDraft,
            ownsAudioElement,
        ]);

        const seekFromSlider = useCallback(
            (_, value) => {
                if (
                    !isInteractionGenerationCurrent(
                        interactionGeneration
                    ) ||
                    !canInteractWithDraft() ||
                    !Number.isSafeInteger(value) ||
                    value < 0
                ) {
                    return;
                }

                seekTo(value);
            },
            [
                interactionGeneration,
                isInteractionGenerationCurrent,
                canInteractWithDraft,
                seekTo,
            ]
        );

        const seekBy = useCallback(
            (ms) => {
                if (!canInteractWithDraft()) return;

                if (!audioRef.current) return;

                seekTo(audioRef.current.currentTime * 1000 + ms);
            },
            [seekTo, canInteractWithDraft]
        );

        const changePlaybackRate = (rate) => {
            if (!canInteractWithDraft()) return;

            setPlaybackRate(rate);

            if (audioRef.current) {
                audioRef.current.playbackRate = rate;
            }
        };

        const captureCue = useCallback(
            (blank = false, advanceBy = 1) => {
                if (!canInteractWithCurrentDraftAndSelection()) {
                    return;
                }

                const audio = audioRef.current;

                if (!audio || !Number.isFinite(audio.duration)) return;

                // Read the actual audio clock, not the React state.
                const startMs = Math.round(audio.currentTime * 1000);

                const audioDurationMs = Math.round(
                    audio.duration * 1000
                );

                if (
                    !Number.isSafeInteger(startMs) ||
                    startMs < 0 ||
                    !Number.isSafeInteger(audioDurationMs) ||
                    audioDurationMs <= 0 ||
                    startMs >= audioDurationMs ||
                    startMs >= durationMs
                ) {
                    return;
                }

                const lineIds = blank ? [] : [...selectedLineIds];

                if (!blank && !lineIds.length) {
                    setMessage({
                        type: "error",
                        text: "Select at least one lyric line.",
                    });

                    return;
                }


                if (
                    editingCue !== null &&
                    !cues.some((cue) => cue.startMs === editingCue)
                ) {
                    setMessage({
                        type: "warning",
                        text:
                            "The cue being edited is no longer " +
                            "available. Cancel editing and select " +
                            "an existing cue.",
                    });

                    return;
                }

                const duplicate = cues.some(
                    (cue) =>
                        cue.startMs === startMs &&
                        cue.startMs !== editingCue
                );

                if (duplicate) {
                    setMessage({
                        type: "error",
                        text: "A cue already exists at this timestamp.",
                    });

                    return;
                }

                const captured = setCues((previous) => {
                    const existingCue = previous.find(
                        (cue) => cue.startMs === editingCue
                    );

                    const selectedIds = new Set(lineIds.map(String));

                    const retainedOverrides = (
                        existingCue?.lineOverrides || []
                    ).filter((override) =>
                        selectedIds.has(String(override.lineId))
                    );

                    const updatedCue = {
                        ...existingCue,
                        startMs,
                        lineIds,
                        ...(retainedOverrides.length
                            ? { lineOverrides: retainedOverrides }
                            : { lineOverrides: undefined }),
                    };

                    return [
                        ...previous.filter(
                            (cue) => cue.startMs !== editingCue
                        ),
                        updatedCue,
                    ].sort((a, b) => a.startMs - b.startMs);
                });

                if (!captured) {
                    return;
                }

                updateSelection((previous) => {
                    if (
                        !blank &&
                        editingCue === null &&
                        slides.length > 0
                    ) {
                        const nextSlide = Math.max(
                            0,
                            Math.min(
                                selectedSlide + advanceBy,
                                slides.length - 1
                            )
                        );

                        return {
                            ...previous,
                            editingCue: null,
                            selectedSlide: nextSlide,
                            selectedLineIds: slides[nextSlide].lines.map(
                                (line) => String(line._id)
                            ),
                        };
                    }

                    return {
                        ...previous,
                        editingCue: null,
                    };
                });

                setMessage(null);
            },
            [
                cues,
                durationMs,
                editingCue,
                selectedLineIds,
                selectedSlide,
                slides,
                updateSelection,
                setCues,
                canInteractWithCurrentDraftAndSelection,
            ]
        );

        const openLyricsEditor = (cue) => {
            if (!canInteractWithCurrentDraft()) {
                return;
            }

            const currentCue = cues.find(
                (item) => item === cue
            );

            if (
                !currentCue ||
                !Array.isArray(currentCue.lineIds) ||
                !currentCue.lineIds.length
            ) {
                return;
            }

            interruptPlayback();
            keyboardGesturesRef.current.clear();

            if (!canInteractWithCurrentDraft()) {
                return;
            }

            const session = Object.freeze({
                id: ++lyricsDialogSequenceRef.current,
                lifecycle: renderedLifecycle,
                startMs: currentCue.startMs,
                cue: currentCue,
            });

            lyricsDialogSessionRef.current = session;
            advanceInteractionGeneration();

            setLyricsDialogSession(session);
        };

        const closeLyricsEditor = (session) => {
            if (!canInteractWithLyricsDialog(session)) {
                return false;
            }

            advanceInteractionGeneration();

            lyricsDialogSessionRef.current = null;

            setLyricsDialogSession(null);

            return true;
        };

        const applyLyricsOverrides = (
            session,
            startMs,
            lineOverrides
        ) => {
            if (
                !canInteractWithLyricsDialog(session) ||
                session.startMs !== startMs ||
                !Array.isArray(lineOverrides)
            ) {
                return false;
            }

            const currentCue = draftRef.current.cues.find(
                (cue) =>
                    cue === session.cue &&
                    cue.startMs === startMs
            );

            if (!currentCue) {
                return false;
            }

            const detachedOverrides = lineOverrides.map(
                (override) => ({ ...override })
            );

            const updated = setCues((previous) =>
                previous.map((cue) =>
                    cue === currentCue
                        ? {
                            ...cue,
                            lineOverrides: detachedOverrides,
                        }
                        : cue
                )
            );

            if (!updated) {
                return false;
            }

            advanceInteractionGeneration();

            lyricsDialogSessionRef.current = null;

            setLyricsDialogSession(null);
            setMessage(null);

            return true;
        };

        const editCue = (cue) => {
            if (!canInteractWithCurrentDraftAndSelection()) {
                return;
            }

            const currentCue = cues.find(
                (item) => item === cue
            );

            if (
                !currentCue ||
                !Array.isArray(currentCue.lineIds)
            ) {
                return;
            }

            interruptPlayback();

            if (!canInteractWithCurrentDraftAndSelection()) {
                return;
            }

            seekTo(currentCue.startMs);

            if (!canInteractWithCurrentDraftAndSelection()) {
                return;
            }

            const matchingSlide = slides.findIndex(
                (slide) =>
                    currentCue.lineIds.every((id) =>
                        slide.lines.some(
                            (line) =>
                                String(line._id) === String(id)
                        )
                    )
            );

            updateSelection((previous) => ({
                ...previous,
                editingCue: currentCue.startMs,
                selectedSlide:
                    matchingSlide >= 0
                        ? matchingSlide
                        : previous.selectedSlide,
                selectedLineIds: currentCue.lineIds.map(String),
            }));
        };

        const cancelCueEdit = () => {
            if (!canInteractWithCurrentSelection()) {
                return;
            }

            updateSelection((previous) => ({
                ...previous,
                editingCue: null,
            }));
        };

        const removeCue = (startMs) => {
            if (!canInteractWithCurrentDraftAndSelection()) {
                return false;
            }

            if (
                !Number.isSafeInteger(startMs) ||
                startMs < 0 ||
                !cues.some((cue) => cue.startMs === startMs)
            ) {
                return false;
            }

            const removed = setCues((previous) =>
                previous.filter(
                    (cue) => cue.startMs !== startMs
                )
            );

            if (!removed) {
                return false;
            }

            updateSelection((previous) => ({
                ...previous,
                editingCue:
                    previous.editingCue === startMs
                        ? null
                        : previous.editingCue,
            }));

            return true;
        };

        const moveCue = (
            oldStartMs,
            newStartMs,
            originatingCue,
            originatingCueCollection
        ) => {
            if (!canInteractWithCurrentDraft()) {
                return false;
            }

            if (
                originatingCueCollection !== cues ||
                originatingCueCollection !== draftRef.current.cues
            ) {
                return false;
            }

            if (
                !Number.isSafeInteger(oldStartMs) ||
                oldStartMs < 0 ||
                !Number.isSafeInteger(newStartMs) ||
                newStartMs < 0 ||
                newStartMs >= durationMs
            ) {
                return false;
            }

            const sourceCue = cues.find(
                (cue) =>
                    cue === originatingCue &&
                    cue.startMs === oldStartMs
            );

            if (!sourceCue) {
                return false;
            }

            if (oldStartMs === newStartMs) {
                return true;
            }

            const duplicate = cues.some(
                (cue) =>
                    cue.startMs === newStartMs &&
                    cue !== sourceCue
            );

            if (duplicate) {
                setMessage({
                    type: "error",
                    text: "A cue already exists at this timestamp.",
                });

                return false;
            }

            const moved = setCues((previous) =>
                previous
                    .map((cue) =>
                        cue === sourceCue
                            ? {
                                ...cue,
                                startMs: newStartMs,
                            }
                            : cue
                    )
                    .sort((a, b) => a.startMs - b.startMs)
            );

            if (!moved) {
                return false;
            }

            updateSelection((previous) => ({
                ...previous,
                editingCue:
                    previous.editingCue === oldStartMs
                        ? newStartMs
                        : previous.editingCue,
            }));

            setMessage(null);

            return true;
        };

        const canAcknowledgeRetryRisk = () => {
            const lifecycle = renderedLifecycle;

            const recovery =
                reconciliationRequiredRef.current;

            return Boolean(
                isCurrentLifecycle(lifecycle) &&
                isCurrentOperationGeneration() &&
                recovery &&
                recovery === reconciliationRequired &&
                recovery.lifecycle === lifecycle &&
                recovery.retryAcknowledgementAllowed === true &&
                !savingInFlightRef.current &&
                verificationInFlightRef.current === null &&
                !saving &&
                !verifying &&
                lyricsDialogSessionRef.current === null &&
                lyricsDialogSession === null
            );
        };

        const acknowledgeRetryRisk = () => {
            if (!canAcknowledgeRetryRisk()) {
                return;
            }

            const recovery =
                reconciliationRequiredRef.current;

            const confirmed = window.confirm(
                "The previous timestamp save may still " +
                "complete on the server.\n\n" +
                "Another save could overlap with that " +
                "earlier request and produce unexpected " +
                "saved timestamps.\n\n" +
                "Do you acknowledge this risk and want " +
                "to allow another manual save?"
            );

            if (
                !confirmed ||
                !canAcknowledgeRetryRisk() ||
                reconciliationRequiredRef.current !== recovery
            ) {
                return;
            }

            if (
                !retainAcknowledgedSaveUncertainty(
                    renderedLifecycle,
                    recovery
                )
            ) {
                return;
            }

            advanceOperationGeneration();

            clearReconciliation();

            setSaveMessage({
                type: "warning",
                text:
                    "You have acknowledged the uncertainty " +
                    "of the previous save. Your local draft " +
                    "has been preserved. No new save has " +
                    "been submitted.",
            });
        };

        const canStartVerification = () => {
            const lifecycle = renderedLifecycle;

            const recovery =
                reconciliationRequiredRef.current;

            if (
                !isCurrentLifecycle(lifecycle) ||
                !isCurrentOperationGeneration() ||
                !recovery ||
                recovery !== reconciliationRequired ||
                recovery.lifecycle !== lifecycle ||
                savingInFlightRef.current ||
                verificationInFlightRef.current !== null ||
                saving ||
                verifying ||
                lyricsDialogSessionRef.current !== null ||
                lyricsDialogSession !== null ||
                typeof lifecycle.nasheedId !== "string" ||
                !/^[a-f\d]{24}$/i.test(lifecycle.nasheedId)
            ) {
                return false;
            }

            return !getApiCooldown(
                getPerformanceVerificationPath(
                    lifecycle.nasheedId
                ),
                PERFORMANCE_VERIFICATION_REQUEST_OPTIONS
            );
        };

        const canStartSave = () => {
            if (
                !isCurrentLifecycle(renderedLifecycle) ||
                !isCurrentOperationGeneration() ||
                draftRef.current !== draft ||
                renderedLifecycle.userId !== userId ||
                renderedLifecycle.performanceId !== performanceId ||
                renderedLifecycle.nasheedId !== nasheedId ||
                savingInFlightRef.current ||
                verificationInFlightRef.current !== null ||
                verifying ||
                reconciliationRequiredRef.current !== null ||
                reconciliationRequired !== null ||
                lyricsDialogSessionRef.current !== null ||
                !Number.isInteger(durationMs) ||
                durationMs <= 0 ||
                !Array.isArray(cues) ||
                lyricsCueStartMs !== null ||
                typeof performanceId !== "string" ||
                !/^[a-f\d]{24}$/i.test(performanceId)
            ) {
                return false;
            }

            return !getApiCooldown(
                getPerformanceWritePath(performanceId),
                PERFORMANCE_WRITE_REQUEST_OPTIONS
            );
        };

        const verifySavedCues = async () => {
            const lifecycle = renderedLifecycle;

            if (!canStartVerification()) {
                return;
            }

            const recovery = {
                ...reconciliationRequiredRef.current,
                retryAcknowledgementAllowed: false,
            };

            reconciliationRequiredRef.current = recovery;

            setReconciliationRequired(recovery);

            const request = {
                lifecycle,
                recovery,
            };

            verificationInFlightRef.current = request;
            advanceOperationGeneration();

            setVerifying(true);
            setVerificationMessage(null);

            const ownsVerification = () =>
                ownsLifecycle(lifecycle) &&
                verificationInFlightRef.current === request;

            const isCurrentVerification = () =>
                ownsVerification() &&
                isCurrentLifecycle(lifecycle) &&
                reconciliationRequiredRef.current === recovery;

            try {
                if (!isCurrentVerification()) {
                    return;
                }

                if (
                    getApiCooldown(
                        getPerformanceVerificationPath(
                            lifecycle.nasheedId
                        ),
                        PERFORMANCE_VERIFICATION_REQUEST_OPTIONS
                    )
                ) {
                    return;
                }

                const records = await getMyPerformances(
                    lifecycle.nasheedId,
                    {
                        signal: lifecycle.controller.signal,
                    }
                );

                if (!isCurrentVerification()) {
                    return;
                }

                if (
                    !Array.isArray(records) ||
                    records.some(
                        (record) =>
                            !record ||
                            typeof record !== "object" ||
                            Array.isArray(record) ||
                            typeof record._id !== "string" ||
                            !/^[a-f\d]{24}$/i.test(record._id) ||
                            record.creatorId !== lifecycle.userId ||
                            record.nasheedId !== lifecycle.nasheedId
                    ) ||
                    new Set(
                        records.map(
                            (record) => record._id.toLowerCase()
                        )
                    ).size !== records.length
                ) {
                    setVerificationMessage({
                        type: "error",
                        text:
                            "The retrieved performances could " +
                            "not be validated. Verification " +
                            "is still required.",
                    });

                    return;
                }

                const record = records.find(
                    (item) =>
                        item._id === lifecycle.performanceId
                );

                if (!record) {
                    revokeLifecycleAccess(
                        lifecycle,
                        "This performance is no longer " +
                        "available to your account."
                    );

                    return;
                }

                const result = classifyCueVerification(
                    record,
                    lifecycle,
                    recovery.submittedSnapshot,
                    recovery.previousSnapshot
                );

                const results = CUE_VERIFICATION_RESULTS;

                if (result === results.INVALID) {
                    setVerificationMessage({
                        type: "error",
                        text:
                            "The retrieved timestamp data " +
                            "could not be validated. " +
                            "Verification is still required.",
                    });

                    return;
                }

                if (result === results.DIFFERENT) {
                    setVerificationMessage({
                        type: "warning",
                        text:
                            "The server contains timestamps " +
                            "that differ from both your " +
                            "previously saved timestamps and " +
                            "your submitted changes. Your " +
                            "local draft has been preserved. " +
                            "Further saves remain blocked.",
                    });

                    return;
                }

                if (result === results.UNCHANGED) {
                    const acknowledgedRecovery = {
                        ...recovery,
                        retryAcknowledgementAllowed: true,
                    };

                    reconciliationRequiredRef.current =
                        acknowledgedRecovery;

                    setReconciliationRequired(
                        acknowledgedRecovery
                    );

                    setVerificationMessage({
                        type: "warning",
                        text:
                            "The server still contains your previously " +
                            "saved timestamps. Your submitted changes " +
                            "were not reflected when verification ran. " +
                            "However, the earlier request may still " +
                            "complete. Your local draft has been preserved. " +
                            "You must acknowledge this uncertainty before " +
                            "another save can be attempted.",
                    });

                    return;
                }

                if (result !== results.CONFIRMED) {
                    setVerificationMessage({
                        type: "error",
                        text:
                            "The verification result could not be " +
                            "recognized. Verification is still required.",
                    });

                    return;
                }

                lastConfirmedSnapshotRef.current =
                    normalizePersistedCueSnapshot(record);

                clearReconciliation();

                const hasAcknowledgedUncertainty =
                    acknowledgedSaveUncertaintyRef.current?.lifecycle ===
                    lifecycle;

                setSaveMessage({
                    type: hasAcknowledgedUncertainty
                        ? "warning"
                        : "success",

                    text: hasAcknowledgedUncertainty
                        ? "Your submitted timestamps were confirmed " +
                        "on the server. Any subsequent local edits " +
                        "have been preserved. Uncertainty from an " +
                        "earlier acknowledged save remains."
                        : "Your submitted timestamps were " +
                        "confirmed on the server. Any " +
                        "subsequent local edits have " +
                        "been preserved.",
                });
                try {
                    onSaved?.(record);
                } catch {
                    if (isCurrentLifecycle(lifecycle)) {
                        setSaveMessage({
                            type: "warning",
                            text:
                                "The server timestamps were " +
                                "verified, but the performance " +
                                "manager could not be updated. " +
                                "Your local draft has been preserved.",
                        });
                    }
                }
            } catch (error) {
                if (!isCurrentVerification()) {
                    return;
                }

                const outcome =
                    classifyPerformanceSaveFailure(error);

                const outcomes =
                    PERFORMANCE_SAVE_OUTCOMES;

                if (outcome === outcomes.AUTHENTICATION) {
                    revokeLifecycleAccess(
                        lifecycle,
                        "Your authentication could not be " +
                        "confirmed. Sign in again to continue."
                    );

                    return;
                }

                if (outcome === outcomes.PERMISSION) {
                    revokeLifecycleAccess(
                        lifecycle,
                        "You do not have permission to " +
                        "retrieve this performance."
                    );

                    return;
                }

                if (outcome === outcomes.RATE_LIMIT) {
                    setVerificationMessage({
                        type: "warning",
                        text:
                            "Verification was limited. " +
                            "Try again when the cooldown ends.",
                    });

                    return;
                }

                setVerificationMessage({
                    type: "error",
                    text:
                        "The saved timestamps could not " +
                        "be verified. Your local draft " +
                        "has been preserved. Verification " +
                        "is still required.",
                });
            } finally {
                if (ownsVerification()) {
                    advanceOperationGeneration();
                    verificationInFlightRef.current = null;

                    setVerifying(false);

                    if (
                        lifecycle.token !==
                        localStorage.getItem("token")
                    ) {
                        revokeLifecycleAccess(
                            lifecycle,
                            "Your authentication changed. " +
                            "Sign in again to continue."
                        );
                    }
                }
            }
        };

        const saveCues = async () => {
            const lifecycle = renderedLifecycle;

            if (!canStartSave()) {
                return;
            }

            const submittedDraft = draft;

            savingInFlightRef.current = true;

            advanceOperationGeneration();
            advanceInteractionGeneration();

            setSaving(true);
            setMessage(null);
            setSaveMessage(null);

            let submittedSnapshot = null;
            let requestStarted = false;

            try {
                const payload = buildCueSavePayload(
                    submittedDraft.durationMs,
                    submittedDraft.cues
                );

                submittedSnapshot =
                    normalizeCueSnapshot(payload);

                if (!submittedSnapshot) {
                    setSaveMessage({
                        type: "error",
                        text:
                            "The current timestamps or lyric " +
                            "overrides are invalid. Review your " +
                            "changes before saving.",
                    });

                    return;
                }

                interruptPlayback();

                if (!isCurrentLifecycle(lifecycle)) {
                    return;
                }

                if (draftRef.current !== submittedDraft) {
                    setSaveMessage({
                        type: "warning",
                        text:
                            "Your timestamp draft changed before " +
                            "the save could begin. Your local " +
                            "changes have been preserved. " +
                            "Please save again.",
                    });

                    return;
                }

                if (
                    getApiCooldown(
                        getPerformanceWritePath(
                            lifecycle.performanceId
                        ),
                        PERFORMANCE_WRITE_REQUEST_OPTIONS
                    )
                ) {
                    return;
                }

                requestStarted = true;

                const saved = await updatePerformance(
                    lifecycle.performanceId,
                    payload,
                    {
                        signal: lifecycle.controller.signal,
                    }
                );

                if (!isCurrentLifecycle(lifecycle)) {
                    return;
                }

                if (
                    !isValidCueSaveResponse(
                        saved,
                        lifecycle,
                        submittedSnapshot
                    )
                ) {
                    requireReconciliation(
                        lifecycle,
                        submittedSnapshot
                    );

                    return;
                }

                lastConfirmedSnapshotRef.current = normalizePersistedCueSnapshot(saved);

                const hasAcknowledgedUncertainty =
                    acknowledgedSaveUncertaintyRef.current?.lifecycle ===
                    lifecycle;

                setSaveMessage({
                    type: hasAcknowledgedUncertainty
                        ? "warning"
                        : "success",

                    text: hasAcknowledgedUncertainty
                        ? "Your latest timestamp save was confirmed. " +
                        "However, uncertainty from an earlier save " +
                        "remains."
                        : "Performance cues saved successfully.",
                });

                try {
                    onSaved?.(saved);
                } catch {
                    if (isCurrentLifecycle(lifecycle)) {
                        setSaveMessage({
                            type: "warning",
                            text:
                                "Your cues were saved, but the " +
                                "performance manager could not " +
                                "be updated.",
                        });
                    }
                }
            } catch (error) {
                if (!isCurrentLifecycle(lifecycle)) {
                    return;
                }

                if (!requestStarted) {
                    setSaveMessage({
                        type: "error",
                        text:
                            "The save could not be started. " +
                            "Your local changes have been preserved.",
                    });

                    return;
                }

                const outcome =
                    classifyPerformanceSaveFailure(error);

                const outcomes =
                    PERFORMANCE_SAVE_OUTCOMES;

                switch (outcome) {
                    case outcomes.AUTHENTICATION:
                        revokeLifecycleAccess(
                            lifecycle,
                            "Your authentication could not be " +
                            "confirmed. Sign in again to save " +
                            "performance cues."
                        );

                        return;

                    case outcomes.PERMISSION:
                        revokeLifecycleAccess(
                            lifecycle,
                            "You do not have permission to " +
                            "save changes to this performance."
                        );

                        return;

                    case outcomes.UNAVAILABLE:
                        revokeLifecycleAccess(
                            lifecycle,
                            "This performance is no longer " +
                            "available for editing."
                        );

                        return;

                    case outcomes.RATE_LIMIT:
                        setSaveMessage({
                            type: "warning",
                            text:
                                "The save could not be completed " +
                                "because of a request limit. " +
                                "Your local changes have been " +
                                "preserved. Try saving again " +
                                "when the cooldown ends.",
                        });

                        return;

                    case outcomes.REJECTED: {
                        const feedback = getErrorFeedback(
                            error,
                            {
                                fallbackMessage:
                                    "The save was rejected. " +
                                    "Your local changes have " +
                                    "been preserved.",
                            }
                        );

                        setSaveMessage({
                            type: feedback?.type || "error",
                            text:
                                feedback?.message ||
                                "The save was rejected. " +
                                "Your local changes have " +
                                "been preserved.",
                        });

                        return;
                    }

                    default:
                        requireReconciliation(
                            lifecycle,
                            submittedSnapshot
                        );

                        return;
                }
            } finally {
                if (ownsLifecycle(lifecycle)) {
                    advanceOperationGeneration();
                    advanceInteractionGeneration();

                    savingInFlightRef.current = false;

                    setSaving(false);

                    if (
                        lifecycle.token !==
                        localStorage.getItem("token")
                    ) {
                        revokeLifecycleAccess(
                            lifecycle,
                            "Your authentication changed. " +
                            "Sign in again before saving " +
                            "performance cues."
                        );
                    }
                }
            }
        };

        useLayoutEffect(() => {
            const handleKeyDown = (event) => {
                if (
                    !canInteractWithDraft() ||
                    lyricsDialogSessionRef.current !== null ||
                    lyricsCueStartMs !== null
                ) {
                    return;
                }

                const target = event.target;

                // Do not interfere with form inputs or focused controls.
                if (
                    target?.closest?.(
                        "input, textarea, select, button, audio, " +
                        "[contenteditable='true'], [role='slider'], " +
                        "[role='combobox'], [role='listbox'], [role='option']"
                    )
                ) {
                    return;
                }

                if (
                    event.ctrlKey ||
                    event.metaKey ||
                    (
                        event.altKey &&
                        !["Enter", "ArrowLeft", "ArrowRight"].includes(event.code)
                    )
                ) {
                    return;
                }
                const isRepeatableShortcut =
                    event.code === "ArrowLeft" ||
                    event.code === "ArrowRight" ||
                    event.code === "ArrowUp" ||
                    event.code === "ArrowDown";

                if (isRepeatableShortcut) {
                    const gestures = keyboardGesturesRef.current;

                    if (event.repeat) {
                        const gesture = gestures.get(event.code);

                        if (
                            !gesture ||
                            gesture.lifecycle !== renderedLifecycle ||
                            gesture.generation !== interactionGeneration ||
                            !isInteractionGenerationCurrent(
                                gesture.generation
                            )
                        ) {
                            event.preventDefault();
                            return;
                        }
                    } else {
                        gestures.set(
                            event.code,
                            Object.freeze({
                                lifecycle: renderedLifecycle,
                                generation: interactionGeneration,
                            })
                        );
                    }
                }

                switch (event.code) {
                    case "Space":
                        event.preventDefault();
                        if (!event.repeat) togglePlayback();
                        break;

                    case "Enter":
                        event.preventDefault();

                        if (!event.repeat) {
                            const advanceBy = event.altKey
                                ? -1
                                : event.shiftKey
                                    ? 0
                                    : 1;

                            captureCue(false, advanceBy);
                        }

                        break;

                    case "ArrowLeft":
                        event.preventDefault();

                        seekBy(
                            event.altKey
                                ? -10
                                : event.shiftKey
                                    ? -100
                                    : -5000
                        );

                        break;

                    case "ArrowRight":
                        event.preventDefault();

                        seekBy(
                            event.altKey
                                ? 10
                                : event.shiftKey
                                    ? 100
                                    : 5000
                        );

                        break;

                    case "ArrowUp":
                        event.preventDefault();
                        selectSlide(selectedSlide - 1);
                        break;

                    case "ArrowDown":
                        event.preventDefault();
                        selectSlide(selectedSlide + 1);
                        break;

                    default:
                        break;
                }
            };

            const handleKeyUp = (event) => {
                keyboardGesturesRef.current.delete(event.code);
            };

            const clearKeyboardGestures = () => {
                keyboardGesturesRef.current.clear();
            };

            const handleVisibilityChange = () => {
                if (document.hidden) {
                    clearKeyboardGestures();
                }
            };

            window.addEventListener("keydown", handleKeyDown);

            window.addEventListener(
                "keyup",
                handleKeyUp,
                true
            );

            window.addEventListener(
                "blur",
                clearKeyboardGestures
            );

            document.addEventListener(
                "visibilitychange",
                handleVisibilityChange
            );

            return () => {
                window.removeEventListener(
                    "keydown",
                    handleKeyDown
                );

                window.removeEventListener(
                    "keyup",
                    handleKeyUp,
                    true
                );

                window.removeEventListener(
                    "blur",
                    clearKeyboardGestures
                );

                document.removeEventListener(
                    "visibilitychange",
                    handleVisibilityChange
                );
            };
        }, [
            togglePlayback,
            captureCue,
            seekBy,
            selectSlide,
            selectedSlide,
            lyricsCueStartMs,
            canInteractWithDraft,
            renderedLifecycle,
            interactionGeneration,
            isInteractionGenerationCurrent,
        ]);

        const activeCue = useMemo(() => {
            let active = null;

            for (const cue of cues) {
                if (cue.startMs > currentMs) break;
                active = cue;
            }

            return active;
        }, [cues, currentMs]);

        return (
            <Stack spacing={2} tabIndex={0} sx={{ outline: "none" }}>
                <Box>
                    <Typography variant="h5">
                        {nasheed.engTitle}
                    </Typography>

                    <Typography color="text.secondary">
                        {performance.performer || performance.title}
                    </Typography>
                </Box>

                {message && (
                    <Alert
                        severity={message.type}
                        onClose={
                            draftInteractionDisabled
                                ? undefined
                                : () => {
                                    if (!canInteractWithDraft()) return;

                                    setMessage((previous) =>
                                        previous === message
                                            ? null
                                            : previous
                                    );
                                }
                        }
                    >
                        {message.text}
                    </Alert>
                )}

                {saveMessage && (
                    <Alert
                        severity={saveMessage.type}
                        onClose={
                            draftInteractionDisabled
                                ? undefined
                                : () => {
                                    if (!canInteractWithDraft()) {
                                        return;
                                    }

                                    setSaveMessage((previous) =>
                                        previous === saveMessage
                                            ? null
                                            : previous
                                    );
                                }
                        }
                    >
                        {saveMessage.text}
                    </Alert>
                )}

                {acknowledgedSaveUncertainty && (
                    <Alert severity="warning">
                        <Stack spacing={0.5}>
                            <Typography
                                variant="subtitle2"
                                fontWeight={600}
                            >
                                Earlier save uncertainty acknowledged
                            </Typography>

                            <Typography variant="body2">
                                An earlier timestamp save may still complete
                                on the server. Even if another save succeeds,
                                the earlier request could subsequently
                                overwrite those timestamps.
                            </Typography>

                            <Typography variant="body2">
                                When editing and saving are otherwise available,
                                you may continue making changes and manually
                                saving, but the final server state cannot be
                                guaranteed.
                            </Typography>
                        </Stack>
                    </Alert>
                )}

                {reconciliationRequired && (
                    <Alert severity="warning">
                        <Stack spacing={1.5}>
                            <Typography
                                variant="subtitle2"
                                fontWeight={600}
                            >
                                Save verification required
                            </Typography>

                            <Typography variant="body2">
                                The save could not be confirmed.
                                The server may already have saved
                                your changes.
                            </Typography>

                            <Typography variant="body2">
                                {authenticatedLifecycle
                                    ? "Your local timestamp draft has been preserved. " +
                                    "You can continue editing, but another save " +
                                    "requires resolving or explicitly acknowledging " +
                                    "the uncertainty of the previous submission."
                                    : "Your local timestamp draft remains in this " +
                                    "editor, but editing and saving are unavailable."}
                            </Typography>

                            {authenticatedLifecycle && (
                                <>
                                    {!verifying &&
                                        verificationCooldown.isCoolingDown && (
                                            <ApiCooldownNotice
                                                cooldown={verificationCooldown}
                                                compact
                                            />
                                        )}

                                    {verifying && (
                                        <Typography
                                            role="status"
                                            variant="body2"
                                            color="text.secondary"
                                        >
                                            Retrieving saved timestamps
                                            from the server...
                                        </Typography>
                                    )}

                                    <Button
                                        variant="outlined"
                                        color="warning"
                                        size="small"
                                        disabled={
                                            verifying ||
                                            verificationBlockedByCooldown ||
                                            !canStartVerification()
                                        }
                                        onClick={verifySavedCues}
                                    >
                                        {verifying
                                            ? "Verifying..."
                                            : getCooldownButtonLabel(
                                                "Verify saved timestamps",
                                                verificationCooldown
                                            )}
                                    </Button>
                                    {reconciliationRequired.retryAcknowledgementAllowed && (
                                        <Button
                                            variant="outlined"
                                            color="warning"
                                            size="small"
                                            disabled={!canAcknowledgeRetryRisk()}
                                            onClick={acknowledgeRetryRisk}
                                        >
                                            Acknowledge risk and allow another save
                                        </Button>
                                    )}
                                </>
                            )}

                            {!authenticatedLifecycle && (
                                <Typography variant="body2">
                                    Verification is unavailable because
                                    access to this performance could
                                    not be confirmed.
                                </Typography>
                            )}
                        </Stack>
                    </Alert>
                )}

                {verificationMessage && (
                    <Alert severity={verificationMessage.type}>
                        {verificationMessage.text}
                    </Alert>
                )}

                {/* Audio element */}
                <audio
                    key={audioUrl}
                    ref={audioRef}
                    src={audioUrl}
                    preload="metadata"
                    onLoadedMetadata={handleAudioMetadata}
                    onDurationChange={handleAudioMetadata}
                    onTimeUpdate={handleAudioTimeUpdate}
                    onPlay={handleAudioPlaybackState}
                    onPlaying={handleAudioPlaybackState}
                    onPause={handleAudioPlaybackState}
                    onEnded={handleAudioPlaybackState}
                    onError={handleAudioError}
                />

                {/* Playback controls */}
                <Paper variant="outlined" sx={{ p: 2 }}>
                    <Stack spacing={1}>
                        <PerformanceWaveform
                            audioRef={audioRef}
                            audioUrl={audioUrl}
                            cues={cues}
                            onCueMove={moveCue}
                            disabled={draftInteractionDisabled}
                            canInteract={canInteractWithDraft}
                            interactionGeneration={interactionGeneration}
                            isInteractionGenerationCurrent={
                                isInteractionGenerationCurrent
                            }
                        />
                        <Stack
                            direction="row"
                            spacing={2}
                            alignItems="center"
                        >
                            <IconButton
                                aria-label={isPlaying ? "Pause" : "Play"}
                                onClick={togglePlayback}
                                disabled={draftInteractionDisabled || !durationMs}
                                color="primary"
                            >
                                {isPlaying ? (
                                    <Pause fontSize="large" />
                                ) : (
                                    <PlayArrow fontSize="large" />
                                )}
                            </IconButton>

                            <Typography
                                sx={{
                                    fontSize: "1.4rem",
                                    fontVariantNumeric: "tabular-nums",
                                }}
                            >
                                {formatTime(currentMs)}
                            </Typography>

                            <Slider
                                key={interactionGeneration}
                                min={0}
                                max={durationMs || 1}
                                step={10}
                                value={Math.min(currentMs, durationMs || 1)}
                                disabled={draftInteractionDisabled || !durationMs}
                                onChange={seekFromSlider}
                            />

                            <Typography sx={{ whiteSpace: "nowrap" }}>
                                {formatTime(durationMs)}
                            </Typography>

                            <TextField
                                select
                                size="small"
                                value={playbackRate}
                                disabled={draftInteractionDisabled}
                                onChange={(event) =>
                                    changePlaybackRate(Number(event.target.value))
                                }
                                sx={{ minWidth: 85 }}
                            >
                                {[0.5, 0.75, 1, 1.25, 1.5].map((rate) => (
                                    <MenuItem key={rate} value={rate}>
                                        {rate}×
                                    </MenuItem>
                                ))}
                            </TextField>
                        </Stack>

                        <Stack
                            direction="row"
                            spacing={1}
                            justifyContent="center"
                            flexWrap="wrap"
                        >
                            <Button disabled={draftInteractionDisabled} onClick={() => seekBy(-5000)}>
                                −5s
                            </Button>

                            <Button disabled={draftInteractionDisabled} onClick={() => seekBy(-100)}>
                                −100ms
                            </Button>

                            <Button disabled={draftInteractionDisabled} onClick={() => seekBy(-10)}>
                                −10ms
                            </Button>

                            <Button disabled={draftInteractionDisabled} onClick={() => seekBy(10)}>
                                +10ms
                            </Button>

                            <Button disabled={draftInteractionDisabled} onClick={() => seekBy(100)}>
                                +100ms
                            </Button>

                            <Button disabled={draftInteractionDisabled} onClick={() => seekBy(5000)}>
                                +5s
                            </Button>
                        </Stack>
                    </Stack>
                </Paper>

                {/* Current playback preview */}
                <Paper
                    variant="outlined"
                    sx={{
                        p: 2,
                        textAlign: "center",
                        bgcolor: "#f7f8fc",
                        minHeight: 100,
                    }}
                >
                    <Typography color="text.secondary">
                        Current playback cue
                    </Typography>

                    {activeCue?.lineIds.length ? (
                        resolvePerformanceCueLines(activeCue, lineMap).map((line, index) => {
                            return (
                                <Typography
                                    key={`${line._id}-${index}`}
                                    dir="rtl"
                                    lang={line?.language === "ur" ? "ur" : "ar"}
                                    sx={{
                                        fontSize: "1.5rem",
                                        lineHeight: 2.5,
                                        fontFamily:
                                            line?.language === "ur"
                                                ? "'Noto Nastaliq Urdu', serif"
                                                : "'Amiri', serif",
                                    }}
                                >
                                    {line?.arab || line?.rom || line?.eng ||
                                        "Missing lyric"}
                                </Typography>
                            );
                        })
                    ) : (
                        <Typography sx={{ py: 2 }} color="text.secondary">
                            No lyrics displayed
                        </Typography>
                    )}
                </Paper>

                {/* Two-column workspace */}
                <Box
                    sx={{
                        display: "grid",
                        gridTemplateColumns: {
                            xs: "1fr",
                            md: "1fr 1fr",
                        },
                        gap: 2,
                    }}
                >
                    {/* LEFT: Source slides */}
                    <Stack spacing={1}>
                        <Typography variant="h6">
                            Nasheed sequence
                        </Typography>

                        <Box sx={{ maxHeight: "45vh", overflowY: "auto" }}>
                            <Stack spacing={1}>
                                {slides.map((slide, index) => (
                                    <Paper
                                        key={index}
                                        ref={(element) => {
                                            slideRefs.current[index] = element;
                                        }}
                                        aria-disabled={draftInteractionDisabled}
                                        variant="outlined"
                                        sx={{
                                            p: 2,
                                            cursor: draftInteractionDisabled
                                                ? "default"
                                                : "pointer",
                                            borderColor:
                                                selectedSlide === index
                                                    ? "primary.main"
                                                    : "divider",
                                            bgcolor:
                                                selectedSlide === index
                                                    ? "#edf2ff"
                                                    : "background.paper",
                                        }}
                                        onClick={() => selectSlide(index)}
                                    >
                                        <Typography
                                            color="text.secondary"
                                            sx={{ mb: 1 }}
                                        >
                                            Slide {index + 1} ·{" "}
                                            {slide.type === "refrain"
                                                ? slide.name || "Refrain"
                                                : "Stanza"}
                                        </Typography>

                                        {slide.lines.map((line) => (
                                            <Box key={line._id}>
                                                <FormControlLabel
                                                    sx={{ width: "100%", m: 0 }}
                                                    onClick={(event) =>
                                                        event.stopPropagation()
                                                    }
                                                    disabled={draftInteractionDisabled}
                                                    control={
                                                        <Checkbox
                                                            disabled={draftInteractionDisabled}
                                                            checked={
                                                                selectedSlide === index &&
                                                                selectedLineIds.includes(
                                                                    String(line._id)
                                                                )
                                                            }
                                                            onChange={() => {
                                                                if (!canInteractWithCurrentSelection()) {
                                                                    return;
                                                                }

                                                                const id = String(line._id);

                                                                if (
                                                                    !slides[index]?.lines.some(
                                                                        (item) => String(item._id) === id
                                                                    )
                                                                ) {
                                                                    return;
                                                                }

                                                                if (selectedSlide !== index) {
                                                                    updateSelection((previous) => ({
                                                                        ...previous,
                                                                        selectedSlide: index,
                                                                        selectedLineIds: [id],
                                                                    }));
                                                                } else {
                                                                    toggleLine(id);
                                                                }
                                                            }}
                                                        />
                                                    }
                                                    label={
                                                        <Typography
                                                            dir="rtl"
                                                            lang={line?.language === "ur" ? "ur" : "ar"}
                                                            sx={{
                                                                fontSize: "1.4rem",
                                                                lineHeight: 2.5,
                                                                fontFamily:
                                                                    line.language === "ur"
                                                                        ? "'Noto Nastaliq Urdu', serif"
                                                                        : "'Amiri', serif",
                                                            }}
                                                        >
                                                            {line.arab || line.rom || line.eng}
                                                        </Typography>
                                                    }
                                                />
                                            </Box>
                                        ))}
                                    </Paper>
                                ))}
                            </Stack>
                        </Box>
                    </Stack>

                    {/* RIGHT: Recorded cues */}
                    <Stack spacing={1}>
                        <Typography variant="h6">
                            Captured cues ({cues.length})
                        </Typography>

                        <Box sx={{ maxHeight: "45vh", overflowY: "auto" }}>
                            <Stack spacing={1}>
                                {!cues.length && (
                                    <Alert severity="info">
                                        Play the recording and capture your first cue.
                                    </Alert>
                                )}

                                {cues.map((cue) => (
                                    <Paper
                                        key={cue.startMs}
                                        variant="outlined"
                                        sx={{
                                            p: 2,
                                            borderColor:
                                                editingCue === cue.startMs
                                                    ? "primary.main"
                                                    : "divider",
                                            bgcolor:
                                                activeCue?.startMs === cue.startMs
                                                    ? "#edf2ff"
                                                    : "background.paper",
                                        }}
                                    >
                                        <Stack
                                            direction="row"
                                            alignItems="center"
                                            justifyContent="space-between"
                                        >
                                            <Button
                                                disabled={draftInteractionDisabled}
                                                onClick={() => seekTo(cue.startMs)}
                                            >
                                                {formatTime(cue.startMs)}
                                            </Button>

                                            <Stack direction="row">
                                                <Button
                                                    size="small"
                                                    disabled={draftInteractionDisabled}
                                                    onClick={() => editCue(cue)}
                                                >
                                                    Edit
                                                </Button>

                                                {cue.lineIds.length > 0 && (
                                                    <Button
                                                        size="small"
                                                        disabled={draftInteractionDisabled}
                                                        startIcon={<EditOutlined />}
                                                        color={
                                                            cue.lineOverrides?.length
                                                                ? "warning"
                                                                : "primary"
                                                        }
                                                        onClick={() => openLyricsEditor(cue)}
                                                    >
                                                        Edit lyrics
                                                    </Button>
                                                )}

                                                <IconButton
                                                    size="small"
                                                    aria-label="Delete cue"
                                                    disabled={draftInteractionDisabled}
                                                    onClick={() => removeCue(cue.startMs)}
                                                >
                                                    <DeleteOutline />
                                                </IconButton>
                                            </Stack>
                                        </Stack>

                                        {cue.lineOverrides?.length > 0 && (
                                            <Chip
                                                label="Modified lyrics"
                                                color="warning"
                                                size="small"
                                                variant="outlined"
                                                sx={{ mb: 1 }}
                                            />
                                        )}
                                        {/* IDK IF THIS IS RIGHT */}

                                        {cue.lineIds.length ? (
                                            resolvePerformanceCueLines(cue, lineMap).map((line, index) => {
                                                return (
                                                    <Typography
                                                        key={`${line._id}-${index}`}
                                                        dir="rtl"
                                                        lang={line?.language === "ur" ? "ur" : "ar"}
                                                        sx={{
                                                            fontSize: "1.3rem",
                                                            lineHeight: 2.5,
                                                            fontFamily:
                                                                line?.language === "ur"
                                                                    ? "'Noto Nastaliq Urdu', serif"
                                                                    : "'Amiri', serif",
                                                        }}
                                                    >
                                                        {line.arab || line.rom || line.eng || ""}
                                                    </Typography>
                                                );
                                            })
                                        ) : (
                                            <Typography color="text.secondary">
                                                Blank screen
                                            </Typography>
                                        )}
                                    </Paper>
                                ))}
                            </Stack>
                        </Box>
                    </Stack>
                </Box>

                {/* Capture controls */}
                <Stack direction="row" spacing={2}>
                    <Button
                        variant="contained"
                        fullWidth
                        disabled={draftInteractionDisabled || !durationMs || !selectedLineIds.length}
                        onClick={() => captureCue()}
                    >
                        {editingCue !== null ? "Update cue" : "Capture timestamp"}
                        {" · "}
                        {formatTime(currentMs)}
                    </Button>

                    <Button
                        variant="outlined"
                        disabled={draftInteractionDisabled || !durationMs}
                        onClick={() => captureCue(true)}
                    >
                        Blank cue
                    </Button>

                    {editingCue !== null && (
                        <Button
                            disabled={draftInteractionDisabled}
                            onClick={cancelCueEdit}
                        >
                            Cancel edit
                        </Button>
                    )}
                </Stack>

                <Typography color="text.secondary" textAlign="center">
                    Space: Play/Pause · Enter: Capture ·
                    ↑ ↓: Select slide · ← →: Seek 5s ·
                    Shift + ← →: Seek 0.1s
                </Typography>

                {!isCurrentLifecycle(renderedLifecycle) && (
                    <Alert severity="warning">
                        {authenticationMessage ||
                            "Your authentication could not be confirmed. Sign in again to save performance cues."}
                    </Alert>
                )}

                {authenticatedLifecycle &&
                    !saving &&
                    !verifying &&
                    reconciliationRequired === null &&
                    saveCooldown.isCoolingDown && (
                        <ApiCooldownNotice cooldown={saveCooldown} />
                    )}

                {saving && (
                    <Typography
                        role="status"
                        variant="body2"
                        color="text.secondary"
                        textAlign="center"
                    >
                        Saving performance cues...
                    </Typography>
                )}

                <Button
                    variant="contained"
                    color="success"
                    disabled={
                        saving ||
                        verifying ||
                        reconciliationRequired !== null ||
                        saveBlockedByCooldown ||
                        !canStartSave()
                    }
                    onClick={saveCues}
                >
                    {saving
                        ? "Saving..."
                        : verifying
                            ? "Verifying previous save..."
                            : reconciliationRequired
                                ? "Verification required"
                                : getCooldownButtonLabel(
                                    `Save ${cues.length} cues`,
                                    saveCooldown
                                )}
                </Button>

                {lyricsDialogSession && lyricsCue && (
                    <CueLyricsDialog
                        key={lyricsDialogSession.id}
                        open={authenticatedLifecycle}
                        cue={lyricsCue}
                        lineMap={lineMap}
                        disabled={lyricsDialogInteractionDisabled}
                        canInteract={() =>
                            canInteractWithLyricsDialog(
                                lyricsDialogSession
                            )
                        }
                        onClose={() =>
                            closeLyricsEditor(
                                lyricsDialogSession
                            )
                        }
                        onApply={(startMs, lineOverrides) =>
                            applyLyricsOverrides(
                                lyricsDialogSession,
                                startMs,
                                lineOverrides
                            )
                        }
                    />
                )}
            </Stack>

        );
    }
);
export default PerformanceEditor;