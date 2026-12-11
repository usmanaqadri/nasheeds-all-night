import React, { useEffect, useState } from "react";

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
} from "@mui/icons-material";

import {
    getMyPerformances,
    updatePerformance,
} from "../../utils/performanceApi";

import PerformanceEditor from "./PerformanceEditor";
import CreatePerformanceDialog from "./CreatePerformanceDialog";

export default function PerformanceManager({
    nasheed,
    open,
    onClose,
}) {
    const [performances, setPerformances] = useState([]);
    const [selected, setSelected] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [createOpen, setCreateOpen] = useState(false);
    const [publishingId, setPublishingId] = useState(null);
    const [publishMessage, setPublishMessage] = useState(null);

    useEffect(() => {
        if (!open || !nasheed?._id) return;

        let cancelled = false;
        setPublishMessage(null);
        setSelected(null);
        setCreateOpen(false);
        setPerformances([]);
        setLoading(true);
        setError(null);

        getMyPerformances(nasheed._id)
            .then((result) => {
                if (!cancelled) {
                    setPerformances(result || []);
                }
            })
            .catch((error) => {
                if (!cancelled) {
                    setError(error.message);
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [open, nasheed?._id]);

    const handleCreated = (created) => {
        setPerformances((previous) => [
            created,
            ...previous.filter(
                (performance) =>
                    performance._id !== created._id
            ),
        ]);

        setCreateOpen(false);
        setSelected(created);
    };


    const handleTogglePublish = async (performance) => {
        if (publishingId) return;

        setPublishMessage(null);

        const nextIsPublic = !performance.isPublic;

        if (nextIsPublic) {
            if (!nasheed?.isPublic) {
                setPublishMessage({
                    severity: "error",
                    text: "The nasheed must be public before publishing a performance.",
                });

                return;
            }

            if (
                !performance.cues?.length ||
                !Number.isInteger(performance.durationMs) ||
                performance.durationMs <= 0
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

        if (!confirmed) return;

        setPublishingId(performance._id);

        try {
            const updated = await updatePerformance(
                performance._id,
                {
                    isPublic: nextIsPublic,
                }
            );

            setPerformances((previous) =>
                previous.map((item) =>
                    item._id === performance._id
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
            setPublishMessage({
                severity: "error",
                text:
                    error.message ||
                    "Unable to update performance visibility.",
            });
        } finally {
            setPublishingId(null);
        }
    };


    const handleSaved = (saved) => {
        setPerformances((previous) =>
            previous.map((performance) =>
                performance._id === saved._id
                    ? saved
                    : performance
            )
        );

        setSelected(saved);
    };

    const confirmLeave = () => {
        if (
            selected &&
            !window.confirm(
                "Leave the timestamp editor? Unsaved changes will be lost."
            )
        ) {
            return false;
        }

        return true;
    };

    const handleClose = () => {
        if (createOpen) return;
        if (!confirmLeave()) return;

        setSelected(null);
        onClose();
    };

    return (
        <>
            <Dialog
                open={open}
                onClose={handleClose}
                fullScreen={Boolean(selected)}
                fullWidth
                maxWidth="md"
            >
                <DialogTitle>
                    {selected
                        ? "Performance Timestamp Editor"
                        : "Manage Performances"}
                </DialogTitle>

                <DialogContent dividers>
                    {loading ? (
                        <Box sx={{ textAlign: "center", p: 4 }}>
                            <CircularProgress />
                        </Box>
                    ) : error ? (
                        <Alert severity="error">{error}</Alert>
                    ) : selected ? (
                        <PerformanceEditor
                            key={selected._id}
                            nasheed={nasheed}
                            performance={selected}
                            onSaved={handleSaved}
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
                                        onClose={() => setPublishMessage(null)}
                                    >
                                        {publishMessage.text}
                                    </Alert>
                                )}
                                <Typography variant="h6">
                                    {nasheed?.engTitle}
                                </Typography>

                                <Button
                                    variant="contained"
                                    startIcon={<Add />}
                                    onClick={() => setCreateOpen(true)}
                                >
                                    Create Performance
                                </Button>
                            </Stack>

                            {!performances.length && (
                                <Alert severity="info">
                                    You have no performances for this nasheed.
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
                                                    performance.isPublic
                                                        ? <Public />
                                                        : <LockOutlined />
                                                }
                                                label={
                                                    performance.isPublic
                                                        ? "Published"
                                                        : "Draft"
                                                }
                                                color={
                                                    performance.isPublic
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
                                                disabled={Boolean(publishingId)}
                                                onClick={() => setSelected(performance)}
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
                                                disabled={Boolean(publishingId)}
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
                                                    : performance.isPublic
                                                        ? "Unpublish"
                                                        : "Publish"}
                                            </Button>
                                        </Stack>
                                    </Stack>
                                </Paper>
                            ))}

                        </Stack>
                    )}
                </DialogContent>

                <DialogActions>
                    {selected && (
                        <Button
                            onClick={() => {
                                if (confirmLeave()) setSelected(null);
                            }}
                        >
                            Back to performances
                        </Button>
                    )}

                    <Button onClick={handleClose}>Close</Button>
                </DialogActions>
            </Dialog>

            <CreatePerformanceDialog
                nasheed={nasheed}
                open={open && createOpen}
                onClose={() => setCreateOpen(false)}
                onCreated={handleCreated}
            />
        </>
    );
}