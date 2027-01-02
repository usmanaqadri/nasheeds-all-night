import React, {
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
    TextField,
    Paper,
    Alert,
    LinearProgress,
    CircularProgress,
} from "@mui/material";

import {
    CloudUpload,
    AudioFile,
    LockOutlined,
} from "@mui/icons-material";

import {
    initiatePerformanceUpload,
    uploadPerformanceAudio,
    completePerformanceUpload,
} from "../../utils/performanceApi";

import { useAuth } from "../AuthContext";

import { getApiCooldown } from "../../utils/apiClient";

import { useApiCooldown } from "../../hooks/useApiCooldown";

import ApiCooldownNotice from "../ApiCooldownNotice";

import {
    getCooldownButtonLabel,
} from "../../utils/cooldownFeedback";

import {
    getErrorFeedback,
    FEEDBACK_CATEGORIES,
} from "../../utils/errorFeedback";

const MAX_AUDIO_SIZE = 100 * 1024 * 1024;

const INITIATE_UPLOAD_PATH =
    "/performance/upload/initiate";

const UPLOAD_REQUEST_OPTIONS = Object.freeze({
    method: "POST",
    auth: "required",
});

const getCompleteUploadPath = (performanceId) =>
    `/performance/${encodeURIComponent(performanceId)}/upload/complete`;

