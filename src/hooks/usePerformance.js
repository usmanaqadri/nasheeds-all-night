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

    const [performance, setPerformance] = useState(null);
    const [isActive, setIsActive] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [activeCueIndex, setActiveCueIndex] = useState(-1);
    const [error, setError] = useState(null);

    // Fetch available performances when the modal opens.
    useEffect(() => {
        setPerformance(null);
        setError(null);

        if (!enabled || !nasheedId) return;

        const controller = new AbortController();

        const fetchPerformances = async () => {
            try {
                const query = `nasheedId=${encodeURIComponent(nasheedId)}`;

                const response = await fetch(
                    `${baseURL}/performance?${query}`,
                    { signal: controller.signal }
                );

                if (!response.ok) {
                    throw new Error("Failed to fetch performances");
                }

                const result = await response.json();

                let selected = result.performances?.[0];

                // Allow creators to test their unpublished performances.
                if (!selected && token) {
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
                        const mineResult = await mineResponse.json();
                        selected = mineResult.performances?.[0];
                    }
                }

                if (!selected) return;

                // The public list endpoint excludes cues.
                if (selected.isPublic) {
                    const detailResponse = await fetch(
                        `${baseURL}/performance/${selected._id}`,
                        { signal: controller.signal }
                    );

                    if (!detailResponse.ok) {
                        throw new Error("Failed to load performance");
                    }

                    const detail = await detailResponse.json();
                    selected = detail.foundPerformance;
                }

                if (!controller.signal.aborted) {
                    setPerformance(selected);
                }
            } catch (err) {
                if (!controller.signal.aborted) {
                    setError(err.message);
                }
            }
        };

        fetchPerformances();

        return () => controller.abort();
    }, [enabled, nasheedId, token]);

    // Manage the audio element and its lifecycle.
    useEffect(() => {
        if (!enabled || !performance?.source?.key) return;

        const audio = new Audio();

        audio.preload = "none";
        audio.src = getAudioUrl(performance.source.key);

        audioRef.current = audio;

        const cues = performance.cues || [];

        const syncCue = () => {
            if (isIntroPendingRef.current) return;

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
        const handlePause = () => setIsPlaying(false);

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
                setIsPlaying(false);
                setIsActive(false);
                return;
            }

            // Normal pause.
            if (!audio.paused) {
                audio.pause();
                return;
            }

            // Starting or restarting a performance.
            if (!isActive || audio.ended) {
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

    const seekToTime = useCallback((startMs) => {
        const audio = audioRef.current;

        if (!audio || !Number.isFinite(audio.duration)) {
            return;
        }

        if (isIntroPendingRef.current) {
            cancelIntroDelay();
            setIsPlaying(false);
        }

        const nextTime = Math.max(
            0,
            Math.min(startMs / 1000, audio.duration)
        );

        audio.currentTime = nextTime;

        const cues = performance?.cues || [];

        if (nextTime >= audio.duration) {
            audio.pause();
            setActiveCueIndex(cues.length);
            return;
        }

        let index = -1;

        for (let i = 0; i < cues.length; i++) {
            if (cues[i].startMs > nextTime * 1000) break;
            index = i;
        }

        setActiveCueIndex(index);
    }, [performance]);

    const seekToCue = useCallback((index) => {
        const cue = performance?.cues?.[index];

        if (!cue) return;

        seekToTime(cue.startMs);
    }, [performance, seekToTime]);

    const stop = useCallback(() => {
        cancelIntroDelay();
        const audio = audioRef.current;

        if (audio) {
            audio.pause();
            audio.currentTime = 0;
        }

        setIsActive(false);
        setIsPlaying(false);
        setActiveCueIndex(-1);
    }, [cancelIntroDelay]);

    const finish = useCallback(() => {
        cancelIntroDelay();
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
        isActive,
        isPlaying,
        activeCueIndex,
        togglePlayback,
        seekToCue,
        seekToTime,
        finish,
        stop,
        error,
    };
}