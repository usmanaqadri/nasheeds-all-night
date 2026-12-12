
import React, { useEffect, useState } from "react";

import {
    Box,
    Button,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    Typography,
    TextField,
    Paper,
    Stack,
    Chip,
} from "@mui/material";

const LYRIC_FIELDS = [
    { key: "arab", label: "Arabic / Urdu", dir: "rtl" },
    { key: "rom", label: "Romanization", dir: "ltr" },
    { key: "eng", label: "English translation", dir: "ltr" },
];

export default function CueLyricsDialog({
    open,
    cue,
    lineMap,
    onClose,
    onApply,
}) {
    const [drafts, setDrafts] = useState({});

    useEffect(() => {
        if (!open || !cue) return;

        const initial = {};

        for (const id of cue.lineIds || []) {
            const lineId = String(id);
            const original = lineMap.get(lineId);

            if (!original) continue;

            const override = (cue.lineOverrides || []).find(
                (item) => String(item.lineId) === lineId
            );

            initial[lineId] = {};

            for (const { key } of LYRIC_FIELDS) {
                initial[lineId][key] =
                    override?.[key] ??
                    original[key] ??
                    "";
            }
        }

        setDrafts(initial);
    }, [open, cue, lineMap]);

    const updateField = (lineId, field, value) => {
        setDrafts((previous) => ({
            ...previous,
            [lineId]: {
                ...previous[lineId],
                [field]: value,
            },
        }));
    };

    const resetLine = (lineId) => {
        const original = lineMap.get(lineId);

        if (!original) return;

        setDrafts((previous) => ({
            ...previous,
            [lineId]: {
                arab: original.arab ?? "",
                rom: original.rom ?? "",
                eng: original.eng ?? "",
            },
        }));
    };

    const resetAll = () => {
        const restored = {};

        for (const id of cue?.lineIds || []) {
            const lineId = String(id);
            const original = lineMap.get(lineId);

            if (!original) continue;

            restored[lineId] = {
                arab: original.arab ?? "",
                rom: original.rom ?? "",
                eng: original.eng ?? "",
            };
        }

        setDrafts(restored);
    };

    const buildOverrides = () => {
        const overrides = [];

        const lineIds = [
            ...new Set((cue?.lineIds || []).map(String)),
        ];

        for (const lineId of lineIds) {
            const original = lineMap.get(lineId);
            const draft = drafts[lineId];

            if (!original || !draft) continue;

            const override = { lineId };

            for (const { key } of LYRIC_FIELDS) {
                const originalValue = original[key] ?? "";
                const draftValue = draft[key] ?? originalValue;

                if (draftValue !== originalValue) {
                    override[key] = draftValue;
                }
            }

            // Only store fields that differ from the original.
            if (Object.keys(override).length > 1) {
                overrides.push(override);
            }
        }

        return overrides;
    };

    const handleApply = () => {
        if (!cue) return;

        onApply(cue.startMs, buildOverrides());
    };

    return (
        <Dialog
            open={open}
            onClose={onClose}
            fullWidth
            maxWidth="md"
        >
            <DialogTitle>
                Edit performance lyrics
            </DialogTitle>

            <DialogContent dividers>
                <Stack spacing={3}>
                    <Typography color="text.secondary">
                        These changes apply only to this
                        occurrence in this performance.
                        The original nasheed lyrics will
                        not be modified.
                    </Typography>

                    {(cue?.lineIds || []).map((id, index) => {
                        const lineId = String(id);
                        const original = lineMap.get(lineId);
                        const draft = drafts[lineId];

                        if (!original || !draft) return null;

                        const isModified = LYRIC_FIELDS.some(
                            ({ key }) =>
                                draft[key] !== (original[key] ?? "")
                        );

                        return (
                            <Paper
                                key={`${lineId}-${index}`}
                                variant="outlined"
                                sx={{ p: 2 }}
                            >
                                <Stack spacing={2}>
                                    <Stack
                                        direction="row"
                                        alignItems="center"
                                        justifyContent="space-between"
                                    >
                                        <Stack
                                            direction="row"
                                            spacing={1}
                                            alignItems="center"
                                        >
                                            <Typography variant="h6">
                                                Line {index + 1}
                                            </Typography>

                                            {isModified && (
                                                <Chip
                                                    label="Modified"
                                                    color="warning"
                                                    size="small"
                                                />
                                            )}
                                        </Stack>

                                        <Button
                                            size="small"
                                            disabled={!isModified}
                                            onClick={() => resetLine(lineId)}
                                        >
                                            Restore line
                                        </Button>
                                    </Stack>

                                    {LYRIC_FIELDS.map(
                                        ({ key, label, dir }) => {
                                            const originalValue =
                                                original[key] ?? "";

                                            const changed =
                                                draft[key] !== originalValue;

                                            return (
                                                <Box key={key}>
                                                    <Typography
                                                        variant="caption"
                                                        color="text.secondary"
                                                    >
                                                        Original {label}
                                                    </Typography>

                                                    <Typography
                                                        dir={dir}
                                                        sx={{
                                                            p: 1,
                                                            mb: 1,
                                                            bgcolor: "action.hover",
                                                            borderRadius: 1,
                                                            whiteSpace: "pre-wrap",
                                                        }}
                                                    >
                                                        {originalValue || "—"}
                                                    </Typography>

                                                    <TextField
                                                        label={label}
                                                        value={draft[key]}
                                                        onChange={(event) =>
                                                            updateField(
                                                                lineId,
                                                                key,
                                                                event.target.value
                                                            )
                                                        }
                                                        fullWidth
                                                        multiline
                                                        minRows={2}
                                                        color={
                                                            changed
                                                                ? "warning"
                                                                : "primary"
                                                        }
                                                        inputProps={{
                                                            dir,
                                                            style: {
                                                                fontSize:
                                                                    key === "arab"
                                                                        ? "1.6rem"
                                                                        : "1.3rem",
                                                                fontFamily:
                                                                    key === "arab"
                                                                        ? original.language === "ur"
                                                                            ? "'Noto Nastaliq Urdu', serif"
                                                                            : "'Amiri', serif"
                                                                        : undefined,
                                                            },
                                                        }}
                                                    />

                                                    {changed && (
                                                        <Button
                                                            size="small"
                                                            onClick={() =>
                                                                updateField(
                                                                    lineId,
                                                                    key,
                                                                    originalValue
                                                                )
                                                            }
                                                        >
                                                            Restore original
                                                        </Button>
                                                    )}
                                                </Box>
                                            );
                                        }
                                    )}
                                </Stack>
                            </Paper>
                        );
                    })}
                </Stack>
            </DialogContent>

            <DialogActions>
                <Button onClick={resetAll} color="inherit">
                    Reset all
                </Button>

                <Box sx={{ flex: 1 }} />

                <Button onClick={onClose}>
                    Cancel
                </Button>

                <Button
                    variant="contained"
                    onClick={handleApply}
                >
                    Apply changes
                </Button>
            </DialogActions>
        </Dialog>
    );
}
