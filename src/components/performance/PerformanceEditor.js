import React, {
    useState,
    useRef,
    useMemo,
    useEffect,
    useCallback,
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
} from "../../utils/performanceApi";
import PerformanceWaveform from "./PerformanceWaveform";
import CueLyricsDialog from "./CueLyricsDialog";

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

export default function PerformanceEditor({
    nasheed,
    performance,
    onSaved,
}) {
    const audioRef = useRef(null);
    const slideRefs = useRef({});

    const slides = useMemo(
        () => getNasheedSlides(nasheed),
        [nasheed]
    );

    const lineMap = useMemo(
        () => getNasheedLineMap(nasheed),
        [nasheed]
    );

    const [cues, setCues] = useState(
        () => performance.cues || []
    );

    const [selectedSlide, setSelectedSlide] = useState(0);

    const [selectedLineIds, setSelectedLineIds] = useState(
        () => slides[0]?.lines.map((line) => String(line._id)) || []
    );

    const [currentMs, setCurrentMs] = useState(0);
    const [durationMs, setDurationMs] = useState(0);
    const [isPlaying, setIsPlaying] = useState(false);
    const [playbackRate, setPlaybackRate] = useState(1);
    const [editingCue, setEditingCue] = useState(null);
    const [lyricsCueStartMs, setLyricsCueStartMs] = useState(null);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState(null);

    const lyricsCue = useMemo(
        () =>
            cues.find(
                (cue) => cue.startMs === lyricsCueStartMs
            ) || null,
        [cues, lyricsCueStartMs]
    );

    const audioUrl = getPerformanceAudioUrl(
        performance.source.key
    );

    const selectSlide = useCallback(
        (index) => {
            if (index < 0 || index >= slides.length) return;

            setSelectedSlide(index);

            setSelectedLineIds(
                slides[index].lines.map((line) => String(line._id))
            );
        },
        [slides]
    );

    useEffect(() => {
        slideRefs.current[selectedSlide]?.scrollIntoView({
            behavior: "smooth",
            block: "nearest",
        });
    }, [selectedSlide]);

    const toggleLine = (lineId) => {
        const id = String(lineId);

        setSelectedLineIds((previous) =>
            previous.includes(id)
                ? previous.filter((value) => value !== id)
                : [...previous, id]
        );
    };

    const togglePlayback = useCallback(async () => {
        const audio = audioRef.current;
        if (!audio) return;

        try {
            if (audio.paused) {
                await audio.play();
            } else {
                audio.pause();
            }
        } catch (error) {
            setMessage({
                type: "error",
                text: error.message,
            });
        }
    }, []);

    const seekTo = useCallback((ms) => {
        const audio = audioRef.current;

        if (!audio || !Number.isFinite(audio.duration)) return;

        const nextTime = Math.max(
            0,
            Math.min(ms / 1000, audio.duration)
        );

        audio.currentTime = nextTime;
        setCurrentMs(Math.round(nextTime * 1000));
    }, []);

    const seekBy = useCallback(
        (ms) => {
            if (!audioRef.current) return;

            seekTo(audioRef.current.currentTime * 1000 + ms);
        },
        [seekTo]
    );

    const changePlaybackRate = (rate) => {
        setPlaybackRate(rate);

        if (audioRef.current) {
            audioRef.current.playbackRate = rate;
        }
    };

    const captureCue = useCallback(
        (blank = false, advanceBy = 1) => {
            const audio = audioRef.current;

            if (!audio || !Number.isFinite(audio.duration)) return;

            // Read the actual audio clock, not the React state.
            const startMs = Math.round(audio.currentTime * 1000);

            if (startMs >= Math.round(audio.duration * 1000)) {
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

            setCues((previous) => {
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

            setEditingCue(null);
            setMessage(null);

            // Advance the selection after capturing a new cue.
            if (!blank && editingCue === null) {
                selectSlide(
                    Math.max(
                        0,
                        Math.min(
                            selectedSlide + advanceBy,
                            slides.length - 1
                        )
                    )
                );
            }
        },
        [
            cues,
            editingCue,
            selectedLineIds,
            selectedSlide,
            selectSlide,
            slides.length,
        ]
    );

    const openLyricsEditor = (cue) => {
        audioRef.current?.pause();
        setLyricsCueStartMs(cue.startMs);
    };

    const closeLyricsEditor = () => {
        setLyricsCueStartMs(null);
    };

    const applyLyricsOverrides = (startMs, lineOverrides) => {
        setCues((previous) =>
            previous.map((cue) =>
                cue.startMs === startMs
                    ? {
                        ...cue,
                        lineOverrides,
                    }
                    : cue
            )
        );

        setLyricsCueStartMs(null);
        setMessage(null);
    };

    const editCue = (cue) => {
        audioRef.current?.pause();

        seekTo(cue.startMs);
        setEditingCue(cue.startMs);

        const matchingSlide = slides.findIndex((slide) =>
            cue.lineIds.length > 0 &&
            cue.lineIds.every((id) =>
                slide.lines.some(
                    (line) => String(line._id) === String(id)
                )
            )
        );

        if (matchingSlide !== -1) {
            setSelectedSlide(matchingSlide);
        }

        setSelectedLineIds(cue.lineIds.map(String));
    };

    const removeCue = (startMs) => {
        setCues((previous) =>
            previous.filter((cue) => cue.startMs !== startMs)
        );

        if (editingCue === startMs) {
            setEditingCue(null);
        }
    };

    const moveCue = (oldStartMs, newStartMs) => {
        if (oldStartMs === newStartMs) return true;

        if (
            newStartMs < 0 ||
            newStartMs >= durationMs
        ) {
            return false;
        }

        const duplicate = cues.some(
            (cue) =>
                cue.startMs === newStartMs &&
                cue.startMs !== oldStartMs
        );

        if (duplicate) {
            setMessage({
                type: "error",
                text: "A cue already exists at this timestamp.",
            });

            return false;
        }

        setCues((previous) =>
            previous
                .map((cue) =>
                    cue.startMs === oldStartMs
                        ? {
                            ...cue,
                            startMs: newStartMs,
                        }
                        : cue
                )
                .sort((a, b) => a.startMs - b.startMs)
        );

        if (editingCue === oldStartMs) {
            setEditingCue(newStartMs);
        }

        setMessage(null);

        return true;
    };

    const saveCues = async () => {
        if (!durationMs) return;

        setSaving(true);
        setMessage(null);

        try {
            const saved = await updatePerformance(
                performance._id,
                {
                    durationMs,
                    cues: cues.map(({ startMs, lineIds, lineOverrides }) => ({
                        startMs,
                        lineIds,
                        ...(lineOverrides?.length
                            ? { lineOverrides }
                            : {}),
                    })),
                }
            );

            setMessage({
                type: "success",
                text: "Performance cues saved successfully.",
            });

            onSaved?.(saved);
        } catch (error) {
            setMessage({
                type: "error",
                text: error.message,
            });
        } finally {
            setSaving(false);
        }
    };

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (lyricsCueStartMs !== null) return;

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

            switch (event.code) {
                case "Space":
                    event.preventDefault();
                    if (!event.repeat) togglePlayback();
                    break;

                case "Enter":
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

        window.addEventListener("keydown", handleKeyDown);

        return () =>
            window.removeEventListener("keydown", handleKeyDown);
    }, [
        togglePlayback,
        captureCue,
        seekBy,
        selectSlide,
        selectedSlide,
        lyricsCueStartMs,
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
                    onClose={() => setMessage(null)}
                >
                    {message.text}
                </Alert>
            )}

            {/* Audio element */}
            <audio
                ref={audioRef}
                src={audioUrl}
                preload="metadata"
                onLoadedMetadata={(event) => {
                    const duration = event.currentTarget.duration;

                    if (Number.isFinite(duration)) {
                        setDurationMs(Math.round(duration * 1000));
                    }
                }}
                onTimeUpdate={(event) =>
                    setCurrentMs(
                        Math.round(event.currentTarget.currentTime * 1000)
                    )
                }
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onError={() =>
                    setMessage({
                        type: "error",
                        text: "Unable to load the recording.",
                    })
                }
            />

            {/* Playback controls */}
            <Paper variant="outlined" sx={{ p: 2 }}>
                <Stack spacing={1}>
                    <PerformanceWaveform
                        audioRef={audioRef}
                        audioUrl={audioUrl}
                        cues={cues}
                        onCueMove={moveCue}
                    />
                    <Stack
                        direction="row"
                        spacing={2}
                        alignItems="center"
                    >
                        <IconButton
                            aria-label={isPlaying ? "Pause" : "Play"}
                            onClick={togglePlayback}
                            disabled={!durationMs}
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
                            min={0}
                            max={durationMs || 1}
                            step={10}
                            value={Math.min(currentMs, durationMs || 1)}
                            disabled={!durationMs}
                            onChange={(_, value) => seekTo(value)}
                        />

                        <Typography sx={{ whiteSpace: "nowrap" }}>
                            {formatTime(durationMs)}
                        </Typography>

                        <TextField
                            select
                            size="small"
                            value={playbackRate}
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
                        <Button onClick={() => seekBy(-5000)}>
                            −5s
                        </Button>

                        <Button onClick={() => seekBy(-100)}>
                            −100ms
                        </Button>

                        <Button onClick={() => seekBy(-10)}>
                            −10ms
                        </Button>

                        <Button onClick={() => seekBy(10)}>
                            +10ms
                        </Button>

                        <Button onClick={() => seekBy(100)}>
                            +100ms
                        </Button>

                        <Button onClick={() => seekBy(5000)}>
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
                                    variant="outlined"
                                    sx={{
                                        p: 2,
                                        cursor: "pointer",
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
                                                control={
                                                    <Checkbox
                                                        checked={
                                                            selectedSlide === index &&
                                                            selectedLineIds.includes(
                                                                String(line._id)
                                                            )
                                                        }
                                                        onChange={() => {
                                                            if (selectedSlide !== index) {
                                                                setSelectedSlide(index);
                                                                setSelectedLineIds([
                                                                    String(line._id),
                                                                ]);
                                                            } else {
                                                                toggleLine(line._id);
                                                            }
                                                        }}
                                                    />
                                                }
                                                label={
                                                    <Typography
                                                        dir="rtl"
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
                                            onClick={() => seekTo(cue.startMs)}
                                        >
                                            {formatTime(cue.startMs)}
                                        </Button>

                                        <Stack direction="row">
                                            <Button
                                                size="small"
                                                onClick={() => editCue(cue)}
                                            >
                                                Edit
                                            </Button>

                                            {cue.lineIds.length > 0 && (
                                                <Button
                                                    size="small"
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
                    disabled={!durationMs || !selectedLineIds.length}
                    onClick={() => captureCue()}
                >
                    {editingCue !== null ? "Update cue" : "Capture timestamp"}
                    {" · "}
                    {formatTime(currentMs)}
                </Button>

                <Button
                    variant="outlined"
                    disabled={!durationMs}
                    onClick={() => captureCue(true)}
                >
                    Blank cue
                </Button>

                {editingCue !== null && (
                    <Button onClick={() => setEditingCue(null)}>
                        Cancel edit
                    </Button>
                )}
            </Stack>

            <Typography color="text.secondary" textAlign="center">
                Space: Play/Pause · Enter: Capture ·
                ↑ ↓: Select slide · ← →: Seek 5s ·
                Shift + ← →: Seek 0.1s
            </Typography>

            <Button
                variant="contained"
                color="success"
                disabled={saving || !durationMs}
                onClick={saveCues}
            >
                {saving ? "Saving..." : `Save ${cues.length} cues`}
            </Button>

            <CueLyricsDialog
                open={lyricsCueStartMs !== null && Boolean(lyricsCue)}
                cue={lyricsCue}
                lineMap={lineMap}
                onClose={closeLyricsEditor}
                onApply={applyLyricsOverrides}
            />
        </Stack>
    );
}