import { useState, useEffect, useRef, useCallback } from "react";
import { baseURL } from "../utils/constants";

const MEDIA_BASE_URL = "https://dhikrpedia.com";

const getAudioUrl = (key) =>
    `${MEDIA_BASE_URL}/${key
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;

export default function usePerformance({
    nasheedId,
    enabled,
    token,
}) {
    const audioRef = useRef(null);
    const introTimerRef = useRef(null);
    const isIntroPendingRef = useRef(false);
    const isIntroSelectedRef = useRef(false);

    const [performance, setPerformance] = useState(null);
    const [performances, setPerformances] = useState([]);
    const [selectedPerformanceId, setSelectedPerformanceId] = useState(null);
    const [loadingPerformance, setLoadingPerformance] = useState(false);
    const [isActive, setIsActive] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [activeCueIndex, setActiveCueIndex] = useState(-1);
    const [error, setError] = useState(null);

    // Fetch available performances when the modal opens.

    useEffect(() => {
        setPerformance(null);
        setPerformances([]);
        setSelectedPerformanceId(null);
        setLoadingPerformance(false);
        setError(null);

        if (!enabled || !nasheedId) return;

        const controller = new AbortController();

        const fetchPerformances = async () => {
            try {
                const query =
                    `nasheedId=${encodeURIComponent(nasheedId)}`;

                const response = await fetch(
                    `${baseURL}/performance?${query}`,
                    { signal: controller.signal }
                );

                if (!response.ok) {
                    throw new Error(
                        "Failed to fetch performances"
                    );
                }

                const result = await response.json();

                const available = new Map();

                for (const item of result.performances || []) {
                    available.set(item._id, item);
                }

                // Include the creator's own draft performances.
                if (token) {
                    try {
                        const mineResponse = await fetch(
                            `${baseURL}/performance/mine?${query}`,
                            {
                                headers: {
                                    Authorization: `Bearer ${token}`,
                                },
                                signal: controller.signal,
                            }
                        );

                        if (mineResponse.ok) {
                            const mineResult =
                                await mineResponse.json();

                            for (
                                const item of
                                mineResult.performances || []
                            ) {
                                if (!available.has(item._id)) {
                                    available.set(item._id, item);
                                }
                            }
                        }
                    } catch (err) {
                        if (controller.signal.aborted) return;

                        console.warn(
                            "Unable to load draft performances",
                            err
                        );
                    }
                }

                if (controller.signal.aborted) return;

                const list = Array.from(available.values()).sort((a, b) => {
                    const filenameA = a.source.key.split("/").pop();
                    const filenameB = b.source.key.split("/").pop();

                    return filenameA.localeCompare(filenameB, undefined, {
                        numeric: true,
                        sensitivity: "base",
                    });
                });

                setPerformances(list);

                const initial =
                    list.find((item) => item.isPublic) ||
                    list[0];

                setSelectedPerformanceId(
                    initial?._id || null
                );
            } catch (err) {
                if (!controller.signal.aborted) {
                    setError(err.message);
                }
            }
        };

        fetchPerformances();

        return () => controller.abort();
    }, [enabled, nasheedId, token]);


    useEffect(() => {
        setPerformance(null);
        setError(null);
        setLoadingPerformance(false);

        if (!enabled || !selectedPerformanceId) return;

        const selected = performances.find(
            (item) =>
                item._id === selectedPerformanceId &&
                String(item.nasheedId) === String(nasheedId)
        );

        if (!selected) return;

        const controller = new AbortController();

        const loadPerformance = async () => {
            setLoadingPerformance(true);

            try {
                let loaded = selected;

                // Public list responses exclude cues.
                if (selected.isPublic) {
                    const response = await fetch(
                        `${baseURL}/performance/${selected._id}`,
                        { signal: controller.signal }
                    );

                    if (!response.ok) {
                        throw new Error(
                            "Failed to load performance"
                        );
                    }

                    const result = await response.json();

                    loaded = result.foundPerformance;
                }

                if (!controller.signal.aborted) {
                    setPerformance(loaded);
                }
            } catch (err) {
                if (!controller.signal.aborted) {
                    setError(err.message);
                }
            } finally {
                if (!controller.signal.aborted) {
                    setLoadingPerformance(false);
                }
            }
        };

        loadPerformance();

        return () => controller.abort();
    }, [
        enabled,
        nasheedId,
        selectedPerformanceId,
        performances,
    ]);



    // Manage the audio element and its lifecycle.
    useEffect(() => {
        if (!enabled || !performance?.source?.key) return;

        const audio = new Audio();

        audio.preload = "none";
        audio.src = getAudioUrl(performance.source.key);

        audioRef.current = audio;

        const cues = performance.cues || [];

        const syncCue = () => {
            if (
                isIntroPendingRef.current ||
                isIntroSelectedRef.current
            ) return;

            if (audio.ended || audio.currentTime >= audio.duration) {
                setActiveCueIndex(cues.length);
                return;
            }
            const timeMs = audio.currentTime * 1000;

            let index = -1;

            for (let i = 0; i < cues.length; i++) {
                if (cues[i].startMs > timeMs) break;
                index = i;
            }

            setActiveCueIndex(index);
        };

        const handlePlaying = () => {
            setIsPlaying(true);
            syncCue();
        };
        const handlePause = () => {
            if (isIntroPendingRef.current) return;

            setIsPlaying(false);
        };

        const handleEnded = () => {
            setIsPlaying(false);
            setActiveCueIndex(cues.length);
        };

        const handleError = () => {
            setIsPlaying(false);
            setError("Unable to play this recording");
        };

        audio.addEventListener("timeupdate", syncCue);
        audio.addEventListener("seeked", syncCue);
        audio.addEventListener("playing", handlePlaying);
        audio.addEventListener("pause", handlePause);
        audio.addEventListener("ended", handleEnded);
        audio.addEventListener("error", handleError);

        return () => {
            audio.removeEventListener("timeupdate", syncCue);
            audio.removeEventListener("seeked", syncCue);
            audio.removeEventListener("playing", handlePlaying);
            audio.removeEventListener("pause", handlePause);
            audio.removeEventListener("ended", handleEnded);
            audio.removeEventListener("error", handleError);

            audio.pause();
            audio.removeAttribute("src");
            audio.load();

            audioRef.current = null;
            if (introTimerRef.current !== null) {
                clearTimeout(introTimerRef.current);
                introTimerRef.current = null;
            }

            isIntroPendingRef.current = false;
            isIntroSelectedRef.current = false;
            setIsActive(false);
            setIsPlaying(false);
            setActiveCueIndex(-1);
        };
    }, [enabled, performance]);

    const cancelIntroDelay = useCallback(() => {
        if (introTimerRef.current !== null) {
            clearTimeout(introTimerRef.current);
            introTimerRef.current = null;
        }

        isIntroPendingRef.current = false;
    }, []);

    const togglePlayback = useCallback(async () => {
        const audio = audioRef.current;
        if (!audio) return;

        try {
            setError(null);

            // Pause during the introduction delay.
            if (isIntroPendingRef.current) {
                cancelIntroDelay();
                isIntroSelectedRef.current = true;
                setIsPlaying(false);
                setActiveCueIndex(-1);
                return;
            }

            // Normal pause.
            if (!audio.paused) {
                audio.pause();
                return;
            }

            // Starting or restarting a performance.
            if (
                !isActive ||
                audio.ended ||
                isIntroSelectedRef.current
            ) {
                isIntroSelectedRef.current = false;

                audio.currentTime = 0;

                setActiveCueIndex(-1);
                setIsActive(true);

                const firstCueMs =
                    performance?.cues?.[0]?.startMs ?? 0;

                const introDelayMs = Math.max(
                    0,
                    3000 - firstCueMs
                );

                if (introDelayMs > 0) {
                    isIntroPendingRef.current = true;
                    setIsPlaying(true);

                    introTimerRef.current = setTimeout(async () => {
                        introTimerRef.current = null;
                        isIntroPendingRef.current = false;

                        if (audioRef.current !== audio) return;

                        try {
                            await audio.play();
                        } catch (err) {
                            if (audioRef.current === audio) {
                                setIsPlaying(false);
                                setIsActive(false);
                                setError(err.message);
                            }
                        }
                    }, introDelayMs);

                    return;
                }
            }

            // Normal playback or resume.
            await audio.play();

            if (audioRef.current === audio) {
                setIsActive(true);
            }
        } catch (err) {
            if (audioRef.current === audio) {
                setIsPlaying(false);
                setIsActive(false);
                setError(err.message);
            }
        }
    }, [isActive, performance, cancelIntroDelay]);


    const seekToIntro = useCallback((forcePlay = false) => {
        const audio = audioRef.current;
        if (!audio) return;

        const shouldPlay =
            forcePlay ||
            !audio.paused ||
            isIntroPendingRef.current;

        cancelIntroDelay();

        isIntroSelectedRef.current = true;

        audio.pause();
        audio.currentTime = 0;

        setIsActive(true);
        setActiveCueIndex(-1);
        setIsPlaying(shouldPlay);
        setError(null);

        if (!shouldPlay) return;

        const firstCueMs =
            performance?.cues?.[0]?.startMs ?? 0;

        const introDelayMs = Math.max(
            0,
            3000 - firstCueMs
        );

        isIntroPendingRef.current = true;

        const startAudio = async () => {
            introTimerRef.current = null;

            if (audioRef.current !== audio) return;

            isIntroPendingRef.current = false;
            isIntroSelectedRef.current = false;

            try {
                await audio.play();
            } catch (err) {
                if (audioRef.current === audio) {
                    isIntroSelectedRef.current = true;
                    setIsPlaying(false);
                    setError(err.message);
                }
            }
        };

        if (introDelayMs > 0) {
            introTimerRef.current = setTimeout(
                startAudio,
                introDelayMs
            );
        } else {
            startAudio();
        }
    }, [performance, cancelIntroDelay]);




    const seekToTime = useCallback(async (
        startMs,
        forcePlay = false
    ) => {
        const audio = audioRef.current;

        if (!audio) return;

        const shouldPlay =
            forcePlay ||
            !audio.paused ||
            isIntroPendingRef.current;

        const duration = Number.isFinite(audio.duration)
            ? audio.duration
            : (performance?.durationMs || 0) / 1000;

        if (duration <= 0) return;

        cancelIntroDelay();

        isIntroSelectedRef.current = false;

        const nextTime = Math.max(
            0,
            Math.min(startMs / 1000, duration)
        );

        audio.currentTime = nextTime;

        const cues = performance?.cues || [];

        if (nextTime >= duration) {
            audio.pause();
            setIsPlaying(false);
            setActiveCueIndex(cues.length);
            return;
        }

        let index = -1;

        for (let i = 0; i < cues.length; i++) {
            if (cues[i].startMs > startMs) break;
            index = i;
        }

        setActiveCueIndex(index);

        if (shouldPlay) {
            try {
                await audio.play();

                if (audioRef.current === audio) {
                    setIsPlaying(!audio.paused);
                }
            } catch (err) {
                if (audioRef.current === audio) {
                    setIsPlaying(false);
                    setError(err.message);
                }
            }
        } else {
            setIsPlaying(false);
        }
    }, [performance, cancelIntroDelay]);



    const seekToCue = useCallback((index) => {
        const cue = performance?.cues?.[index];

        if (!cue) return;

        seekToTime(cue.startMs);
    }, [performance, seekToTime]);

    const stop = useCallback(() => {
        cancelIntroDelay();
        isIntroSelectedRef.current = false;
        const audio = audioRef.current;

        if (audio) {
            audio.pause();
            audio.currentTime = 0;
        }

        setIsActive(false);
        setIsPlaying(false);
        setActiveCueIndex(-1);
    }, [cancelIntroDelay]);

    const selectPerformance = useCallback((id) => {
        if (id === selectedPerformanceId) return;

        const exists = performances.some(
            (item) => item._id === id
        );

        if (!exists) return;

        stop();

        setPerformance(null);
        setLoadingPerformance(true);
        setSelectedPerformanceId(id);
    }, [
        selectedPerformanceId,
        performances,
        stop,
    ]);

    const finish = useCallback(() => {
        cancelIntroDelay();
        isIntroSelectedRef.current = false;
        const audio = audioRef.current;

        if (!audio || !Number.isFinite(audio.duration)) {
            return;
        }

        audio.pause();
        audio.currentTime = audio.duration;

        setIsPlaying(false);
        setActiveCueIndex(performance?.cues?.length || 0);
    }, [performance, cancelIntroDelay]);

    return {
        performance,
        performances,
        selectedPerformanceId,
        selectPerformance,
        loadingPerformance,
        isActive,
        isPlaying,
        activeCueIndex,
        togglePlayback,
        seekToCue,
        seekToTime,
        seekToIntro,
        finish,
        stop,
        error,
    };
}