export default function CreatePerformanceDialog({
    nasheed,
    open,
    onClose,
    onCreated,
}) {
    const { user, loggedIn } = useAuth();

    const userId = user?.id;
    const nasheedId = nasheed?._id;
    const defaultTitleRef = useRef(nasheed?.engTitle || "");

    const [title, setTitle] = useState("");
    const [performer, setPerformer] = useState("");
    const [description, setDescription] = useState("");
    const [originalUrl, setOriginalUrl] = useState("");

    const [file, setFile] = useState(null);
    const [dragging, setDragging] = useState(false);
    const [error, setError] = useState(null);
    const [errorSeverity, setErrorSeverity] =
        useState("error");

    const reportError = (message, severity = "error") => {
        setErrorSeverity(severity);
        setError(message);
    };
    const [stage, setStage] = useState("idle");
    const stageRef = useRef("idle");

    const transitionStage = (nextStage) => {
        stageRef.current = nextStage;
        setStage(nextStage);
    };
    const [progress, setProgress] = useState(0);

    const [pendingPerformanceId, setPendingPerformanceId] =
        useState(null);

    const [audioTransferConfirmed, setAudioTransferConfirmed] =
        useState(false);

    const pendingPerformanceIdRef = useRef(null);

    const fileInputRef = useRef(null);
    const submittingRef = useRef(false);
    const lifecycleRef = useRef(null);

    const retainPendingPerformance = (performanceId) => {
        pendingPerformanceIdRef.current = performanceId;
        setPendingPerformanceId(performanceId);
    };

    const busy = [
        "initiating",
        "uploading",
        "completing",
    ].includes(stage);

    const awaitingCompletion = Boolean(pendingPerformanceId);

    const initiationUncertain =
        stage === "initiation-uncertain";

    const authenticationRequired =
        stage === "authentication-required";

    const fieldsDisabled =
        !open ||
        !loggedIn ||
        !userId ||
        !nasheedId ||
        busy ||
        awaitingCompletion ||
        authenticationRequired ||
        initiationUncertain ||
        stage === "completed";

    const cooldownEnabled = Boolean(
        open && loggedIn && userId && nasheedId
    );

    const completionPath = pendingPerformanceId
        ? getCompleteUploadPath(pendingPerformanceId)
        : null;

    const initiationCooldown = useApiCooldown(
        INITIATE_UPLOAD_PATH,
        {
            ...UPLOAD_REQUEST_OPTIONS,
            enabled: cooldownEnabled,
        }
    );

    const completionCooldown = useApiCooldown(
        completionPath,
        {
            ...UPLOAD_REQUEST_OPTIONS,
            enabled: cooldownEnabled && Boolean(completionPath),
        }
    );

    const activeCooldown = awaitingCompletion
        ? completionCooldown
        : initiationCooldown;

    const submissionBlocked =
        !cooldownEnabled ||
        activeCooldown.isCoolingDown;

    useLayoutEffect(() => {
        defaultTitleRef.current = nasheed?.engTitle || "";
    }, [nasheed?.engTitle]);

    useLayoutEffect(() => {
        submittingRef.current = false;

        if (!open) {
            lifecycleRef.current = null;
            return;
        }

        const token = localStorage.getItem("token");

        const lifecycle = {
            controller: new AbortController(),
            token,
            userId,
            nasheedId,
            authenticated: Boolean(
                loggedIn && userId && token
            ),
        };

        lifecycleRef.current = lifecycle;
        stageRef.current = "idle";
        setTitle(defaultTitleRef.current);
        setPerformer("");
        setDescription("");
        setOriginalUrl("");
        setFile(null);
        setDragging(false);
        setError(null);
        setErrorSeverity("error");
        setStage("idle");
        setProgress(0);

        pendingPerformanceIdRef.current = null;
        setPendingPerformanceId(null);
        setAudioTransferConfirmed(false);

        return () => {
            if (lifecycleRef.current === lifecycle) {
                lifecycleRef.current = null;
                submittingRef.current = false;
                pendingPerformanceIdRef.current = null;
            }

            lifecycle.controller.abort();
        };
    }, [open, nasheedId, userId, loggedIn]);

    const isCurrentLifecycle = (lifecycle) =>
        Boolean(
            lifecycle &&
            lifecycleRef.current === lifecycle &&
            !lifecycle.controller.signal.aborted &&
            lifecycle.token === localStorage.getItem("token")
        );

    const canExecuteUpload = (lifecycle) =>
        Boolean(
            open &&
            nasheedId &&
            lifecycle?.authenticated &&
            lifecycle.userId === userId &&
            lifecycle.nasheedId === nasheedId &&
            isCurrentLifecycle(lifecycle)
        );

    const canEditMetadata = () =>
        Boolean(
            canExecuteUpload(lifecycleRef.current) &&
            !submittingRef.current &&
            !pendingPerformanceIdRef.current &&
            stageRef.current === "idle"
        );

    const handleMetadataChange = (setter) => (event) => {
        if (!canEditMetadata()) return;

        setter(event.target.value);
    };

    const handleChooseFile = () => {
        if (!canEditMetadata()) return;

        fileInputRef.current?.click();
    };

    const selectFile = (selectedFile) => {
        if (!selectedFile || !canEditMetadata()) return;

        setError(null);

        if (!selectedFile.name.toLowerCase().endsWith(".mp3")) {
            reportError("Please select an MP3 audio file.");
            return;
        }

        if (
            selectedFile.size <= 0 ||
            selectedFile.size > MAX_AUDIO_SIZE
        ) {
            reportError(
                "Audio file must be greater than 0 bytes and no larger than 100 MB."
            );
            return;
        }

        setFile(selectedFile);
    };

    const handleFileChange = (event) => {
        selectFile(event.target.files?.[0]);

        // Allow selecting the same file again.
        event.target.value = "";
    };

    const handleDrop = (event) => {
        event.preventDefault();
        setDragging(false);

        if (!canEditMetadata()) return;

        selectFile(event.dataTransfer.files?.[0]);
    };

    const handleClose = () => {
        if (
            submittingRef.current ||
            ["initiating", "uploading", "completing"]
                .includes(stageRef.current)
        ) {
            return;
        }

        let confirmationMessage = null;

        if (stageRef.current === "initiation-uncertain") {
            confirmationMessage =
                "The creation outcome could not be confirmed. An unfinished performance may already exist on the server. Closing this dialog will not remove it. Close anyway?";
        } else if (pendingPerformanceIdRef.current) {
            confirmationMessage = audioTransferConfirmed
                ? "Your audio has been uploaded, but the performance has not been finalized. Closing will lose access to this unfinished upload. Close anyway?"
                : "An unfinished performance exists, but its audio transfer has not been confirmed. Closing will lose access to this unfinished upload. Close anyway?";
        }

        if (
            confirmationMessage &&
            !window.confirm(confirmationMessage)
        ) {
            return;
        }

        const lifecycle = lifecycleRef.current;

        lifecycleRef.current = null;

        lifecycle?.controller.abort();

        onClose();
    };

    const handleSubmit = async () => {
        const lifecycle = lifecycleRef.current;

        if (
            submittingRef.current ||
            stageRef.current === "completed" ||
            stageRef.current === "initiation-uncertain" ||
            stageRef.current === "authentication-required" ||
            !canExecuteUpload(lifecycle)
        ) {
            return;
        }

        const { signal } = lifecycle.controller;

        const existingPerformanceId =
            pendingPerformanceIdRef.current;

        const requestPath = existingPerformanceId
            ? getCompleteUploadPath(existingPerformanceId)
            : INITIATE_UPLOAD_PATH;

        if (
            getApiCooldown(
                requestPath,
                UPLOAD_REQUEST_OPTIONS
            )
        ) {
            return;
        }

        setError(null);

        if (!existingPerformanceId) {
            if (!nasheed?._id) {
                reportError("No nasheed selected.");
                return;
            }

            if (!title.trim()) {
                reportError("Performance title is required.");
                return;
            }

            if (!file) {
                reportError("Please select an MP3 file.");
                return;
            }
        }

        submittingRef.current = true;
        setDragging(false);

        let performanceId = existingPerformanceId;

        let activeRequestPath = requestPath;

        let operation = existingPerformanceId
            ? "completion"
            : "initiation";

        let stageBeforeCompletion = stageRef.current;

        try {
            if (!performanceId) {
                transitionStage("initiating");
                setProgress(0);

                const result = await initiatePerformanceUpload(
                    {
                        nasheedId,
                        title: title.trim(),
                        performer: performer.trim(),
                        description: description.trim(),
                        originalUrl: originalUrl.trim(),
                        fileSize: file.size,
                    },
                    { signal }
                );

                if (!canExecuteUpload(lifecycle)) return;

                performanceId = result?.performance?._id;

                if (
                    typeof performanceId !== "string" ||
                    !/^[a-fA-F0-9]{24}$/.test(performanceId)
                ) {
                    throw new Error("Invalid upload initiation response");
                }

                retainPendingPerformance(performanceId);
                setAudioTransferConfirmed(false);
                operation = "transfer";
                transitionStage("uploading");

                await uploadPerformanceAudio(
                    result.uploadUrl,
                    result.uploadHeaders,
                    file,
                    (percentage) => {
                        if (canExecuteUpload(lifecycle)) {
                            setProgress(percentage);
                        }
                    },
                    { signal }
                );

                if (!canExecuteUpload(lifecycle)) return;

                setProgress(100);
                setAudioTransferConfirmed(true);
                transitionStage("awaiting-completion");
            }

            if (!canExecuteUpload(lifecycle)) return;

            operation = "completion";
            const completionRequestPath =
                getCompleteUploadPath(performanceId);

            activeRequestPath = completionRequestPath;

            if (
                getApiCooldown(
                    completionRequestPath,
                    UPLOAD_REQUEST_OPTIONS
                )
            ) {
                return;
            }

            stageBeforeCompletion = stageRef.current;
            transitionStage("completing");

            const completedPerformance =
                await completePerformanceUpload(
                    performanceId,
                    { signal }
                );

            if (!canExecuteUpload(lifecycle)) return;

            if (
                completedPerformance?._id !== performanceId ||
                completedPerformance?.uploadStatus !== "ready"
            ) {
                throw new Error("Invalid upload completion response");
            }

            transitionStage("completed");
            retainPendingPerformance(null);
            setAudioTransferConfirmed(false);

            onCreated(completedPerformance);
        } catch (error) {
            if (!isCurrentLifecycle(lifecycle)) {
                return;
            }

            if (stageRef.current === "completed") {
                reportError(
                    "The performance was finalized, but the editor could not be opened. Reopen the performance manager to continue.",
                    "warning"
                );
                return;
            }

            const isApiError = error?.name === "ApiError";

            const feedback = getErrorFeedback(error, {
                fallbackMessage:
                    "Unable to process the performance upload.",
            });

            if (isApiError && error.status === 401) {
                transitionStage("authentication-required");

                reportError(
                    "Your authentication could not be confirmed. Sign in again before continuing.",
                    "warning"
                );

                return;
            }

            if (operation === "initiation") {
                const rejectedBeforeCreation =
                    isApiError &&
                    [400, 403, 404, 409, 413, 415, 422, 429]
                        .includes(error.status);

                if (!rejectedBeforeCreation) {
                    transitionStage("initiation-uncertain");

                    reportError(
                        "The creation outcome could not be confirmed. A pending performance may already exist. Closing this dialog will not remove it.",
                        "warning"
                    );

                    return;
                }

                transitionStage("idle");
            }

            if (operation === "transfer") {
                transitionStage("transfer-uncertain");

                let message =
                    "The audio transfer could not be confirmed.";

                if (error?.name === "PerformanceUploadError") {
                    if (error.code === "UPLOAD_TIMEOUT") {
                        message =
                            "The audio transfer timed out.";
                    } else if (
                        error.code === "UPLOAD_NETWORK_ERROR"
                    ) {
                        message =
                            "A network interruption prevented confirmation of the audio transfer.";
                    } else if (error.status === 412) {
                        message =
                            "Storage rejected the transfer because its upload condition was not satisfied. Audio may already exist.";
                    } else if (error.status === 403) {
                        message =
                            "Storage rejected the upload authorization. It may have expired.";
                    } else if (error.status === 429) {
                        message =
                            "Storage temporarily limited the audio transfer.";
                    } else if (
                        error.code === "UPLOAD_CONFIGURATION_ERROR"
                    ) {
                        message =
                            "The audio transfer could not be started correctly.";
                    }
                }

                reportError(
                    `${message} Use Verify upload to check whether the audio reached storage.`,
                    "warning"
                );

                return;
            }

            if (operation === "completion") {
                transitionStage(
                    audioTransferConfirmed ||
                        stageBeforeCompletion === "awaiting-completion"
                        ? "awaiting-completion"
                        : "transfer-uncertain"
                );

                if (isApiError && error.status === 409) {
                    setAudioTransferConfirmed(false);
                    transitionStage("transfer-uncertain");

                    reportError(
                        "The server could not confirm the uploaded audio. You may verify again or close this unfinished upload. Another audio transfer is not available in this dialog.",
                        "warning"
                    );

                    return;
                }
            }

            if (isApiError && error.status === 429) {
                const cooldown = getApiCooldown(
                    activeRequestPath,
                    UPLOAD_REQUEST_OPTIONS
                );

                if (cooldown) {
                    setError(null);
                } else {
                    reportError(
                        feedback?.message ||
                        "Too many requests. Please wait before trying again.",
                        "warning"
                    );
                }

                return;
            }

            if (operation === "completion") {
                if (
                    feedback?.category ===
                    FEEDBACK_CATEGORIES.PERMISSION
                ) {
                    reportError(
                        "You do not have permission to finalize this performance. Review your account access.",
                        "error"
                    );

                    return;
                }

                reportError(
                    "Finalization could not be confirmed. Retry using the existing performance.",
                    "warning"
                );

                return;
            }

            reportError(
                feedback?.message ||
                "Unable to initiate the performance upload.",
                feedback?.type || "error"
            );
        } finally {
            if (isCurrentLifecycle(lifecycle)) {
                submittingRef.current = false;
            }
        }
    };

    const getStageLabel = () => {
        switch (stage) {
            case "initiating":
                return "Preparing upload...";

            case "uploading":
                return `Uploading audio... ${progress}%`;

            case "completing":
                return "Finalizing performance...";

            default:
                return "";
        }
    };

    return (
        <Dialog
            open={open}
            onClose={handleClose}
            disableEscapeKeyDown={busy}
            fullWidth
            maxWidth="sm"
        >
            <DialogTitle>
                Create Performance
            </DialogTitle>

            <DialogContent dividers>
                <Stack spacing={2.5}>
                    <Box
                        sx={{
                            bgcolor: "action.hover",
                            borderRadius: 2,
                            p: 2,
                        }}
                    >
                        <Typography
                            variant="caption"
                            color="text.secondary"
                        >
                            Nasheed
                        </Typography>

                        <Typography fontWeight={600}>
                            {nasheed?.engTitle}
                        </Typography>

                        {nasheed?.arabTitle && (
                            <Typography
                                color="text.secondary"
                                lang={nasheed.language?.includes("ur") && !nasheed.language.includes("ar") ? "ur" : undefined}
                            >
                                {nasheed.arabTitle}
                            </Typography>
                        )}
                    </Box>

                    <TextField
                        label="Performance title"
                        value={title}
                        onChange={handleMetadataChange(setTitle)}
                        required
                        fullWidth
                        disabled={fieldsDisabled}
                    />

                    <TextField
                        label="Performer"
                        value={performer}
                        onChange={handleMetadataChange(setPerformer)}
                        fullWidth
                        disabled={fieldsDisabled}
                    />

                    <TextField
                        label="Description"
                        value={description}
                        onChange={handleMetadataChange(setDescription)}
                        multiline
                        minRows={3}
                        fullWidth
                        disabled={fieldsDisabled}
                    />

                    <TextField
                        label="Original source URL"
                        placeholder="https://www.youtube.com/..."
                        value={originalUrl}
                        onChange={handleMetadataChange(setOriginalUrl)}
                        fullWidth
                        disabled={fieldsDisabled}
                    />

                    <input
                        ref={fileInputRef}
                        type="file"
                        accept=".mp3,audio/mpeg"
                        hidden
                        onChange={handleFileChange}
                        disabled={fieldsDisabled}
                    />

                    <Paper
                        variant="outlined"
                        onDragOver={(event) => {
                            event.preventDefault();

                            if (canEditMetadata()) {
                                setDragging(true);
                            }
                        }}
                        onDragLeave={() => setDragging(false)}
                        onDrop={handleDrop}
                        sx={{
                            p: 3,
                            borderStyle: "dashed",
                            borderWidth: 2,
                            borderColor: dragging
                                ? "primary.main"
                                : "divider",
                            bgcolor: dragging
                                ? "action.hover"
                                : "transparent",
                            textAlign: "center",
                            transition: "background-color 0.2s",
                        }}
                    >
                        {file ? (
                            <Stack
                                spacing={1}
                                alignItems="center"
                            >
                                <AudioFile
                                    color="primary"
                                    sx={{ fontSize: 42 }}
                                />

                                <Typography
                                    fontWeight={600}
                                    sx={{
                                        overflowWrap: "anywhere",
                                    }}
                                >
                                    {file.name}
                                </Typography>

                                <Typography
                                    variant="body2"
                                    color="text.secondary"
                                >
                                    {(file.size / 1024 / 1024)
                                        .toFixed(2)} MB
                                </Typography>

                                <Button
                                    size="small"
                                    disabled={fieldsDisabled}
                                    onClick={handleChooseFile}
                                >
                                    Change file
                                </Button>
                            </Stack>
                        ) : (
                            <Stack
                                spacing={1}
                                alignItems="center"
                            >
                                <CloudUpload
                                    color="action"
                                    sx={{ fontSize: 48 }}
                                />

                                <Typography fontWeight={600}>
                                    Drag and drop an MP3 file
                                </Typography>

                                <Typography
                                    variant="body2"
                                    color="text.secondary"
                                >
                                    or browse your files
                                </Typography>

                                <Button
                                    variant="outlined"
                                    disabled={fieldsDisabled}
                                    onClick={handleChooseFile}
                                >
                                    Choose MP3
                                </Button>

                                <Typography
                                    variant="caption"
                                    color="text.secondary"
                                >
                                    Maximum file size: 100 MB
                                </Typography>
                            </Stack>
                        )}
                    </Paper>

                    {busy && (
                        <Stack spacing={1}>
                            <Typography variant="body2">
                                {getStageLabel()}
                            </Typography>

                            <LinearProgress
                                variant={
                                    stage === "uploading"
                                        ? "determinate"
                                        : "indeterminate"
                                }
                                value={progress}
                                sx={{
                                    height: 8,
                                    borderRadius: 4,
                                }}
                            />
                        </Stack>
                    )}

                    {!busy &&
                        !initiationUncertain &&
                        !authenticationRequired &&
                        stage !== "completed" &&
                        activeCooldown.isCoolingDown && (
                            <ApiCooldownNotice
                                cooldown={activeCooldown}
                            />
                        )}

                    {error && (
                        <Alert severity={errorSeverity}>
                            {error}
                        </Alert>
                    )}

                    {awaitingCompletion &&
                        !busy &&
                        !error &&
                        !authenticationRequired && (
                            <Alert
                                severity={
                                    audioTransferConfirmed
                                        ? "info"
                                        : "warning"
                                }
                            >
                                {audioTransferConfirmed
                                    ? "Your audio has already been uploaded. Retry completion to finalize the performance without uploading again."
                                    : "A pending performance exists, but the audio transfer could not be confirmed. Verify the upload before creating another performance."}
                            </Alert>
                        )}

                    <Stack
                        direction="row"
                        spacing={1}
                        alignItems="center"
                    >
                        <LockOutlined
                            fontSize="small"
                            color="action"
                        />

                        <Typography
                            variant="caption"
                            color="text.secondary"
                        >
                            Performance metadata is private
                            until published.
                        </Typography>
                    </Stack>
                </Stack>
            </DialogContent>

            <DialogActions>
                <Button
                    onClick={handleClose}
                    disabled={busy}
                >
                    Cancel
                </Button>

                <Button
                    variant="contained"
                    onClick={handleSubmit}
                    disabled={
                        busy ||
                        submissionBlocked ||
                        stage === "completed" ||
                        stage === "initiation-uncertain" ||
                        authenticationRequired ||
                        (!awaitingCompletion &&
                            (!file || !title.trim()))
                    }
                    startIcon={
                        busy ? (
                            <CircularProgress
                                size={18}
                                color="inherit"
                            />
                        ) : (
                            <CloudUpload />
                        )
                    }
                >
                    {busy
                        ? "Please wait..."
                        : authenticationRequired
                            ? "Sign-in required"
                            : initiationUncertain
                                ? "Creation unconfirmed"
                                : stage === "completed"
                                    ? "Completed"
                                    : getCooldownButtonLabel(
                                        awaitingCompletion
                                            ? audioTransferConfirmed
                                                ? "Retry completion"
                                                : "Verify upload"
                                            : "Upload & Create",
                                        activeCooldown
                                    )}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
