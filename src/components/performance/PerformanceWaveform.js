import React, { useEffect, useRef, useState } from "react";
import ZoomPlugin from "wavesurfer.js/dist/plugins/zoom.esm.js";

import {
    Box,
    Stack,
    Typography,
    Slider,
    Alert,
    CircularProgress,
} from "@mui/material";

import WaveSurfer from "wavesurfer.js";
import RegionsPlugin from "wavesurfer.js/dist/plugins/regions.esm.js";
import TimelinePlugin from "wavesurfer.js/dist/plugins/timeline.esm.js";

export default function PerformanceWaveform({
    audioRef,
    audioUrl,
    cues,
    onCueMove,
}) {
    const containerRef = useRef(null);
    const timelineRef = useRef(null);
    const wavesurferRef = useRef(null);
    const regionsRef = useRef(null);
    const onCueMoveRef = useRef(onCueMove);

    const [ready, setReady] = useState(false);
    const [zoom, setZoom] = useState(0);
    const [error, setError] = useState(null);

    useEffect(() => {
        onCueMoveRef.current = onCueMove;
    }, [onCueMove]);

    useEffect(() => {
        const audio = audioRef.current;

        if (!audio || !containerRef.current) return;

        setReady(false);
        setError(null);
        setZoom(0);

        const regions = RegionsPlugin.create();

        const wavesurfer = WaveSurfer.create({
            container: containerRef.current,

            // Share the existing audio element.
            media: audio,

            waveColor: "#64748b",
            progressColor: "#d4b76e",
            cursorColor: "#ffffff",
            cursorWidth: 2,

            height: 110,
            barWidth: 2,
            barGap: 1,
            barRadius: 2,

            normalize: true,
            interact: true,
            dragToSeek: true,

            autoScroll: true,
            autoCenter: true,
            minPxPerSec: 0,

            plugins: [
                regions,

                TimelinePlugin.create({
                    container: timelineRef.current,
                    height: 24,
                    style: {
                        fontSize: "11px",
                        color: "#cbd5e1",
                    },
                }),

                ZoomPlugin.create({
                    scale: 0.5,
                    maxZoom: 2000,
                }),
            ],
        });

        wavesurferRef.current = wavesurfer;
        regionsRef.current = regions;

        wavesurfer.on("ready", () => {
            setReady(true);
        });

        wavesurfer.on("zoom", (minPxPerSec) => {
            setZoom(minPxPerSec);
        });

        wavesurfer.on("error", (err) => {
            setError(err.message || "Unable to load waveform.");
        });

        regions.on("region-updated", (region) => {
            const oldStartMs = Number(
                region.id.replace("cue-", "")
            );

            const newStartMs = Math.round(region.start * 1000);

            const accepted = onCueMoveRef.current?.(
                oldStartMs,
                newStartMs
            );

            if (accepted === false) {
                region.setOptions({
                    start: oldStartMs / 1000,
                    end: oldStartMs / 1000,
                });
            }
        });

        return () => {
            wavesurfer.destroy();
            wavesurferRef.current = null;
            regionsRef.current = null;
        };
    }, [audioRef, audioUrl]);

    // Render existing cues as waveform markers.
    useEffect(() => {
        if (!ready || !regionsRef.current) return;

        const regions = regionsRef.current;

        regions.clearRegions();

        cues.forEach((cue, index) => {
            regions.addRegion({
                id: `cue-${cue.startMs}`,
                start: cue.startMs / 1000,
                end: cue.startMs / 1000,

                content: `${index + 1}`,
                color: "#34d399",

                drag: true,
                resize: false,
            });
        });
    }, [ready, cues]);

    const handleZoom = (_, value) => {
        setZoom(value);

        if (ready && wavesurferRef.current) {
            wavesurferRef.current.zoom(value);
        }
    };

    return (
        <Stack spacing={1.5}>
            <Box
                sx={{
                    bgcolor: "#111827",
                    borderRadius: 2,
                    p: 2,
                    minWidth: 0,
                    position: "relative",
                }}
            >
                {!ready && !error && (
                    <Stack
                        direction="row"
                        alignItems="center"
                        spacing={1}
                        sx={{ color: "#cbd5e1", mb: 1 }}
                    >
                        <CircularProgress size={16} />

                        <Typography variant="body2">
                            Generating waveform...
                        </Typography>
                    </Stack>
                )}

                <Box
                    ref={containerRef}
                    sx={{ minHeight: 110 }}
                />

                <Box ref={timelineRef} />
            </Box>

            {error && (
                <Alert severity="warning">
                    {error}
                </Alert>
            )}

            <Stack
                direction="row"
                spacing={2}
                alignItems="center"
            >
                <Typography variant="body2">
                    Zoom
                </Typography>

                <Slider
                    min={0}
                    max={2000}
                    step={5}
                    value={zoom}
                    onChange={handleZoom}
                    disabled={!ready}
                />

                <Typography
                    variant="body2"
                    sx={{ minWidth: 85 }}
                >
                    {zoom === 0 ? "Fit audio" : `${zoom} px/s`}
                </Typography>
            </Stack>

            <Typography
                variant="caption"
                color="text.secondary"
            >
                Click or drag the waveform to seek.
                Drag green markers to adjust existing cues.
            </Typography>
        </Stack>
    );
}