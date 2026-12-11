
import React, { useEffect, useRef, useState } from "react";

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

const MAX_AUDIO_SIZE = 100 * 1024 * 1024;

export default function CreatePerformanceDialog({
    nasheed,
    open,
    onClose,
    onCreated,
}) {
    const [title, setTitle] = useState("");
    const [performer, setPerformer] = useState("");
    const [description, setDescription] = useState("");
    const [originalUrl, setOriginalUrl] = useState("");

    const [file, setFile] = useState(null);
    const [dragging, setDragging] = useState(false);
    const [error, setError] = useState(null);

    const [stage, setStage] = useState("idle");
    const [progress, setProgress] = useState(0);

    const [pendingPerformanceId, setPendingPerformanceId] =
        useState(null);

    const fileInputRef = useRef(null);
    const submittingRef = useRef(false);

    const busy = [
        "initiating",
        "uploading",
        "completing",
    ].includes(stage);

    const awaitingCompletion = Boolean(pendingPerformanceId);

    const fieldsDisabled = busy || awaitingCompletion;

    useEffect(() => {
        if (!open) return;

        setTitle(nasheed?.engTitle || "");
        setPerformer("");
        setDescription("");
        setOriginalUrl("");
        setFile(null);
        setDragging(false);
        setError(null);
        setStage("idle");
        setProgress(0);
        setPendingPerformanceId(null);
    }, [open, nasheed?._id, nasheed?.engTitle]);

    const selectFile = (selectedFile) => {
        if (!selectedFile || fieldsDisabled) return;

        setError(null);

        if (!selectedFile.name.toLowerCase().endsWith(".mp3")) {
            setError("Please select an MP3 audio file.");
            return;
        }

        if (
            selectedFile.size <= 0 ||
            selectedFile.size > MAX_AUDIO_SIZE
        ) {
            setError(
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

        if (fieldsDisabled) return;

        selectFile(event.dataTransfer.files?.[0]);
    };

    const handleClose = () => {
        if (busy || submittingRef.current) return;

        if (
            awaitingCompletion &&
            !window.confirm(
                "Your audio has been uploaded but the performance has not been finalized. Close anyway?"
            )
        ) {
            return;
        }

        onClose();
    };

    const handleSubmit = async () => {
        if (submittingRef.current) return;

        setError(null);

        if (!pendingPerformanceId) {
            if (!nasheed?._id) {
                setError("No nasheed selected.");
                return;
            }

            if (!title.trim()) {
                setError("Performance title is required.");
                return;
            }

            if (!file) {
                setError("Please select an MP3 file.");
                return;
            }
        }

        submittingRef.current = true;

        try {
            let performanceId = pendingPerformanceId;

            if (!performanceId) {
                setStage("initiating");
                setProgress(0);

                const result =
                    await initiatePerformanceUpload({
                        nasheedId: nasheed._id,
                        title: title.trim(),
                        performer: performer.trim(),
                        description: description.trim(),
                        originalUrl: originalUrl.trim(),
                        fileSize: file.size,
                    });

                performanceId = result.performance._id;

                setStage("uploading");

                await uploadPerformanceAudio(
                    result.uploadUrl,
                    result.uploadHeaders,
                    file,
                    setProgress
                );

                setProgress(100);

                // If completion fails, retain the ID so
                // we can retry without uploading again.
                setPendingPerformanceId(performanceId);
            }

            setStage("completing");

            const completedPerformance =
                await completePerformanceUpload(performanceId);

            setPendingPerformanceId(null);
            setStage("idle");

            onCreated(completedPerformance);
        } catch (error) {
            setError(
                error.message || "Unable to create performance."
            );

            setStage("idle");
        } finally {
            submittingRef.current = false;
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
                            <Typography color="text.secondary">
                                {nasheed.arabTitle}
                            </Typography>
                        )}
                    </Box>

                    <TextField
                        label="Performance title"
                        value={title}
                        onChange={(event) =>
                            setTitle(event.target.value)
                        }
                        required
                        fullWidth
                        disabled={fieldsDisabled}
                    />

                    <TextField
                        label="Performer"
                        value={performer}
                        onChange={(event) =>
                            setPerformer(event.target.value)
                        }
                        fullWidth
                        disabled={fieldsDisabled}
                    />

                    <TextField
                        label="Description"
                        value={description}
                        onChange={(event) =>
                            setDescription(event.target.value)
                        }
                        multiline
                        minRows={3}
                        fullWidth
                        disabled={fieldsDisabled}
                    />

                    <TextField
                        label="Original source URL"
                        placeholder="https://www.youtube.com/..."
                        value={originalUrl}
                        onChange={(event) =>
                            setOriginalUrl(event.target.value)
                        }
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

                            if (!fieldsDisabled) {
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
                                    onClick={() =>
                                        fileInputRef.current?.click()
                                    }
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
                                    onClick={() =>
                                        fileInputRef.current?.click()
                                    }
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

                    {error && (
                        <Alert severity="error">
                            {error}
                        </Alert>
                    )}

                    {awaitingCompletion && !busy && (
                        <Alert severity="info">
                            Your audio has already been uploaded.
                            Retry completion to finalize the
                            performance without uploading again.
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
                        : awaitingCompletion
                            ? "Retry completion"
                            : "Upload & Create"}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
