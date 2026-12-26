import {
    useState,
    useEffect,
    useLayoutEffect,
    useRef,
    useCallback,
} from "react";
import {
    getApiCooldown,
} from "../utils/apiClient";
import {
    getPerformances,
    getMyPerformances,
    getPerformance,
} from "../utils/performanceApi";
import {
    isValidPublicPerformanceCollection,
    isValidPrivatePerformanceCollection,
    mergePlaybackCollections,
    resolvePlaybackSelection,
    getPlaybackDetailIdentity,
    isValidPlaybackDetail,
} from "../utils/performancePlaybackValidation";
import { getErrorFeedback } from "../utils/errorFeedback";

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
    userId,
}) {
    const collectionLifecycleRef = useRef(null);
    const collectionRequestRef = useRef(null);
    const detailLifecycleRef = useRef(null);
    const detailRequestRef = useRef(null);
    const selectedRecordRef = useRef(null);
    const interactionRef = useRef(null);
    const publicRecordsRef = useRef([]);
    const personalRecordsRef = useRef([]);
    const selectedPerformanceIdRef = useRef(null);

    const [detailFeedback, setDetailFeedback] = useState(null);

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

    const [loadingPerformances, setLoadingPerformances] =
        useState(false);

    const [
        publicCollectionFeedback,
        setPublicCollectionFeedback,
    ] = useState(null);

    const [
        privateCollectionFeedback,
        setPrivateCollectionFeedback,
    ] = useState(null);

    const ownsCollectionLifecycle = useCallback(
        (lifecycle) =>
            Boolean(
                lifecycle &&
                collectionLifecycleRef.current === lifecycle &&
                !lifecycle.controller.signal.aborted
            ),
        []
    );

    const hasCollectionAuthentication = useCallback(
        (lifecycle) =>
            Boolean(
                ownsCollectionLifecycle(lifecycle) &&
                lifecycle.token &&
                typeof lifecycle.userId === "string" &&
                lifecycle.userId.trim().length > 0 &&
                localStorage.getItem("token") === lifecycle.token
            ),
        [ownsCollectionLifecycle]
    );

    const retrieveCollections = useCallback(
        async (lifecycle, sources) => {
            if (
                !ownsCollectionLifecycle(lifecycle) ||
                collectionRequestRef.current !== null
            ) {
                return false;
            }

            const request = Object.freeze({
                lifecycle,
            });

            collectionRequestRef.current = request;

            const ownsRequest = () =>
                ownsCollectionLifecycle(lifecycle) &&
                collectionRequestRef.current === request;

            const signal = lifecycle.controller.signal;

            setLoadingPerformances(true);

            try {
                for (const source of sources) {
                    if (!ownsRequest()) return false;

                    const isPersonal = source === "personal";

                    if (
                        isPersonal &&
                        !hasCollectionAuthentication(lifecycle)
                    ) {
                        personalRecordsRef.current = [];
                        continue;
                    }

                    const setFeedback = isPersonal
                        ? setPrivateCollectionFeedback
                        : setPublicCollectionFeedback;

                    setFeedback(null);

                    try {
                        const records = isPersonal
                            ? await getMyPerformances(
                                lifecycle.nasheedId,
                                { signal }
                            )
                            : await getPerformances(
                                lifecycle.nasheedId,
                                { signal }
                            );

                        if (!ownsRequest()) return false;

                        if (
                            isPersonal &&
                            !hasCollectionAuthentication(lifecycle)
                        ) {
                            personalRecordsRef.current = [];
                            continue;
                        }

                        const valid = isPersonal
                            ? isValidPrivatePerformanceCollection(
                                records,
                                lifecycle.nasheedId,
                                lifecycle.userId
                            )
                            : isValidPublicPerformanceCollection(
                                records,
                                lifecycle.nasheedId
                            );

                        if (!valid) {
                            throw new Error(
                                "Invalid performance collection"
                            );
                        }

                        if (isPersonal) {
                            personalRecordsRef.current = records;
                        } else {
                            publicRecordsRef.current = records;
                        }
                    } catch (err) {
                        if (!ownsRequest()) return false;

                        const feedback = getErrorFeedback(err, {
                            fallbackMessage: isPersonal
                                ? "Unable to retrieve your recordings. Please try again."
                                : "Unable to retrieve public recordings. Please try again.",
                        });

                        if (
                            isPersonal &&
                            !hasCollectionAuthentication(lifecycle)
                        ) {
                            personalRecordsRef.current = [];

                            if (
                                feedback?.category ===
                                "authentication"
                            ) {
                                setFeedback(feedback);
                            }
                        } else {
                            setFeedback(feedback);
                        }
                    }
                }

                if (!ownsRequest()) return false;

                if (!hasCollectionAuthentication(lifecycle)) {
                    personalRecordsRef.current = [];
                }

                const list = mergePlaybackCollections(
                    publicRecordsRef.current,
                    personalRecordsRef.current
                );

                const nextSelection = resolvePlaybackSelection(
                    list,
                    selectedPerformanceIdRef.current
                );

                selectedPerformanceIdRef.current = nextSelection;

                setPerformances(list);
                setSelectedPerformanceId(nextSelection);

                return true;
            } finally {
                if (ownsRequest()) {
                    collectionRequestRef.current = null;
                    setLoadingPerformances(false);
                }
            }
        },
        [
            ownsCollectionLifecycle,
            hasCollectionAuthentication,
        ]
    );

    // Establish collection ownership before passive effects run.
    useLayoutEffect(() => {
        collectionLifecycleRef.current = null;
        collectionRequestRef.current = null;
        publicRecordsRef.current = [];
        personalRecordsRef.current = [];
        selectedPerformanceIdRef.current = null;

        setPerformance(null);
        setPerformances([]);
        setSelectedPerformanceId(null);
        setLoadingPerformance(false);
        setLoadingPerformances(false);
        setPublicCollectionFeedback(null);
        setPrivateCollectionFeedback(null);
        setError(null);

        if (
            !enabled ||
            typeof nasheedId !== "string" ||
            !/^[a-f\d]{24}$/i.test(nasheedId)
        ) {
            return;
        }

        const lifecycle = Object.freeze({
            nasheedId,
            token,
            userId,
            controller: new AbortController(),
        });

        collectionLifecycleRef.current = lifecycle;

        return () => {
            if (
                collectionLifecycleRef.current === lifecycle
            ) {
                collectionLifecycleRef.current = null;
                collectionRequestRef.current = null;
                publicRecordsRef.current = [];
                personalRecordsRef.current = [];
                selectedPerformanceIdRef.current = null;
            }

            lifecycle.controller.abort();
        };
    }, [enabled, nasheedId, token, userId]);

    useEffect(() => {
        const lifecycle = collectionLifecycleRef.current;

        if (!ownsCollectionLifecycle(lifecycle)) return;

        retrieveCollections(
            lifecycle,
            ["public", "personal"]
        );
    }, [
        enabled,
        nasheedId,
        token,
        userId,
        ownsCollectionLifecycle,
        retrieveCollections,
    ]);


    const retryPublicCollection = useCallback(() => {
        const lifecycle = collectionLifecycleRef.current;

        if (
            !ownsCollectionLifecycle(lifecycle) ||
            collectionRequestRef.current !== null ||
            !publicCollectionFeedback
        ) {
            return false;
        }

        const path =
            `/performance?nasheedId=${encodeURIComponent(
                lifecycle.nasheedId
            )}`;

        if (
            getApiCooldown(path, {
                method: "GET",
                auth: "none",
            })
        ) {
            return false;
        }

        return retrieveCollections(
            lifecycle,
            ["public"]
        );
    }, [
        ownsCollectionLifecycle,
        publicCollectionFeedback,
        retrieveCollections,
    ]);

    const retryPrivateCollection = useCallback(() => {
        const lifecycle = collectionLifecycleRef.current;

        if (
            !hasCollectionAuthentication(lifecycle) ||
            collectionRequestRef.current !== null ||
            !privateCollectionFeedback
        ) {
            return false;
        }

        const path =
            `/performance/mine?nasheedId=${encodeURIComponent(
                lifecycle.nasheedId
            )}`;

        if (
            getApiCooldown(path, {
                method: "GET",
                auth: "required",
            })
        ) {
            return false;
        }

        return retrieveCollections(
            lifecycle,
            ["personal"]
        );
    }, [
        hasCollectionAuthentication,
        privateCollectionFeedback,
        retrieveCollections,
    ]);

    const selectedRecord = performances.find(
        (item) =>
            item._id === selectedPerformanceId &&
            item.nasheedId === nasheedId
    ) || null;

    const detailIdentity =
        getPlaybackDetailIdentity(selectedRecord);

    // Keep the latest committed selection without making
    // collection object identity a detail effect dependency.
    useLayoutEffect(() => {
        selectedRecordRef.current = selectedRecord;
    }, [selectedRecord]);

    const ownsDetailLifecycle = useCallback(
        (lifecycle) =>
            Boolean(
                lifecycle &&
                detailLifecycleRef.current === lifecycle &&
                ownsCollectionLifecycle(
                    lifecycle.collectionLifecycle
                ) &&
                !lifecycle.controller.signal.aborted &&
                selectedPerformanceIdRef.current ===
                lifecycle.performanceId
            ),
        [ownsCollectionLifecycle]
    );

    const hasDetailAccess = useCallback(
        (lifecycle) =>
            Boolean(
                ownsDetailLifecycle(lifecycle) &&
                (
                    lifecycle.expectedPublic ||
                    hasCollectionAuthentication(
                        lifecycle.collectionLifecycle
                    )
                )
            ),
        [
            ownsDetailLifecycle,
            hasCollectionAuthentication,
        ]
    );

    const retrieveDetail = useCallback(
        async (lifecycle) => {
            if (
                !hasDetailAccess(lifecycle) ||
                detailRequestRef.current !== null
            ) {
                return false;
            }

            const request = Object.freeze({
                lifecycle,
            });

            detailRequestRef.current = request;

            const ownsRequest = () =>
                ownsDetailLifecycle(lifecycle) &&
                detailRequestRef.current === request;

            const hasRequestAccess = () =>
                ownsRequest() &&
                hasDetailAccess(lifecycle);

            setLoadingPerformance(true);
            setDetailFeedback(null);

            try {
                const loaded = lifecycle.expectedPublic
                    ? await getPerformance(
                        lifecycle.performanceId,
                        {
                            signal:
                                lifecycle.controller.signal,
                        }
                    )
                    : lifecycle.record;

                if (!hasRequestAccess()) {
                    return false;
                }

                const valid = isValidPlaybackDetail(
                    loaded,
                    {
                        nasheedId:
                            lifecycle.collectionLifecycle.nasheedId,
                        performanceId:
                            lifecycle.performanceId,
                        userId:
                            lifecycle.collectionLifecycle.userId,
                        expectedPublic:
                            lifecycle.expectedPublic,
                    }
                );

                if (
                    !valid ||
                    loaded.creatorId !==
                    lifecycle.record.creatorId ||
                    loaded.source.key !==
                    lifecycle.record.source.key
                ) {
                    throw new Error(
                        "Invalid performance detail"
                    );
                }

                setPerformance(loaded);

                return true;
            } catch (err) {
                if (!hasRequestAccess()) {
                    return false;
                }

                setPerformance(null);

                setDetailFeedback(
                    getErrorFeedback(err, {
                        fallbackMessage:
                            "Unable to retrieve this recording. Please try again.",
                    })
                );

                return false;
            } finally {
                if (ownsRequest()) {
                    detailRequestRef.current = null;
                    setLoadingPerformance(false);
                }
            }
        },
        [
            ownsDetailLifecycle,
            hasDetailAccess,
        ]
    );

    // A new collection array alone must not invalidate detail.
    useLayoutEffect(() => {
        detailLifecycleRef.current = null;
        detailRequestRef.current = null;

        setPerformance(null);
        setDetailFeedback(null);
        setError(null);
        setLoadingPerformance(false);

        const collectionLifecycle =
            collectionLifecycleRef.current;

        const record = selectedRecordRef.current;

        if (
            !enabled ||
            !detailIdentity ||
            !record ||
            !ownsCollectionLifecycle(collectionLifecycle) ||
            record._id !== selectedPerformanceIdRef.current ||
            getPlaybackDetailIdentity(record) !== detailIdentity ||
            (
                !record.isPublic &&
                !hasCollectionAuthentication(
                    collectionLifecycle
                )
            )
        ) {
            return;
        }

        const lifecycle = Object.freeze({
            collectionLifecycle,
            performanceId: record._id,
            expectedPublic: record.isPublic,
            record,
            identity: detailIdentity,
            controller: new AbortController(),
        });

        detailLifecycleRef.current = lifecycle;

        return () => {
            if (
                detailLifecycleRef.current === lifecycle
            ) {
                detailLifecycleRef.current = null;
                detailRequestRef.current = null;
            }

            lifecycle.controller.abort();
        };
    }, [
        enabled,
        nasheedId,
        token,
        userId,
        detailIdentity,
        ownsCollectionLifecycle,
        hasCollectionAuthentication,
    ]);

    useEffect(() => {
        const lifecycle = detailLifecycleRef.current;

        if (!hasDetailAccess(lifecycle)) return;

        retrieveDetail(lifecycle);
    }, [
        enabled,
        nasheedId,
        token,
        userId,
        detailIdentity,
        hasDetailAccess,
        retrieveDetail,
    ]);

    const retryDetail = useCallback(() => {
        const lifecycle = detailLifecycleRef.current;

        if (
            !hasDetailAccess(lifecycle) ||
            lifecycle.identity !== detailIdentity ||
            lifecycle.collectionLifecycle.nasheedId !== nasheedId ||
            lifecycle.collectionLifecycle.token !== token ||
            lifecycle.collectionLifecycle.userId !== userId ||
            detailRequestRef.current !== null ||
            !detailFeedback ||
            !lifecycle.expectedPublic
        ) {
            return false;
        }

        const path =
            `/performance/${encodeURIComponent(
                lifecycle.performanceId
            )}`;

        if (
            getApiCooldown(path, {
                method: "GET",
                auth: "none",
            })
        ) {
            return false;
        }

        return retrieveDetail(lifecycle);
    }, [
        detailIdentity,
        nasheedId,
        token,
        userId,
        detailFeedback,
        hasDetailAccess,
        retrieveDetail,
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

        // Setting currentTime keeps playing audio running during continuous scrubs.
        if (!audio.paused) return;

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
        if (
            !ownsCollectionLifecycle(
                collectionLifecycleRef.current
            ) ||
            id === selectedPerformanceIdRef.current
        ) {
            return;
        }

        const exists = performances.some(
            (item) => item._id === id
        );

        if (!exists) return;

        stop();

        setPerformance(null);
        setLoadingPerformance(true);
        selectedPerformanceIdRef.current = id;
        setSelectedPerformanceId(id);
    }, [
        ownsCollectionLifecycle,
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

    const interaction = {
        performances,
        selectedPerformanceId,
        loadingPerformances,
        loadingPerformance,
        publicCollectionFeedback,
        privateCollectionFeedback,
        detailFeedback,
    };

    useLayoutEffect(() => {
        const committed = Object.freeze({
            interaction,
            collectionLifecycle:
                collectionLifecycleRef.current,
            detailLifecycle:
                detailLifecycleRef.current,
        });

        interactionRef.current = committed;

        return () => {
            if (interactionRef.current === committed) {
                interactionRef.current = null;
            }
        };
    });

    const ownsInteraction = () => {
        const committed = interactionRef.current;

        return Boolean(
            committed &&
            committed.interaction === interaction &&
            ownsCollectionLifecycle(
                committed.collectionLifecycle
            ) &&
            committed.detailLifecycle ===
            detailLifecycleRef.current
        );
    };

    const selectCurrentPerformance = (id) => {
        if (
            !ownsInteraction() ||
            selectedPerformanceIdRef.current !==
            interaction.selectedPerformanceId
        ) {
            return false;
        }

        const record = interaction.performances.find(
            (item) => item._id === id
        );

        if (
            !record ||
            (
                !record.isPublic &&
                !hasCollectionAuthentication(
                    interactionRef.current.collectionLifecycle
                )
            )
        ) {
            return false;
        }

        selectPerformance(id);

        return true;
    };

    const retryCurrentPublicCollection = () => {
        if (!ownsInteraction()) return false;

        return retryPublicCollection();
    };

    const retryCurrentPrivateCollection = () => {
        if (!ownsInteraction()) return false;

        return retryPrivateCollection();
    };

    const retryCurrentDetail = () => {
        if (
            !ownsInteraction() ||
            selectedPerformanceIdRef.current !==
            interaction.selectedPerformanceId
        ) {
            return false;
        }

        return retryDetail();
    };

    return {
        audioRef,
        performance,
        performances,
        selectedPerformanceId,
        selectPerformance: selectCurrentPerformance,
        loadingPerformance,
        loadingPerformances,
        publicCollectionFeedback,
        privateCollectionFeedback,
        detailFeedback,
        retryDetail: retryCurrentDetail,
        retryPublicCollection: retryCurrentPublicCollection,
        retryPrivateCollection: retryCurrentPrivateCollection,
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