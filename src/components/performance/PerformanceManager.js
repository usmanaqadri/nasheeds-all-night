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
} from "@mui/material";

import { MusicNote, EditNote } from "@mui/icons-material";

import { getMyPerformances } from "../../utils/performanceApi";

import PerformanceEditor from "./PerformanceEditor";

export default function PerformanceManager({
    nasheed,
    open,
    onClose,
}) {
    const [performances, setPerformances] = useState([]);
    const [selected, setSelected] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    useEffect(() => {
        if (!open || !nasheed?._id) return;

        let cancelled = false;

        setSelected(null);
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
        if (!confirmLeave()) return;

        setSelected(null);
        onClose();
    };

    return (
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
                        <Typography variant="h6">
                            {nasheed?.engTitle}
                        </Typography>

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
                                <Stack
                                    direction="row"
                                    alignItems="center"
                                    spacing={2}
                                >
                                    <MusicNote color="primary" />

                                    <Box sx={{ flex: 1 }}>
                                        <Typography fontWeight={600}>
                                            {performance.performer ||
                                                performance.title}
                                        </Typography>

                                        <Typography color="text.secondary">
                                            {performance.cues?.length || 0} cues
                                            {" · "}
                                            {performance.isPublic ? "Published" : "Draft"}
                                        </Typography>
                                    </Box>

                                    <Button
                                        startIcon={<EditNote />}
                                        onClick={() => setSelected(performance)}
                                    >
                                        Edit timestamps
                                    </Button>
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
    );
}