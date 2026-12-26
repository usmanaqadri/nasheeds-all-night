import React, {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from "react";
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
    disabled = false,
    canInteract,
    interactionGeneration,
    isInteractionGenerationCurrent,
}) {
    const containerRef = useRef(null);
    const timelineRef = useRef(null);
    const wavesurferRef = useRef(null);
    const regionsRef = useRef(null);
    const regionBindingsRef = useRef(new WeakMap());
    const seekGestureRef = useRef(null);
    const currentSourceRef = useRef({
        audioRef,
        audioUrl,
    });

    const readyInstanceRef = useRef(null);

    const currentCuesRef = useRef(cues);
    const interactionGenerationRef = useRef(
        interactionGeneration
    );
    const isInteractionGenerationCurrentRef = useRef(
        isInteractionGenerationCurrent
    );
    const onCueMoveRef = useRef(onCueMove);
    const disabledRef = useRef(disabled);
    const canInteractRef = useRef(canInteract);
    const [readySource, setReadySource] = useState(null);

    const ready =
        readySource !== null &&
        readySource.audioUrl === audioUrl &&
        readySource.audioRef === audioRef;
    const [zoom, setZoom] = useState(0);
    const [error, setError] = useState(null);

    useLayoutEffect(() => {
        onCueMoveRef.current = onCueMove;
        disabledRef.current = disabled;
        canInteractRef.current = canInteract;
        currentCuesRef.current = cues;
        interactionGenerationRef.current = interactionGeneration;
        isInteractionGenerationCurrentRef.current = isInteractionGenerationCurrent;
        currentSourceRef.current = {
            audioRef,
            audioUrl,
        };
    }, [
        onCueMove,
        disabled,
        canInteract,
        cues,
        interactionGeneration,
        isInteractionGenerationCurrent,
        audioRef,
        audioUrl
    ]);

    const interactionAllowedRef = useRef(() => {
        return (
            !disabledRef.current &&
            canInteractRef.current?.() === true
        );
    });

    const generationInteractionAllowedRef = useRef(
        (generation) => {
            return (
                interactionAllowedRef.current() &&
                generation === interactionGenerationRef.current &&
                isInteractionGenerationCurrentRef.current?.(
                    generation
                ) === true
            );
        }
    );

    useEffect(() => {
        const audio = audioRef.current;

        if (!audio || !containerRef.current) return;

        setReadySource(null);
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
            // Seeking is handled by generation-bound pointer listeners.
            interact: false,
            dragToSeek: false,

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
            ],
        });
        wavesurferRef.current = wavesurfer;
        regionsRef.current = regions;
        const ownsCurrentSource = () => {
            const source = currentSourceRef.current;

            return (
                wavesurferRef.current === wavesurfer &&
                source.audioRef === audioRef &&
                source.audioUrl === audioUrl &&
                audioRef.current === audio
            );
        };

        const ownsReadySource = () => {
            return (
                ownsCurrentSource() &&
                readyInstanceRef.current === wavesurfer
            );
        };

        const container = containerRef.current;

        const wrapper = wavesurfer.getWrapper();

        const ownsSeekGesture = (gesture) => {
            return (
                gesture !== null &&
                seekGestureRef.current === gesture &&
                gesture.wavesurfer === wavesurfer &&
                ownsReadySource()
            );
        };

        const cancelSeekGesture = () => {
            const gesture = seekGestureRef.current;

            if (gesture?.wavesurfer === wavesurfer) {
                seekGestureRef.current = null;
            }
        };

        const seekFromPointer = (event, gesture) => {
            if (
                !ownsSeekGesture(gesture) ||
                event.pointerId !== gesture.pointerId ||
                !generationInteractionAllowedRef.current(
                    gesture.generation
                )
            ) {
                return false;
            }

            const duration = wavesurfer.getDuration();
            const bounds = wrapper.getBoundingClientRect();

            if (
                !Number.isFinite(duration) ||
                duration <= 0 ||
                !Number.isFinite(bounds.width) ||
                bounds.width <= 0 ||
                !Number.isFinite(event.clientX)
            ) {
                return false;
            }

            const position = Math.max(
                0,
                Math.min(
                    1,
                    (event.clientX - bounds.left) /
                    bounds.width
                )
            );

            // Revalidate immediately before the side effect.
            if (
                !ownsSeekGesture(gesture) ||
                !generationInteractionAllowedRef.current(
                    gesture.generation
                )
            ) {
                return false;
            }

            wavesurfer.seekTo(position);

            return true;
        };

        const originatesFromRegion = (event) => {
            const path = event.composedPath();

            return regions.getRegions().some((region) => {
                return (
                    region.element &&
                    path.includes(region.element)
                );
            });
        };

        const handleSeekPointerDown = (event) => {
            if (
                !ownsReadySource() ||
                !event.isPrimary ||
                event.button !== 0 ||
                seekGestureRef.current !== null ||
                !event.composedPath().includes(wrapper) ||
                originatesFromRegion(event)
            ) {
                return;
            }

            const generation =
                interactionGenerationRef.current;

            if (
                !generationInteractionAllowedRef.current(
                    generation
                )
            ) {
                return;
            }

            const gesture = Object.freeze({
                wavesurfer,
                pointerId: event.pointerId,
                generation,
            });

            seekGestureRef.current = gesture;

            if (!seekFromPointer(event, gesture)) {
                cancelSeekGesture();

                return;
            }

            if (event.cancelable) {
                event.preventDefault();
            }
        };

        const handleSeekPointerMove = (event) => {
            const gesture = seekGestureRef.current;

            if (
                !ownsSeekGesture(gesture) ||
                event.pointerId !== gesture.pointerId
            ) {
                return;
            }

            if (
                !generationInteractionAllowedRef.current(
                    gesture.generation
                ) ||
                (event.pointerType === "mouse" &&
                    (event.buttons & 1) === 0)
            ) {
                cancelSeekGesture();

                return;
            }

            if (!seekFromPointer(event, gesture)) {
                cancelSeekGesture();

                return;
            }

            if (event.cancelable) {
                event.preventDefault();
            }
        };

        const handleSeekPointerEnd = (event) => {
            const gesture = seekGestureRef.current;

            if (
                ownsSeekGesture(gesture) &&
                event.pointerId === gesture.pointerId
            ) {
                cancelSeekGesture();
            }
        };

        const protectedEvents = [
            "pointerdown",
            "pointermove",
            "click",
            "dblclick",
            "wheel",
            "touchstart",
            "touchmove",
        ];

        const blockDisabledInteraction = (event) => {
            if (
                ownsReadySource() &&
                interactionAllowedRef.current()
            ) {
                return;
            }

            if (event.cancelable) {
                event.preventDefault();
            }

            event.stopImmediatePropagation();
        };

        protectedEvents.forEach((eventName) => {
            container.addEventListener(
                eventName,
                blockDisabledInteraction,
                {
                    capture: true,
                    passive: false,
                }
            );
        });

        const pointerListenerOptions = {
            capture: true,
            passive: false,
        };

        container.addEventListener(
            "pointerdown",
            handleSeekPointerDown,
            pointerListenerOptions
        );

        document.addEventListener(
            "pointermove",
            handleSeekPointerMove,
            pointerListenerOptions
        );

        document.addEventListener(
            "pointerup",
            handleSeekPointerEnd,
            true
        );

        document.addEventListener(
            "pointercancel",
            handleSeekPointerEnd,
            true
        );

        window.addEventListener(
            "blur",
            cancelSeekGesture
        );

        wavesurfer.on("ready", () => {
            if (!ownsCurrentSource()) {
                return;
            }

            readyInstanceRef.current = wavesurfer;

            setReadySource(
                Object.freeze({
                    wavesurfer,
                    audioRef,
                    audioUrl,
                })
            );
        });

        wavesurfer.on("zoom", (minPxPerSec) => {
            if (!ownsReadySource()) {
                return;
            }

            setZoom(minPxPerSec);
        });

        wavesurfer.on("error", () => {
            if (!ownsCurrentSource()) {
                return;
            }

            readyInstanceRef.current = null;

            cancelSeekGesture();

            setReadySource(null);
            setError("Unable to load waveform.");
        });

        const handleRegionInteraction = (region, action) => {
            if (
                regionsRef.current !== regions ||
                !ownsReadySource()
            ) {
                return;
            }

            const binding = regionBindingsRef.current.get(region);

            if (
                !binding ||
                !regions.getRegions().includes(region)
            ) {
                return;
            }

            const {
                cue,
                cueCollection,
                startMs: oldStartMs,
                interactionGeneration: originatingGeneration,
            } = binding;

            const restorePosition = () => {
                region.setOptions({
                    start: oldStartMs / 1000,
                    end: oldStartMs / 1000,
                });
            };

            if (
                !generationInteractionAllowedRef.current(
                    originatingGeneration
                ) ||
                cueCollection !== currentCuesRef.current ||
                !currentCuesRef.current.includes(cue) ||
                cue.startMs !== oldStartMs
            ) {
                if (action === "move") restorePosition();

                return;
            }

            if (action === "seek") {
                wavesurfer.setTime(oldStartMs / 1000);
                return;
            }

            const newStartMs = Math.round(
                region.start * 1000
            );

            if (
                !Number.isSafeInteger(newStartMs) ||
                newStartMs < 0
            ) {
                restorePosition();

                return;
            }

            const accepted = onCueMoveRef.current?.(
                oldStartMs,
                newStartMs,
                cue,
                cueCollection
            );

            if (accepted !== true) {
                restorePosition();
            }
        };

        regions.on("region-clicked", (region) => {
            handleRegionInteraction(region, "seek");
        });

        regions.on("region-updated", (region) => {
            handleRegionInteraction(region, "move");
        });

        return () => {
            cancelSeekGesture();

            container.removeEventListener(
                "pointerdown",
                handleSeekPointerDown,
                true
            );

            document.removeEventListener(
                "pointermove",
                handleSeekPointerMove,
                true
            );

            document.removeEventListener(
                "pointerup",
                handleSeekPointerEnd,
                true
            );

            document.removeEventListener(
                "pointercancel",
                handleSeekPointerEnd,
                true
            );

            window.removeEventListener(
                "blur",
                cancelSeekGesture
            );

            protectedEvents.forEach((eventName) => {
                container.removeEventListener(
                    eventName,
                    blockDisabledInteraction,
                    true
                );
            });

            regionBindingsRef.current = new WeakMap();
            if (readyInstanceRef.current === wavesurfer) {
                readyInstanceRef.current = null;
            }

            if (wavesurferRef.current === wavesurfer) {
                wavesurferRef.current = null;
            }

            if (regionsRef.current === regions) {
                regionsRef.current = null;
            }

            wavesurfer.destroy();
        };
    }, [audioRef, audioUrl]);

    // Reset native zoom gesture state across interaction generations.
    useLayoutEffect(() => {
        const wavesurfer = wavesurferRef.current;

        if (
            !ready ||
            !wavesurfer ||
            readySource?.wavesurfer !== wavesurfer ||
            readyInstanceRef.current !== wavesurfer ||
            !generationInteractionAllowedRef.current(
                interactionGeneration
            )
        ) {
            return;
        }

        const zoomPlugin = wavesurfer.registerPlugin(
            ZoomPlugin.create({
                scale: 0.5,
                maxZoom: 2000,
            })
        );

        return () => {
            if (
                wavesurfer
                    .getActivePlugins()
                    .includes(zoomPlugin)
            ) {
                zoomPlugin.destroy();
            }
        };
    }, [
        ready,
        readySource,
        disabled,
        interactionGeneration,
    ]);

    useLayoutEffect(() => {
        const wavesurfer = wavesurferRef.current;
        const regions = regionsRef.current;

        if (!wavesurfer || !regions) {
            return;
        }

        const allowed =
            interactionAllowedRef.current();

        const gesture = seekGestureRef.current;

        if (
            gesture !== null &&
            (
                gesture.wavesurfer !== wavesurfer ||
                !generationInteractionAllowedRef.current(
                    gesture.generation
                )
            )
        ) {
            seekGestureRef.current = null;
        }

        regions.getRegions().forEach((region) => {
            if (!allowed) {
                const binding = regionBindingsRef.current.get(region);

                const startMs = binding?.startMs;

                if (Number.isFinite(startMs)) {
                    region.setOptions({
                        start: startMs / 1000,
                        end: startMs / 1000,
                        drag: false,
                    });

                    return;
                }
            }

            region.setOptions({
                drag: allowed,
            });
        });
    }, [
        disabled,
        ready,
        canInteract,
        interactionGeneration,
    ]);

    // Render existing cues as waveform markers.
    useLayoutEffect(() => {
        if (
            !ready ||
            !regionsRef.current ||
            readySource?.wavesurfer !== wavesurferRef.current
        ) {
            return;
        }

        const regions = regionsRef.current;

        const bindings = new WeakMap();

        // Invalidate previous bindings before removing regions.
        regionBindingsRef.current = bindings;

        regions.clearRegions();

        cues.forEach((cue, index) => {
            const region = regions.addRegion({
                id: `cue-${cue.startMs}`,

                start: cue.startMs / 1000,

                end: cue.startMs / 1000,

                content: `${index + 1}`,

                color: "#34d399",

                drag: interactionAllowedRef.current(),

                resize: false,
            });

            bindings.set(
                region,
                Object.freeze({
                    cue,
                    cueCollection: cues,
                    startMs: cue.startMs,
                    interactionGeneration,
                })
            );
        });

        return () => {
            if (regionBindingsRef.current === bindings) {
                regionBindingsRef.current = new WeakMap();
            }
        };
    }, [ready, readySource, cues, interactionGeneration]);

    const handleZoom = (_, value) => {
        if (
            !generationInteractionAllowedRef.current(
                interactionGeneration
            )
        ) {
            return;
        }

        const wavesurfer = wavesurferRef.current;

        if (
            !ready ||
            !wavesurfer ||
            readySource?.wavesurfer !== wavesurfer ||
            readyInstanceRef.current !== wavesurfer ||
            !Number.isFinite(value) ||
            value < 0 ||
            value > 2000
        ) {
            return;
        }

        wavesurfer.zoom(value);

        setZoom(value);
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
                    aria-disabled={disabled}
                    sx={{
                        minHeight: 110,
                        pointerEvents: disabled
                            ? "none"
                            : "auto",
                    }}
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
                    key={interactionGeneration}
                    aria-label="Waveform zoom"
                    min={0}
                    max={2000}
                    step={5}
                    value={zoom}
                    onChange={handleZoom}
                    disabled={!ready || disabled}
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
                {disabled
                    ? "Waveform interactions are temporarily disabled."
                    : "Click or drag the waveform to seek. Click a green marker to jump to its cue or drag it to adjust the timestamp."}
            </Typography>
        </Stack>
    );
}