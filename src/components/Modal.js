/* eslint-disable no-unused-vars */
import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import {
  Box,
  Modal,
  IconButton,
  Slider,
  CircularProgress,
  Alert,
  Tooltip,
  Dialog,
  DialogActions,
  DialogTitle,
  Button,
  Menu,
  MenuItem,
  ListItemText,
  ListItemIcon,
} from "@mui/material";
import {
  Link,
  useNavigate,
  useLocation,
} from "react-router-dom";
import {
  CastConnectedOutlined,
  Close,
  PictureAsPdf,
  Tv,
  ArticleOutlined,
  EditNote,
  CheckCircleOutline,
  ErrorOutline,
  DeleteOutline,
  LinkOutlined,
  ShareOutlined,
  StopCircleOutlined,
  SyncOutlined,
  PlayArrow,
  Pause,
  MyLocation,
  QueueMusic,
  Check,
} from "@mui/icons-material";
import "./Modal.css";
import { generatePDF } from "../utils/generatePDF";
import { SnackbarAlert } from "../utils/helperFunctions";
import { useAuth } from "./AuthContext";
import { FootnotePopper } from "./FootnotePopper";
import { createLiveSession } from "../utils/liveSession";
import { apiRequest, getApiCooldown } from "../utils/apiClient";
import { useApiCooldown } from "../hooks/useApiCooldown";
import ApiCooldownNotice from "./ApiCooldownNotice";
import { getCooldownButtonLabel } from "../utils/cooldownFeedback";
import {
  getErrorFeedback,
  FEEDBACK_CATEGORIES,
} from "../utils/errorFeedback";
import { getNasheedSlides } from "../utils/nasheedSlides";
import { sanitizeArabic } from "../utils/sanitizeArabic";
import FormattedLine from "./FormattedLine";
import PerformanceTimeline from "./performance/PerformanceTimeline";
import usePerformance from "../hooks/usePerformance";
import { getPerformanceSlides } from "../utils/performanceSlides";

const buildSlideshowScreens = (sections = []) => {
  const screens = [];

  sections.forEach((section, sectionIndex) => {
    const sectionId = String(section.id || section._id || sectionIndex);

    if (section.type === "custom") {
      screens.push({
        type: "custom",
        section,
        title: section.title || "",
        lines: section.lines || [],
        key: `${sectionId}-custom`,
      });
      return;
    }

    if (section.showTitleIntro) {
      screens.push({
        type: "titleIntro",
        section,
        title: section.engTitle || "",
        arabTitle: section.arabTitle || "",
        key: `${sectionId}-intro`,
      });
    }

    // Each stanza/refrain block becomes its own presentation screen.
    const groups = new Map();

    (section.verses || []).forEach((verse) => {
      const blockKey = verse.blockIndex ?? 0;

      if (!groups.has(blockKey)) {
        groups.set(blockKey, []);
      }

      groups.get(blockKey).push(verse);
    });

    groups.forEach((lines, blockIndex) => {
      screens.push({
        type: "nasheed",
        section,
        lines,
        blockIndex,
        key: `${sectionId}-block-${blockIndex}`,
      });
    });
  });

  return screens;
};

const formatPerformanceDuration = (durationMs) => {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return "";
  }

  const totalSeconds = Math.floor(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

export default function MyModal({
  open,
  onClose,
  nasheed,
  onSlideshowDeleted = () => { },
  presentationIndex = null,
  onPresentationIndexChange = null,
  forcePresentationMode = false,
  disablePresentationControls = false,
  sessionMeta = null,
  shareUrl = null,
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isSlideshow = nasheed?.type === "slideshow";
  const slideshowSections = useMemo(
    () => nasheed?.slides || [],
    [nasheed?.slides]
  );
  const slideshowScreens = useMemo(
    () => (isSlideshow ? buildSlideshowScreens(slideshowSections) : []),
    [isSlideshow, slideshowSections],
  );
  const slideshowChapters = useMemo(
    () => slideshowScreens.flatMap(({ section }, index) =>
      index === 0 || section !== slideshowScreens[index - 1].section
        ? [{ index, title: section.engTitle || section.title || `Slide ${index + 1}` }]
        : [],
    ),
    [slideshowScreens],
  );

  const defaultSlides = useMemo(
    () => getNasheedSlides(nasheed),
    [nasheed]
  );
  const {
    arabTitle,
    engTitle,
    _id,
    footnotes = [],
  } = nasheed;
  const isSessionMode = Boolean(sessionMeta);
  const token = localStorage.getItem("token");
  const pdfPath = "/nasheed/generate-pdf";

  const pdfCooldown = useApiCooldown(pdfPath, {
    method: "POST",
    auth: "optional",
    enabled: Boolean(
      open &&
      _id &&
      (!isSessionMode || sessionMeta?.sessionCode)
    ),
  });
  const {
    audioRef,
    performance,
    performances,
    selectedPerformanceId,
    selectPerformance,
    loadingPerformance,
    isActive: isPerformanceActive,
    isPlaying,
    activeCueIndex,
    togglePlayback,
    seekToCue,
    seekToTime,
    seekToIntro,
    finish: finishPerformance,
    stop: stopPerformance,
    loadingPerformances,
    publicCollectionFeedback,
    privateCollectionFeedback,
    detailFeedback,
    retryDetail,
    retryPublicCollection,
    retryPrivateCollection,
    error: performanceError,
  } = usePerformance({
    nasheedId: _id,
    enabled: open && !isSlideshow && !isSessionMode,
    token,
    userId: user?.id,
  });
  const performanceSlides = useMemo(
    () => getPerformanceSlides(nasheed, performance),
    [nasheed, performance]
  );

  const isSyncedPerformance =
    isPerformanceActive && performanceSlides.length > 0;

  const slides = isSyncedPerformance
    ? performanceSlides
    : defaultSlides;

  const totalScreens = isSlideshow
    ? slideshowScreens.length
    : slides.length;
  const [counter, setCounter] = useState(0);
  const [previewSlide, setPreviewSlide] = useState(null);
  const [loadingPDF, setLoadingPDF] = useState(false);
  const [pdfGenerated, setPdfGenerated] = useState(false);
  const [pdfFailed, setPdfFailed] = useState(false);
  const [alertMessage, setAlertMessage] = useState(null);
  const [showAlert, setShowAlert] = useState(false);
  const [alertType, setAlertType] = useState("error");
  const [alertPersistent, setAlertPersistent] = useState(false);
  const [shareNotice, setShareNotice] = useState(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [mode, setMode] = useState(isMobile ? "scroll" : "presentation");
  const [autoFollow, setAutoFollow] = useState(true);
  const readingContainerRef = useRef(null);
  const readingSlideRefs = useRef({});
  const touchStartRef = useRef(null);
  const [flashSide, setFlashSide] = useState(null);
  const [openFootnote, setOpenFootnote] = useState(null);
  const [anchorEl, setAnchorEl] = useState(null);
  const [activeFootnoteSectionIndex, setActiveFootnoteSectionIndex] =
    useState(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showSessionExitDialog, setShowSessionExitDialog] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [startingSession, setStartingSession] = useState(false);

  const lifecycleRef = useRef(null);
  const pendingStart = useRef(false);
  const pendingDelete = useRef(false);
  const pendingPDF = useRef(false);
  const pdfResetTimer = useRef(null);


  useLayoutEffect(() => {
    const lifecycle = {
      controller: new AbortController(),
      token: localStorage.getItem("token"),
    };

    lifecycleRef.current = lifecycle;

    pendingStart.current = false;
    pendingDelete.current = false;
    pendingPDF.current = false;

    setStartingSession(false);
    setDeleting(false);
    setShowAlert(false);
    setAlertMessage(null);
    setAlertType("error");
    setAlertPersistent(false);

    return () => {
      lifecycle.controller.abort();
      lifecycleRef.current = null;

      pendingStart.current = false;
      pendingDelete.current = false;
      pendingPDF.current = false;

      clearTimeout(pdfResetTimer.current);
      pdfResetTimer.current = null;
    };
  }, [
    open,
    _id,
    isSlideshow,
    isSessionMode,
    sessionMeta?.sessionCode,
    user?.id,
    location.key,
  ]);


  const isCurrentLifecycle = (lifecycle) =>
    Boolean(
      lifecycle &&
      lifecycleRef.current === lifecycle &&
      !lifecycle.controller.signal.aborted &&
      lifecycle.token === localStorage.getItem("token")
    );

  const canExecuteWrite = (lifecycle) =>
    Boolean(
      open &&
      lifecycle?.token &&
      isCurrentLifecycle(lifecycle)
    );

  const clearOperationAlert = () => {
    setShowAlert(false);
    setAlertMessage(null);
    setAlertType("error");
    setAlertPersistent(false);
  };

  const showOperationAlert = (
    message,
    type = "error",
    persistent = false
  ) => {
    setAlertMessage(message);
    setAlertType(type);
    setAlertPersistent(persistent);
    setShowAlert(true);
  };

  const [performanceMenuAnchor, setPerformanceMenuAnchor] =
    useState(null);
  const performanceIndex = useMemo(() => {
    if (!isSyncedPerformance) return 0;

    if (activeCueIndex >= performance.cues.length) {
      return performanceSlides.length;
    }

    const index = performanceSlides.findIndex(
      (slide) => slide.cueIndex === activeCueIndex
    );

    return Math.max(0, index);
  }, [
    isSyncedPerformance,
    activeCueIndex,
    performance,
    performanceSlides,
  ]);
  const scrollToPerformanceSlide = useCallback(
    (index, behavior = "smooth") => {
      const container = readingContainerRef.current;
      const slide = readingSlideRefs.current[index];

      if (!container || !slide) return;

      const containerRect = container.getBoundingClientRect();
      const slideRect = slide.getBoundingClientRect();

      const targetTop =
        container.scrollTop +
        slideRect.top -
        containerRect.top -
        (container.clientHeight - slideRect.height) / 2;

      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior,
      });
    },
    []
  );

  const suspendAutoFollow = useCallback(() => {
    if (!isSyncedPerformance) return;

    setAutoFollow(false);

    // Cancel any smooth scrolling currently in progress.
    const container = readingContainerRef.current;

    if (container) {
      container.scrollTo({
        top: container.scrollTop,
        behavior: "instant",
      });
    }
  }, [isSyncedPerformance]);

  const resumeAutoFollow = useCallback(() => {
    setAutoFollow(true);

    scrollToPerformanceSlide(performanceIndex);
  }, [performanceIndex, scrollToPerformanceSlide]);

  useEffect(() => {
    setPerformanceMenuAnchor(null);
  }, [open, _id]);

  useEffect(() => {
    if (
      !open ||
      mode !== "scroll" ||
      !isSyncedPerformance ||
      !autoFollow ||
      !isPlaying
    ) {
      return;
    }

    if (performanceIndex >= performanceSlides.length) {
      return;
    }

    scrollToPerformanceSlide(performanceIndex);
  }, [
    open,
    mode,
    isSyncedPerformance,
    autoFollow,
    isPlaying,
    performanceIndex,
    performanceSlides.length,
    scrollToPerformanceSlide,
  ]);

  useEffect(() => {
    setAutoFollow(true);
  }, [open, _id]);

  const handleReadingTouchStart = (event) => {
    touchStartRef.current = event.touches[0]?.clientY;
  };

  const handleReadingTouchMove = (event) => {
    if (touchStartRef.current == null) return;

    const currentY = event.touches[0]?.clientY;

    if (currentY == null) return;

    if (Math.abs(currentY - touchStartRef.current) > 8) {
      suspendAutoFollow();
      touchStartRef.current = null;
    }
  };

  const handleReadingKeyDown = (event) => {
    const scrollKeys = [
      "ArrowUp",
      "ArrowDown",
      "PageUp",
      "PageDown",
      "Home",
      "End",
      " ",
    ];

    if (
      event.target.closest(
        "button, input, textarea, select, a, [contenteditable='true']"
      )
    ) {
      return;
    }

    if (scrollKeys.includes(event.key)) {
      suspendAutoFollow();
    }
  };

  const handleReadingPointerDown = (event) => {
    if (event.pointerType !== "mouse") return;

    const container = readingContainerRef.current;

    if (!container) return;

    const rect = container.getBoundingClientRect();

    const scrollbarWidth =
      container.offsetWidth - container.clientWidth;

    const clickedScrollbar =
      scrollbarWidth > 0 &&
      event.clientX >= rect.right - scrollbarWidth;

    if (clickedScrollbar) {
      suspendAutoFollow();
    }
  };

  const currentIndex = isSyncedPerformance
    ? performanceIndex
    : typeof presentationIndex === "number"
      ? presentationIndex
      : counter;
  const currentSlide = isSlideshow
    ? slideshowScreens[currentIndex]
    : slides[currentIndex];

  const currentScreen = currentIndex + 1;

  const lastIndex = totalScreens;

  const footnotesByLine = useMemo(() => {
    const map = new Map();

    footnotes.forEach((note, index) => {
      const key = String(note.lineId);

      if (!map.has(key)) {
        map.set(key, []);
      }

      map.get(key).push({
        ...note,
        footnoteIndex: index,
      });
    });

    return map;
  }, [footnotes]);

  const firstFootnoteSlide = useMemo(() => {
    const firstOccurrence = new Map();

    slides.forEach((slide, slideIndex) => {
      slide.lines.forEach((line) => {
        const notes = footnotesByLine.get(String(line._id)) || [];

        notes.forEach((note) => {
          if (!firstOccurrence.has(note.footnoteIndex)) {
            firstOccurrence.set(note.footnoteIndex, slideIndex);
          }
        });
      });
    });

    return firstOccurrence;
  }, [slides, footnotesByLine]);

  const slideshowFirstFootnoteScreen = useMemo(() => {
    const firstOccurrence = new Map();

    if (!isSlideshow) return firstOccurrence;

    slideshowScreens.forEach((screen, screenIndex) => {
      if (screen.type !== "nasheed") return;

      const footnotes = screen.section?.footnotes || [];

      const lineIds = new Set(screen.lines.map((line) => String(line.lineId)));

      footnotes.forEach((note, noteIndex) => {
        if (!lineIds.has(String(note.lineId))) return;

        const key = `${screen.section.id}:${note._id || noteIndex}`;

        if (!firstOccurrence.has(key)) {
          firstOccurrence.set(key, screenIndex);
        }
      });
    });

    return firstOccurrence;
  }, [isSlideshow, slideshowScreens]);

  const buttonStyles = {
    color: "white",
    transition: "background-color 0.3s, transform 0.1s",
    "&:hover": {
      backgroundColor: "rgba(255, 255, 255, 0.2)",
    },
    "&:active": {
      transform: "scale(0.9)",
    },
  };


  const closeHostedPresentation = sessionMeta?.isLeader
    ? sessionMeta.onClosePresentation
    : null;
  const updatePresentationIndex = useCallback(
    (nextIndex) => {
      if (disablePresentationControls) return;
      if (closeHostedPresentation && nextIndex >= totalScreens) {
        closeHostedPresentation();
        return;
      }

      if (isSyncedPerformance) {
        if (nextIndex >= performanceSlides.length) {
          finishPerformance();
          return;
        }

        const slide = performanceSlides[nextIndex];

        if (slide) {
          if (slide.cueIndex === -1) {
            seekToIntro();
          } else {
            seekToTime(slide.startMs);
          }
        }

        return;
      }

      if (typeof presentationIndex === "number") {
        onPresentationIndexChange?.(nextIndex);
      } else {
        setCounter(nextIndex);
      }
    },
    [
      disablePresentationControls,
      isSyncedPerformance,
      performanceSlides,
      seekToTime,
      seekToIntro,
      finishPerformance,
      presentationIndex,
      onPresentationIndexChange,
      closeHostedPresentation,
      totalScreens,
    ]
  );


  const handleSessionAwareCloseRequest = useCallback(() => {
    if (closeHostedPresentation) {
      if (disablePresentationControls) return;

      closeHostedPresentation();
    } else if (isSessionMode) {
      setShowSessionExitDialog(true);
    } else {
      onClose();
    }
  }, [
    closeHostedPresentation,
    disablePresentationControls,
    isSessionMode,
    onClose,
  ]);

  const handleUserKeyPress = useCallback(
    (e) => {
      if (disablePresentationControls || showSessionExitDialog || showDeleteDialog) return;

      if (e.code === "ArrowLeft") {
        e.preventDefault();

        updatePresentationIndex(Math.max(0, currentIndex - 1));

        setFlashSide("left");
        setTimeout(() => setFlashSide(null), 800);
      }

      if (e.code === "ArrowRight") {
        e.preventDefault();

        if (currentIndex >= lastIndex) {
          // Already on the End of Presentation screen
          handleSessionAwareCloseRequest();
          if (!isSessionMode) updatePresentationIndex(0);
        } else {
          // Advance, including to the empty final screen
          updatePresentationIndex(
            Math.min(currentIndex + 1, lastIndex),
          );
        }

        setFlashSide("right");
        setTimeout(() => setFlashSide(null), 800);
      }

    },
    [
      currentIndex,
      disablePresentationControls,
      showSessionExitDialog,
      showDeleteDialog,
      lastIndex,
      isSessionMode,
      handleSessionAwareCloseRequest,
      updatePresentationIndex,
    ],
  );

  useEffect(() => {
    if (performanceError) {
      setAlertMessage(performanceError);
      setShowAlert(true);
    }
  }, [performanceError]);

  useEffect(() => {
    if (mode === "presentation") {
      window.addEventListener("keydown", handleUserKeyPress);

      return () => {
        window.removeEventListener("keydown", handleUserKeyPress);
      };
    }
  }, [mode, handleUserKeyPress]);

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth <= 768) {
        setIsMobile(true);
        setMode(forcePresentationMode ? "presentation" : "scroll");
      } else {
        setIsMobile(false);
      }
    };

    window.addEventListener("resize", handleResize);

    handleResize();

    return () => window.removeEventListener("resize", handleResize);
  }, [forcePresentationMode]);

  useEffect(() => {
    if (forcePresentationMode) {
      setMode("presentation");
    }
  }, [forcePresentationMode]);

  const handleClick = (e) => {
    if (disablePresentationControls) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;

    if (clickX < rect.width / 2) {
      // Previous slide
      updatePresentationIndex(Math.max(0, currentIndex - 1));

      setFlashSide("left");
    } else {
      // Next slide
      if (currentIndex >= lastIndex) {
        handleSessionAwareCloseRequest();
        if (!isSessionMode) updatePresentationIndex(0);
      } else {
        updatePresentationIndex(Math.min(currentIndex + 1, lastIndex));
      }

      setFlashSide("right");
    }

    setTimeout(() => setFlashSide(null), 800);
  };

  const slideNumber = (currentScreen, totalScreens) => {
    if (currentScreen > totalScreens) return "End of Presentation";
    else {
      return `${currentScreen} / ${totalScreens}`;
    }
  };

  const allowEdit = Boolean(
    !isMobile &&
    !isSessionMode &&
    !isSlideshow &&
    nasheed.slug &&
    user?.id &&
    (
      String(nasheed.creatorId) === String(user.id) ||
      (
        user.admin === true &&
        nasheed.isPublic === true
      )
    )
  );
  const allowSlideshowManage = Boolean(
    isSlideshow &&
    !isSessionMode &&
    _id &&
    user?.id &&
    String(nasheed.creatorId) === String(user.id)
  );

  const isContentOwner = Boolean(
    user?.id &&
    String(nasheed.creatorId) === String(user.id)
  );

  const canStartSession = Boolean(
    !isSessionMode &&
    _id &&
    token &&
    user?.id &&
    (
      isSlideshow
        ? isContentOwner
        : nasheed.isPublic === true || isContentOwner
    )
  );

  const startSessionPath = "/live-session/create";

  const startSessionCooldown = useApiCooldown(startSessionPath, {
    method: "POST",
    auth: "required",
    enabled: Boolean(open && canStartSession),
  });

  const slideshowDeletePath = allowSlideshowManage
    ? `/slideshow/${encodeURIComponent(_id)}`
    : null;

  const slideshowDeleteCooldown = useApiCooldown(
    slideshowDeletePath,
    {
      method: "DELETE",
      auth: "required",
      enabled: Boolean(open && allowSlideshowManage),
    }
  );

  const handleExportPDF = async (event) => {
    event.stopPropagation();

    const lifecycle = lifecycleRef.current;

    if (
      !open ||
      !_id ||
      pendingPDF.current ||
      pendingDelete.current ||
      !isCurrentLifecycle(lifecycle)
    ) {
      return;
    }

    if (isSessionMode && !sessionMeta?.sessionCode) {
      return;
    }

    if (
      getApiCooldown(pdfPath, {
        method: "POST",
        auth: "optional",
      })
    ) {
      return;
    }

    pendingPDF.current = true;

    clearTimeout(pdfResetTimer.current);
    pdfResetTimer.current = null;

    clearOperationAlert();

    setLoadingPDF(true);
    setPdfGenerated(false);
    setPdfFailed(false);

    try {
      await generatePDF(nasheed, {
        sessionId: isSessionMode
          ? sessionMeta.sessionCode
          : undefined,
        signal: lifecycle.controller.signal,
      });

      if (!isCurrentLifecycle(lifecycle)) {
        return;
      }

      setPdfGenerated(true);

      pdfResetTimer.current = setTimeout(() => {
        pdfResetTimer.current = null;

        if (isCurrentLifecycle(lifecycle)) {
          setPdfGenerated(false);
        }
      }, 1000);
    } catch (error) {
      if (
        !isCurrentLifecycle(lifecycle) ||
        error.status === 401
      ) {
        return;
      }

      const feedback = getErrorFeedback(error, {
        fallbackMessage: "Unable to generate the PDF.",
      });

      if (!feedback) return;

      if (feedback.category === FEEDBACK_CATEGORIES.RATE_LIMIT) {
        const activeCooldown = getApiCooldown(pdfPath, {
          method: "POST",
          auth: "optional",
        });

        if (!activeCooldown) {
          showOperationAlert(
            "Too many PDF requests. Please wait before trying again.",
            "warning",
            true
          );
        }

        return;
      }

      if (feedback.category === FEEDBACK_CATEGORIES.NETWORK) {
        showOperationAlert(
          "Unable to download the PDF. Check your connection and try again.",
          "error",
          true
        );
      } else {
        showOperationAlert(
          feedback.message,
          feedback.type,
          feedback.persistent
        );
      }

      setPdfFailed(true);

      pdfResetTimer.current = setTimeout(() => {
        pdfResetTimer.current = null;

        if (isCurrentLifecycle(lifecycle)) {
          setPdfFailed(false);
        }
      }, 1000);
    } finally {
      if (isCurrentLifecycle(lifecycle)) {
        pendingPDF.current = false;
        setLoadingPDF(false);
      }
    }
  };

  const handleStartSession = async (event) => {
    event.stopPropagation();

    const lifecycle = lifecycleRef.current;

    if (
      pendingStart.current ||
      pendingDelete.current ||
      !canStartSession ||
      !canExecuteWrite(lifecycle)
    ) {
      return;
    }

    if (
      getApiCooldown(startSessionPath, {
        method: "POST",
        auth: "required",
      })
    ) {
      return;
    }

    pendingStart.current = true;
    setStartingSession(true);

    clearOperationAlert();

    try {
      const sessionId = await createLiveSession(
        {
          type: isSlideshow ? "slideshow" : "nasheed",
          id: _id,
        },
        {
          currentSlideIndex: Math.max(
            0,
            Math.min(
              currentIndex,
              (isSlideshow
                ? totalScreens
                : defaultSlides.length) - 1
            )
          ),
          replaceActive: true,
          signal: lifecycle.controller.signal,
        }
      );

      if (!isCurrentLifecycle(lifecycle)) return;

      navigate(`/session/${sessionId}`);
    } catch (error) {
      if (
        !isCurrentLifecycle(lifecycle) ||
        error.status === 401
      ) {
        return;
      }

      const feedback = getErrorFeedback(error, {
        fallbackMessage: "Unable to create the live session.",
      });

      if (!feedback) return;

      if (feedback.category === FEEDBACK_CATEGORIES.RATE_LIMIT) {
        if (
          !getApiCooldown(startSessionPath, {
            method: "POST",
            auth: "required",
          })
        ) {
          showOperationAlert(
            "Too many session creation requests. Please wait before trying again.",
            "warning",
            true
          );
        }

        return;
      }

      if (feedback.category === FEEDBACK_CATEGORIES.NETWORK) {
        showOperationAlert(
          "Unable to confirm whether the live session was created. " +
          "Check your hosted session before trying again.",
          "warning",
          true
        );

        return;
      }

      showOperationAlert(
        feedback.message,
        feedback.type,
        feedback.persistent
      );
    } finally {
      if (isCurrentLifecycle(lifecycle)) {
        pendingStart.current = false;
        setStartingSession(false);
      }
    }
  };


  const handleDeleteSlideshow = async () => {
    const lifecycle = lifecycleRef.current;

    if (
      !open ||
      !showDeleteDialog ||
      pendingDelete.current ||
      pendingStart.current ||
      pendingPDF.current ||
      !allowSlideshowManage ||
      !slideshowDeletePath ||
      !canExecuteWrite(lifecycle)
    ) {
      return;
    }

    if (
      getApiCooldown(slideshowDeletePath, {
        method: "DELETE",
        auth: "required",
      })
    ) {
      return;
    }

    pendingDelete.current = true;
    setDeleting(true);

    clearOperationAlert();

    try {
      await apiRequest(slideshowDeletePath, {
        method: "DELETE",
        auth: "required",
        signal: lifecycle.controller.signal,
      });

      if (!isCurrentLifecycle(lifecycle)) return;

      onSlideshowDeleted(_id);
      setShowDeleteDialog(false);
    } catch (error) {
      if (
        !isCurrentLifecycle(lifecycle) ||
        error.status === 401
      ) {
        return;
      }

      const feedback = getErrorFeedback(error, {
        fallbackMessage: "Unable to delete the slideshow.",
      });

      if (!feedback) return;

      if (feedback.category === FEEDBACK_CATEGORIES.RATE_LIMIT) {
        if (
          !getApiCooldown(slideshowDeletePath, {
            method: "DELETE",
            auth: "required",
          })
        ) {
          showOperationAlert(
            "Too many slideshow requests. Please wait before trying again.",
            "warning",
            true
          );
        }

        return;
      }

      if (feedback.category === FEEDBACK_CATEGORIES.NETWORK) {
        showOperationAlert(
          "Unable to confirm whether the slideshow was deleted. " +
          "Check your slideshows before trying again.",
          "warning",
          true
        );

        return;
      }

      showOperationAlert(
        feedback.message,
        feedback.type,
        feedback.persistent
      );
    } finally {
      if (isCurrentLifecycle(lifecycle)) {
        pendingDelete.current = false;
        setDeleting(false);
      }
    }
  };

  const handleShare = async (event) => {
    event.stopPropagation();

    if (navigator.share) {
      try {
        await navigator.share({ title: engTitle, url: shareUrl });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareNotice({ type: "success", message: "Link copied." });
    } catch {
      setShareNotice({ type: "error", message: "Couldn't copy the link. You can copy it from the address bar." });
    }
  };

  const handleCloseClick = (e) => {
    e.stopPropagation();
    handleSessionAwareCloseRequest();
  };

  const handleConfirmSessionExit = async () => {
    if (sessionMeta?.isLeader) {
      if (
        sessionMeta.endBlocked ||
        sessionMeta.canOpenEndDialog?.() === false
      ) {
        return;
      }

      const ended = await sessionMeta.onEndSession?.();

      if (ended) {
        setShowSessionExitDialog(false);
      }

      return;
    }

    setShowSessionExitDialog(false);
    sessionMeta?.onLeaveSession?.();
  };

  const dismissSessionExitDialog = () => {
    if (
      sessionMeta?.isLeader &&
      (
        sessionMeta.endBusy ||
        sessionMeta.canDismissEndDialog?.() === false
      )
    ) {
      return;
    }

    setShowSessionExitDialog(false);
  };

  const renderNasheedEnglishWithFootnotes = (line, slideIndex) => {
    const text = line.eng || "";
    const notes = (footnotesByLine.get(String(line._id)) || []).filter(
      (note) => firstFootnoteSlide.get(note.footnoteIndex) === slideIndex,
    );

    if (!notes.length) return text;

    const elements = [];
    let cursor = 0;

    // Insert markers after the selected text range.
    const sortedNotes = [...notes].sort((a, b) => a.range[1] - b.range[1]);

    sortedNotes.forEach((note) => {
      const end = Math.max(
        cursor,
        Math.min(text.length, note.range?.[1] ?? text.length),
      );

      elements.push(text.slice(cursor, end));

      elements.push(
        <sup
          key={`footnote-${note.footnoteIndex}`}
          style={{
            cursor: mode === "scroll" ? "pointer" : "default",
            color: mode === "scroll" ? "#6faeec" : "inherit",
            padding: "0 2px",
          }}
          onClick={(e) => {
            e.stopPropagation();

            if (mode !== "scroll") return;

            setOpenFootnote(note.footnoteIndex);
            setAnchorEl(e.currentTarget);
          }}
        >
          {note.footnoteIndex + 1}
        </sup>,
      );

      cursor = end;
    });

    elements.push(text.slice(cursor));

    return elements;
  };

  const isUrduTitle = (language) => {
    const languages = Array.isArray(language)
      ? language
      : [language || "ar"];

    return !languages.includes("ar");
  };

  const isUrduLine = (line) => {
    const languages = Array.isArray(line.language)
      ? line.language
      : [line.language || "ar"];

    return languages.includes("ur");
  };

  const renderPerformanceIntro = () => {
    if (!performance) return null;

    const totalSeconds = Math.floor(
      (performance.durationMs || 0) / 1000
    );

    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    const duration = `${minutes}:${String(seconds).padStart(2, "0")}`;

    return (
      <div className="performance-intro">
        <div className="performance-intro-label">
          Nasheed Performance
        </div>

        <div className="performance-intro-title">
          {performance.title}
        </div>

        <div className="performance-intro-divider">
          <span />
          <span className="performance-intro-diamond" />
          <span />
        </div>

        {performance.performer?.trim() && (
          <div className="performance-intro-artist">
            <div className="performance-intro-artist-label">
              Performed by
            </div>

            <div className="performance-intro-artist-name">
              {performance.performer}
            </div>
          </div>
        )}

        {performance.description?.trim() && (
          <div className="performance-intro-description">
            {performance.description}
          </div>
        )}

        {performance.durationMs > 0 && (
          <div className="performance-intro-duration">
            Duration: {duration}
          </div>
        )}
      </div>
    );
  };

  const renderNasheedSlide = (slide, slideIndex) => {
    if (!slide) return null;

    if (
      isSyncedPerformance &&
      slide?.cueIndex === -1
    ) {
      return renderPerformanceIntro();
    }

    return slide.lines.map((line, index) => (
      <div className="paragraph" key={`${line._id}-${index}`}>
        <p
          className={`arabText ${isUrduLine(line) ? "urduText" : ""}`}
          lang={isUrduLine(line) ? "ur" : "ar"}
          dir="rtl"
        >
          {sanitizeArabic(line.arab)}
        </p>

        {line.rom && (
          <p className="engText">
            <em>{
              <FormattedLine
                text={line.rom}
                formatting={line.formatting?.rom || []}
              />
            }</em>
          </p>
        )}

        {line.eng && (
          <p className="engText">
            {renderNasheedEnglishWithFootnotes(line, slideIndex)}
          </p>
        )}
      </div>
    ));
  };

  const renderNasheedFooter = () => {
    if (!currentSlide) return null;

    const seen = new Set();
    const notes = [];

    currentSlide.lines.forEach((line) => {
      const lineNotes = (footnotesByLine.get(String(line._id)) || []).filter(
        (note) =>
          firstFootnoteSlide.get(note.footnoteIndex) === currentIndex,
      );

      lineNotes.forEach((note) => {
        if (seen.has(note.footnoteIndex)) return;

        seen.add(note.footnoteIndex);
        notes.push(note);
      });
    });

    if (!notes.length) return null;

    return (
      <div className="presentation-footnote-list">
        {notes.map((note) => (
          <div key={note.footnoteIndex}>
            <sup>{note.footnoteIndex + 1}</sup> {note.content}
          </div>
        ))}
      </div>
    );
  };

  const renderSlideshowEnglishWithFootnotes = (line, screen) => {
    const text = line.eng || "";
    const footnotes = screen.section?.footnotes || [];

    const notes = footnotes
      .map((note, index) => ({
        ...note,
        footnoteIndex: index,
      }))
      .filter((note) => {
        if (String(note.lineId) !== String(line.lineId)) return false;

        const key = `${screen.section.id}:${note._id || note.footnoteIndex}`;

        return slideshowFirstFootnoteScreen.get(key) === currentIndex;
      })
      .sort((a, b) => (a.range?.[1] ?? 0) - (b.range?.[1] ?? 0));

    if (!notes.length) return text;

    const elements = [];
    let cursor = 0;

    notes.forEach((note) => {
      const end = Math.max(
        cursor,
        Math.min(text.length, note.range?.[1] ?? text.length),
      );

      elements.push(text.slice(cursor, end));

      elements.push(
        <sup
          key={`slideshow-footnote-${note.footnoteIndex}`}
          style={{ padding: "0 2px" }}
        >
          {note.footnoteIndex + 1}
        </sup>,
      );

      cursor = end;
    });

    elements.push(text.slice(cursor));

    return elements;
  };

  const renderSlideshowFooter = (screen) => {
    if (!screen || screen.type !== "nasheed") return null;

    const footnotes = screen.section?.footnotes || [];

    const lineIds = new Set(screen.lines.map((line) => String(line.lineId)));

    const notes = footnotes
      .map((note, index) => ({
        ...note,
        footnoteIndex: index,
      }))
      .filter((note) => {
        if (!lineIds.has(String(note.lineId))) return false;

        const key = `${screen.section.id}:${note._id || note.footnoteIndex}`;

        return slideshowFirstFootnoteScreen.get(key) === currentIndex;
      });

    if (!notes.length) return null;

    return (
      <div className="presentation-footnote-list">
        {notes.map((note) => (
          <div key={note._id || note.footnoteIndex}>
            <sup>{note.footnoteIndex + 1}</sup> {note.content}
          </div>
        ))}
      </div>
    );
  };

  const renderSlideshowScreen = (screen) => {
    if (!screen) return null;

    if (screen.type === "titleIntro") {
      return (
        <Box
          sx={{
            minHeight: "60vh",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            textAlign: "center",
            gap: 4,
            px: 4,
          }}
        >
          {screen.arabTitle && (
            <Box
              className={`modal-title-arab ${isUrduTitle(screen.section.language) ? "modal-title-urdu" : ""
                }`}
              lang={isUrduTitle(screen.section.language) ? "ur" : "ar"}
              dir="rtl"
              sx={{ fontSize: "clamp(2.5rem, 5vw, 5rem) !important" }}
            >
              {screen.arabTitle}
            </Box>
          )}

          <Box
            sx={{
              color: "white",
              fontSize: "clamp(2rem, 4vw, 4rem) !important",
              fontWeight: 600,
            }}
          >
            {screen.title}
          </Box>
        </Box>
      );
    }

    if (screen.type === "custom") {
      return (
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            textAlign: "center",
            minHeight: "55vh",
            gap: 3,
            px: 4,
          }}
        >
          {screen.lines.map((line, index) => (
            <div className="paragraph" key={line._id || index}>
              {line.arab?.trim() && (
                <p
                  className={`arabText ${isUrduLine(line) ? "urduText" : ""}`}
                  lang={isUrduLine(line) ? "ur" : "ar"}
                  dir="rtl"
                >
                  {sanitizeArabic(line.arab)}
                </p>
              )}

              {line.rom?.trim() && (
                <p className="engText">
                  <em>{
                    <FormattedLine
                      text={line.rom}
                      formatting={line.formatting?.rom || []}
                    />
                  }</em>
                </p>
              )}

              {line.eng?.trim() && <p className="engText">{line.eng}</p>}
            </div>
          ))}
        </Box>
      );
    }

    const layout = screen.section.layout || "arab-rom-eng";

    return screen.lines.map((line, index) => (
      <div className="paragraph" key={`${screen.key}-${index}`}>
        {layout.includes("arab") && line.arab && (
          <p
            className={`arabText ${isUrduLine(line) ? "urduText" : ""}`}
            lang={isUrduLine(line) ? "ur" : "ar"}
            dir="rtl"
          >
            {sanitizeArabic(line.arab)}
          </p>
        )}

        {layout.includes("rom") && line.rom && (
          <p className="engText">
            <em>{
              <FormattedLine
                text={line.rom}
                formatting={line.formatting?.rom || []}
              />
            }</em>
          </p>
        )}

        {layout.includes("eng") && line.eng && (
          <p className="engText">
            {renderSlideshowEnglishWithFootnotes(line, screen)}
          </p>
        )}
      </div>
    ));
  };

  const renderSlideshowReadingEnglish = (
    line,
    section,
    sectionIndex,
    shownNotes,
  ) => {
    const text = line.eng || "";
    const footnotes = section.footnotes || [];

    const notes = footnotes
      .map((note, index) => ({
        ...note,
        footnoteIndex: index,
      }))
      .filter((note) => {
        const key = String(note._id || note.footnoteIndex);

        if (String(note.lineId) !== String(line.lineId)) return false;
        if (shownNotes.has(key)) return false;

        shownNotes.add(key);
        return true;
      })
      .sort((a, b) => (a.range?.[1] ?? 0) - (b.range?.[1] ?? 0));

    if (!notes.length) return text;

    const elements = [];
    let cursor = 0;

    notes.forEach((note) => {
      const end = Math.max(
        cursor,
        Math.min(text.length, note.range?.[1] ?? text.length),
      );

      elements.push(text.slice(cursor, end));

      elements.push(
        <sup
          key={`reading-footnote-${note.footnoteIndex}`}
          style={{
            cursor: "pointer",
            color: "#6faeec",
            padding: "0 2px",
          }}
          onClick={(e) => {
            e.stopPropagation();
            setActiveFootnoteSectionIndex(sectionIndex);
            setOpenFootnote(note.footnoteIndex);
            setAnchorEl(e.currentTarget);
          }}
        >
          {note.footnoteIndex + 1}
        </sup>,
      );

      cursor = end;
    });

    elements.push(text.slice(cursor));

    return elements;
  };

  const renderSlideshowReading = () =>
    slideshowSections.map((section, sectionIndex) => {
      const isCustom = section.type === "custom";
      const lines = isCustom ? section.lines || [] : section.verses || [];
      const layout = section.layout || "arab-rom-eng";

      const shownNotes = new Set();

      const sectionFootnotes = section.footnotes || [];

      return (
        <div
          className="translation-container"
          key={section.id || section._id || sectionIndex}
        >
          <h2 style={{ textAlign: "center" }}>
            {isCustom ? section.title : section.engTitle}
          </h2>

          {lines.map((line, index) => {
            const lineNotes = sectionFootnotes
              .map((note, noteIndex) => ({
                ...note,
                footnoteIndex: noteIndex,
              }))
              .filter(
                (note) =>
                  String(note.lineId) === String(line.lineId) &&
                  !shownNotes.has(String(note._id || note.footnoteIndex)),
              );

            // Mark these notes as used after rendering this line.
            lineNotes.forEach((note) =>
              shownNotes.add(String(note._id || note.footnoteIndex)),
            );

            return (
              <div
                className="paragraph"
                key={`${sectionIndex}-${index}-${line.lineId || line._id || "line"}`}
              >
                {(isCustom || layout.includes("arab")) && line.arab?.trim() && (
                  <p
                    className={`arabText ${isUrduLine(line) ? "urduText" : ""}`}
                    lang={isUrduLine(line) ? "ur" : "ar"}
                    dir="rtl"
                  >
                    {sanitizeArabic(line.arab)}
                  </p>
                )}

                {(isCustom || layout.includes("rom")) && line.rom?.trim() && (
                  <p className="engText">
                    <em>{
                      <FormattedLine
                        text={line.rom}
                        formatting={line.formatting?.rom || []}
                      />
                    }</em>
                  </p>
                )}

                {(isCustom || layout.includes("eng")) && line.eng?.trim() && (
                  <p className="engText">
                    {renderSlideshowReadingEnglish(
                      line,
                      section,
                      sectionIndex,
                      new Set(
                        [...shownNotes].filter(
                          (key) =>
                            !lineNotes.some(
                              (note) =>
                                String(note._id || note.footnoteIndex) === key,
                            ),
                        ),
                      ),
                    )}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      );
    });

  const activeFootnotes = isSlideshow
    ? slideshowSections[activeFootnoteSectionIndex]?.footnotes || []
    : footnotes;

  return (
    <Modal
      open={open}
      onClose={handleSessionAwareCloseRequest}
      onClick={mode === "presentation" ? handleClick : () => { }}
      aria-labelledby="modal-modal-title"
      aria-describedby="modal-modal-description"
    >
      <Box className="modal">
        <Dialog
          open={showDeleteDialog}
          onClose={() => {
            if (!pendingDelete.current) {
              setShowDeleteDialog(false);
            }
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <DialogTitle>
            Are you sure you want to delete this slideshow?
          </DialogTitle>

          <ApiCooldownNotice
            cooldown={slideshowDeleteCooldown}
            compact
            sx={{ mx: 3, mb: 1 }}
          />

          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button
              onClick={() => {
                if (!pendingDelete.current) {
                  setShowDeleteDialog(false);
                }
              }}
              disabled={deleting}
              color="inherit"
            >
              Cancel
            </Button>

            <Button
              onClick={handleDeleteSlideshow}
              color="error"
              variant="contained"
              disabled={
                deleting ||
                startingSession ||
                loadingPDF ||
                slideshowDeleteCooldown.isCoolingDown
              }
            >
              {deleting
                ? "Deleting..."
                : getCooldownButtonLabel(
                  "Delete",
                  slideshowDeleteCooldown
                )}
            </Button>
          </DialogActions>
        </Dialog>
        <Dialog
          open={showSessionExitDialog}
          onClose={dismissSessionExitDialog}
          onClick={(e) => e.stopPropagation()}
          fullWidth
          maxWidth="xs"
          aria-labelledby="session-exit-title"
        >
          <DialogTitle id="session-exit-title" sx={{ fontSize: "1.8rem", lineHeight: 1.4 }}>
            {sessionMeta?.isLeader
              ? "Are you sure you want to end the session?"
              : "Are you sure you want to leave the session?"}
          </DialogTitle>
          {sessionMeta?.isLeader &&
            sessionMeta.endCooldown?.isCoolingDown && (
              <Box sx={{ px: 3, pb: 1 }}>
                <ApiCooldownNotice
                  cooldown={sessionMeta.endCooldown}
                />
              </Box>
            )}
          <DialogActions
            sx={{
              px: 3,
              pb: 3,
              "& .MuiButton-root": {
                fontSize: "1.6rem",
                minHeight: 44,
                px: 2,
                textTransform: "none",
              },
            }}
          >
            <Button
              onClick={dismissSessionExitDialog}
              disabled={Boolean(
                sessionMeta?.isLeader &&
                sessionMeta.endBusy
              )}
              color="inherit"
            >
              Cancel
            </Button>
            <Button
              onClick={handleConfirmSessionExit}
              color={sessionMeta?.isLeader ? "error" : "primary"}
              variant="contained"
              disabled={Boolean(
                sessionMeta?.isLeader &&
                sessionMeta.endBlocked
              )}
            >
              {sessionMeta?.isLeader
                ? sessionMeta.endingSession
                  ? "Ending session..."
                  : getCooldownButtonLabel(
                    "End session",
                    sessionMeta.endCooldown
                  )
                : "Leave session"}
            </Button>
          </DialogActions>
        </Dialog>
        {flashSide === "left" && <div className="flash-overlay left-flash" />}
        {flashSide === "right" && <div className="flash-overlay right-flash" />}
        <div className="modal-left-buttons">
          {loadingPerformance && (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                p: 1,
              }}
            >
              <CircularProgress
                size={22}
                sx={{ color: "#e4c878" }}
              />
            </Box>
          )}
          {performance && (
            <Tooltip
              placement="top"
              title={
                isPlaying
                  ? "Pause performance"
                  : `Play — ${performance.performer || performance.title}`
              }
              componentsProps={{
                tooltip: {
                  sx: {
                    fontSize: "12px",
                    padding: "5px 10px",
                  },
                },
              }}
            >
              <IconButton
                aria-label={isPlaying ? "Pause performance" : "Play performance"}
                sx={{
                  ...buttonStyles,
                  color: isPlaying ? "#e4c878" : "white",
                }}
                onClick={(e) => {
                  e.stopPropagation();

                  if (!isPerformanceActive) {
                    setCounter(0);
                    setAutoFollow(true);
                  }

                  togglePlayback();
                }}
              >
                {isPlaying ? (
                  <Pause fontSize="large" />
                ) : (
                  <PlayArrow fontSize="large" />
                )}
              </IconButton>
            </Tooltip>
          )}

          {performances.length > 1 && (
            <>
              <Tooltip
                placement="top"
                title="Select performance"
                componentsProps={{
                  tooltip: {
                    sx: {
                      fontSize: "12px",
                      padding: "5px 10px",
                    },
                  },
                }}
              >
                <IconButton
                  aria-label="Select performance"
                  aria-haspopup="menu"
                  aria-expanded={Boolean(performanceMenuAnchor)}
                  sx={{
                    ...buttonStyles,
                    color: "#e4c878",
                  }}
                  onClick={(event) => {
                    event.stopPropagation();

                    setPerformanceMenuAnchor(
                      event.currentTarget
                    );
                  }}
                >
                  <QueueMusic fontSize="large" />
                </IconButton>
              </Tooltip>

              <Menu
                anchorEl={performanceMenuAnchor}
                open={Boolean(performanceMenuAnchor)}
                onClose={() => setPerformanceMenuAnchor(null)}
                onClick={(event) => event.stopPropagation()}
                PaperProps={{
                  sx: {
                    backgroundColor: "#18283e",
                    color: "white",
                    minWidth: 240,
                    maxWidth: 340,
                    border: "1px solid #e4c87840",
                    borderRadius: 2,
                  },
                }}
              >
                {performances.map((item) => {
                  const isSelected =
                    item._id === selectedPerformanceId;

                  const duration =
                    formatPerformanceDuration(
                      item.durationMs
                    );

                  return (
                    <MenuItem
                      key={item._id}
                      selected={isSelected}
                      onClick={(event) => {
                        event.stopPropagation();
                        setPerformanceMenuAnchor(null);

                        if (isSelected) return;

                        if (!selectPerformance(item._id)) return;

                        setCounter(0);
                        setPreviewSlide(null);
                        setAutoFollow(true);
                      }}
                      sx={{
                        py: 1.5,
                        "&.Mui-selected": {
                          backgroundColor: "#e4c87820",
                        },
                        "&.Mui-selected:hover": {
                          backgroundColor: "#e4c87830",
                        },
                      }}
                    >
                      <ListItemIcon
                        sx={{ color: "#e4c878" }}
                      >
                        {isSelected && <Check />}
                      </ListItemIcon>

                      <ListItemText
                        primary={
                          item.performer ||
                          item.title
                        }
                        secondary={[
                          duration,
                          !item.isPublic
                            ? "Draft"
                            : "",
                        ].filter(Boolean).join(" · ")}
                        primaryTypographyProps={{
                          fontSize: "1.5rem",
                        }}
                        secondaryTypographyProps={{
                          fontSize: "1.2rem",
                          color: "#ffffff99",
                        }}
                      />
                    </MenuItem>
                  );
                })}
              </Menu>
            </>
          )}

          {canStartSession && (
            <Tooltip
              placement="top"
              componentsProps={{
                tooltip: {
                  sx: {
                    fontSize: "12px",
                    padding: "5px 10px",
                  },
                },
              }}
              title={
                startingSession
                  ? "Starting live session..."
                  : getCooldownButtonLabel(
                    "Start live session",
                    startSessionCooldown
                  )
              }
            >
              <span onClick={(event) => event.stopPropagation()}>
                <IconButton
                  aria-label={getCooldownButtonLabel(
                    "Start live session",
                    startSessionCooldown
                  )}
                  disabled={
                    startingSession ||
                    deleting ||
                    startSessionCooldown.isCoolingDown
                  }
                  onClick={handleStartSession}
                  sx={buttonStyles}
                >
                  {startingSession ? (
                    <CircularProgress size={20} sx={{ color: "white" }} />
                  ) : (
                    <CastConnectedOutlined fontSize="large" sx={{ color: "white" }} />
                  )}
                </IconButton>
              </span>
            </Tooltip>
          )}
          <SnackbarAlert
            open={showAlert}
            onClose={clearOperationAlert}
            message={alertMessage}
            type={alertType}
            persistent={alertPersistent}
          />
          {!isMobile && !forcePresentationMode && (
            <>
              {mode === "scroll" && (
                <Tooltip
                  placement="top"
                  title="Presentation Mode"
                  componentsProps={{
                    tooltip: {
                      sx: {
                        fontSize: "12px",
                        padding: "5px 10px",
                      },
                    },
                  }}
                >
                  <IconButton
                    sx={buttonStyles}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMode("presentation");
                    }}
                  >
                    <Tv fontSize="large" style={{ color: "white" }} />
                  </IconButton>
                </Tooltip>
              )}
              {mode === "presentation" && (
                <Tooltip
                  placement="top"
                  title="Reading Mode"
                  componentsProps={{
                    tooltip: {
                      sx: {
                        fontSize: "12px",
                        padding: "5px 10px",
                      },
                    },
                  }}
                >
                  <IconButton
                    sx={buttonStyles}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMode("scroll");
                    }}
                  >
                    <ArticleOutlined
                      fontSize="large"
                      style={{ color: "white" }}
                    />
                  </IconButton>
                </Tooltip>
              )}
            </>
          )}
        </div>
        <SnackbarAlert
          open={Boolean(shareNotice)}
          onClose={() => setShareNotice(null)}
          type={shareNotice?.type}
          message={shareNotice?.message}
        />
        <div
          style={{
            position: "absolute",
            top: 64,
            right: 12,
            maxWidth: "calc(100% - 24px)",
            zIndex: 2,
            pointerEvents: "none",
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-end",
            gap: 6,
          }}
        >
          {open && !isSlideshow && !isSessionMode && (
            <>
              {loadingPerformances && (
                <Box
                  role="status"
                  onClick={(event) => event.stopPropagation()}
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: 1,
                    fontSize: "12px",
                    py: 0.5,
                  }}
                >
                  <CircularProgress
                    size={14}
                    color="inherit"
                    aria-hidden="true"
                  />
                  Retrieving recordings...
                </Box>
              )}

              {detailFeedback && (
                <Alert
                  severity={detailFeedback.type || "warning"}
                  variant="outlined"
                  onClick={(event) => event.stopPropagation()}
                  sx={{
                    pointerEvents: "auto",
                    fontSize: "12px",
                    "& .MuiAlert-message": {
                      width: "100%",
                      minWidth: 0,
                    },
                  }}
                >
                  <Box sx={{ fontWeight: 600, mb: 0.5 }}>
                    Recording unavailable
                  </Box>

                  {detailFeedback.message}

                  {performances.some(
                    (item) =>
                      item._id === selectedPerformanceId &&
                      item.isPublic
                  ) ? (
                    <Box sx={{ mt: 0.5 }}>
                      <Button
                        size="small"
                        color="inherit"
                        disabled={loadingPerformance}
                        onClick={(event) => {
                          event.stopPropagation();
                          retryDetail();
                        }}
                        sx={{
                          fontSize: "11px",
                          textTransform: "none",
                        }}
                      >
                        Retry recording
                      </Button>
                    </Box>
                  ) : (
                    <Box sx={{ mt: 0.5 }}>
                      Close and reopen this nasheed to retrieve
                      your recordings again.
                    </Box>
                  )}
                </Alert>
              )}

              {publicCollectionFeedback && (
                <Alert
                  severity={publicCollectionFeedback.type || "warning"}
                  variant="outlined"
                  onClick={(event) => event.stopPropagation()}
                  sx={{
                    pointerEvents: "auto",
                    fontSize: "12px",
                    "& .MuiAlert-message": {
                      width: "100%",
                      minWidth: 0,
                    },
                  }}
                >
                  <Box sx={{ fontWeight: 600, mb: 0.5 }}>
                    Public recordings unavailable
                  </Box>

                  {publicCollectionFeedback.message}

                  <Box sx={{ mt: 0.5 }}>
                    <Button
                      size="small"
                      color="inherit"
                      disabled={loadingPerformances}
                      onClick={(event) => {
                        event.stopPropagation();
                        retryPublicCollection();
                      }}
                      sx={{
                        fontSize: "11px",
                        textTransform: "none",
                      }}
                    >
                      Retry public recordings
                    </Button>
                  </Box>
                </Alert>
              )}

              {token && user?.id && privateCollectionFeedback && (
                <Alert
                  severity={privateCollectionFeedback.type || "warning"}
                  variant="outlined"
                  onClick={(event) => event.stopPropagation()}
                  sx={{
                    pointerEvents: "auto",
                    fontSize: "12px",
                    "& .MuiAlert-message": {
                      width: "100%",
                      minWidth: 0,
                    },
                  }}
                >
                  <Box sx={{ fontWeight: 600, mb: 0.5 }}>
                    Your recordings unavailable
                  </Box>

                  {privateCollectionFeedback.message}

                  {privateCollectionFeedback.category !==
                    FEEDBACK_CATEGORIES.AUTHENTICATION && (
                      <Box sx={{ mt: 0.5 }}>
                        <Button
                          size="small"
                          color="inherit"
                          disabled={loadingPerformances}
                          onClick={(event) => {
                            event.stopPropagation();
                            retryPrivateCollection();
                          }}
                          sx={{
                            fontSize: "11px",
                            textTransform: "none",
                          }}
                        >
                          Retry your recordings
                        </Button>
                      </Box>
                    )}
                </Alert>
              )}
            </>
          )}

          {pdfCooldown.isCoolingDown && (
            <div>
              <div style={{ fontSize: "12px", marginBottom: 3 }}>
                PDF export
              </div>

              <ApiCooldownNotice
                cooldown={pdfCooldown}
                compact
              />
            </div>
          )}

          {startSessionCooldown.isCoolingDown && (
            <div>
              <div style={{ fontSize: "12px", marginBottom: 3 }}>
                Live session creation
              </div>

              <ApiCooldownNotice
                cooldown={startSessionCooldown}
                compact
              />
            </div>
          )}

          {slideshowDeleteCooldown.isCoolingDown &&
            !showDeleteDialog && (
              <div>
                <div style={{ fontSize: "12px", marginBottom: 3 }}>
                  Slideshow deletion
                </div>

                <ApiCooldownNotice
                  cooldown={slideshowDeleteCooldown}
                  compact
                />
              </div>
            )}
        </div>
        <div className="modal-right-buttons">
          {closeHostedPresentation && (
            <Tooltip
              placement="top"
              componentsProps={{
                tooltip: {
                  sx: {
                    fontSize: "12px",
                    padding: "5px 10px",
                  },
                },
              }}
              title={
                sessionMeta?.endingSession
                  ? "Ending session..."
                  : getCooldownButtonLabel(
                    "End session",
                    sessionMeta?.endCooldown
                  )
              }
            >
              <span style={{ display: "inline-flex" }}>
                <IconButton
                  aria-label={
                    sessionMeta?.endingSession
                      ? "Ending session..."
                      : getCooldownButtonLabel(
                        "End session",
                        sessionMeta?.endCooldown
                      )
                  }
                  disabled={Boolean(sessionMeta?.endBlocked)}
                  onClick={(event) => {
                    event.stopPropagation();

                    if (
                      sessionMeta?.endBlocked ||
                      sessionMeta?.canOpenEndDialog?.() === false
                    ) {
                      return;
                    }

                    setShowSessionExitDialog(true);
                  }}
                  sx={buttonStyles}
                >
                  <StopCircleOutlined fontSize="large" />
                </IconButton>
              </span>
            </Tooltip>
          )}
          {isSessionMode && sessionMeta?.onCopyLink && (
            <Tooltip
              placement="top"
              componentsProps={{
                tooltip: {
                  sx: {
                    fontSize: "12px",
                    padding: "5px 10px",
                  },
                },
              }}
              title="Copy session link"
            >
              <IconButton
                onClick={(e) => {
                  e.stopPropagation();
                  sessionMeta.onCopyLink();
                }}
                sx={buttonStyles}
              >
                <LinkOutlined fontSize="large" style={{ color: "white" }} />
              </IconButton>
            </Tooltip>
          )}
          {allowSlideshowManage && (
            <Tooltip
              placement="top"
              componentsProps={{
                tooltip: {
                  sx: {
                    fontSize: "12px",
                    padding: "5px 10px",
                  },
                },
              }}
              title="Edit slideshow"
            >
              <IconButton
                onClick={(e) => e.stopPropagation()}
                component={Link}
                to={`/create/slideshow/${_id}`}
                sx={buttonStyles}
              >
                <EditNote fontSize="large" style={{ color: "white" }} />
              </IconButton>
            </Tooltip>
          )}
          {allowSlideshowManage && (
            <Tooltip
              placement="top"
              componentsProps={{
                tooltip: {
                  sx: {
                    fontSize: "12px",
                    padding: "5px 10px",
                  },
                },
              }}
              title={getCooldownButtonLabel(
                "Delete slideshow",
                slideshowDeleteCooldown
              )}
            >
              <span style={{ display: "inline-flex" }}>
                <IconButton
                  aria-label={getCooldownButtonLabel(
                    "Delete slideshow",
                    slideshowDeleteCooldown
                  )}
                  disabled={
                    deleting ||
                    startingSession ||
                    loadingPDF ||
                    slideshowDeleteCooldown.isCoolingDown
                  }
                  onClick={(e) => {
                    e.stopPropagation();

                    if (
                      pendingDelete.current ||
                      pendingStart.current ||
                      pendingPDF.current ||
                      !allowSlideshowManage ||
                      !canExecuteWrite(lifecycleRef.current) ||
                      getApiCooldown(slideshowDeletePath, {
                        method: "DELETE",
                        auth: "required",
                      })
                    ) {
                      return;
                    }

                    setShowDeleteDialog(true);
                  }}
                  sx={buttonStyles}
                >
                  <DeleteOutline
                    fontSize="large"
                    style={{ color: "white" }}
                  />
                </IconButton>
              </span>
            </Tooltip>
          )}
          {allowEdit && (
            <Tooltip
              placement="top"
              componentsProps={{
                tooltip: {
                  sx: {
                    fontSize: "12px",
                    padding: "5px 10px",
                  },
                },
              }}
              title="Edit Nasheed"
            >
              <IconButton
                onClick={(e) => e.stopPropagation()}
                component={Link}
                to={`/${nasheed.slug}`}
                sx={buttonStyles}
              >
                <EditNote fontSize="large" style={{ color: "white" }} />
              </IconButton>
            </Tooltip>
          )}
          <Tooltip
            placement="top"
            title={
              loadingPDF
                ? "Generating PDF..."
                : getCooldownButtonLabel("Export as PDF", pdfCooldown)
            }
            componentsProps={{
              tooltip: {
                sx: {
                  fontSize: "12px",
                  padding: "5px 10px",
                },
              },
            }}
          >
            <span style={{ display: "inline-flex" }}>
              <IconButton
                aria-label={getCooldownButtonLabel(
                  "Export as PDF",
                  pdfCooldown
                )}
                sx={buttonStyles}
                onClick={handleExportPDF}
                disabled={
                  !_id ||
                  loadingPDF ||
                  deleting ||
                  pdfCooldown.isCoolingDown
                }
              >
                {loadingPDF ? (
                  <CircularProgress
                    size={24}
                    style={{ color: "white" }}
                  />
                ) : pdfCooldown.isCoolingDown ? (
                  <PictureAsPdf
                    fontSize="large"
                    sx={{ color: "rgba(255, 255, 255, 0.45)" }}
                  />
                ) : pdfGenerated ? (
                  <CheckCircleOutline
                    fontSize="large"
                    style={{ color: "#4caf50" }}
                  />
                ) : pdfFailed ? (
                  <ErrorOutline
                    fontSize="large"
                    style={{ color: "#f44336" }}
                  />
                ) : (
                  <PictureAsPdf
                    fontSize="large"
                    style={{ color: "white" }}
                  />
                )}
              </IconButton>
            </span>
          </Tooltip>

          {shareUrl && (
            <Tooltip
              title="Share nasheed"
              placement="top"
              slotProps={{ tooltip: { sx: { fontSize: "1.3rem" } } }}
            >
              <IconButton aria-label="Share nasheed" onClick={handleShare} sx={buttonStyles}>
                <ShareOutlined fontSize="large" sx={{ color: "white" }} />
              </IconButton>
            </Tooltip>
          )}
          <Tooltip
            placement="top"
            componentsProps={{
              tooltip: {
                sx: {
                  fontSize: "12px",
                  padding: "5px 10px",
                },
              },
            }}
            title={
              closeHostedPresentation
                ? getCooldownButtonLabel(
                  "Close presentation",
                  sessionMeta?.updateCooldown
                )
                : "Close"
            }
          >
            <span style={{ display: "inline-flex" }}>
              <IconButton
                sx={{
                  ...buttonStyles,
                  marginLeft:
                    isSessionMode || shareUrl || allowEdit || allowSlideshowManage
                      ? "0"
                      : "30px",
                }}
                aria-label={
                  closeHostedPresentation ? "Close presentation" : "Close"
                }
                disabled={Boolean(
                  closeHostedPresentation && disablePresentationControls
                )}
                onClick={handleCloseClick}
              >
                <Close fontSize="large" style={{ color: "white" }} />
              </IconButton>
            </span>
          </Tooltip>
        </div>
        <div className="title">
          {isSlideshow ? (
            <h1>
              <div className="modal-main-title">{engTitle}</div>

              {mode === "presentation" && (
                <div className="modal-sub-title">
                  {currentSlide?.type === "custom"
                    ? currentSlide.title
                    : currentSlide?.section?.engTitle || ""}
                </div>
              )}

            </h1>
          ) : (
            <div className="modal-nasheed-title">
              <div
                className={`modal-title-arab ${isUrduTitle(nasheed.language) ? "modal-title-urdu" : ""
                  }`}
                lang={isUrduTitle(nasheed.language) ? "ur" : "ar"}
                dir="rtl"
              >
                {arabTitle}
              </div>
              <div className="modal-title-eng">{engTitle}</div>
            </div>
          )}
          {isSessionMode && (
            <div className="modal-session-meta">
              <span>Live session</span>
              <strong className="modal-session-code">
                {sessionMeta?.sessionCode}
              </strong>
            </div>
          )}
        </div>
        {mode === "presentation" ? (
          <div className="presentation-layout">
            <div className="body presentation-body">
              {isSlideshow ? (
                renderSlideshowScreen(currentSlide)
              ) : (
                renderNasheedSlide(currentSlide, currentIndex)
              )}
            </div>

            <div
              className="presentation-footer"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="presentation-footnotes">
                {isSlideshow ? (
                  renderSlideshowFooter(currentSlide)
                ) : (
                  renderNasheedFooter()
                )}
              </div>
              {sessionMeta?.isLeader &&
                sessionMeta.updateCooldown?.isCoolingDown && (
                  <div
                    onClick={(event) => event.stopPropagation()}
                    style={{
                      width: "100%",
                      maxWidth: 600,
                      margin: "0 auto 8px",
                      textAlign: "left",
                    }}
                  >
                    <ApiCooldownNotice
                      cooldown={sessionMeta.updateCooldown}
                      compact
                    />
                  </div>
                )}
              {sessionMeta?.isLeader &&
                sessionMeta.endCooldown?.isCoolingDown && (
                  <div
                    onClick={(event) => event.stopPropagation()}
                    style={{
                      width: "100%",
                      maxWidth: 600,
                      margin: "0 auto 8px",
                      textAlign: "left",
                    }}
                  >
                    <Box sx={{ mb: 0.5, fontWeight: 600 }}>
                      Session termination
                    </Box>

                    <ApiCooldownNotice
                      cooldown={sessionMeta.endCooldown}
                      compact
                    />
                  </div>
                )}
              {sessionMeta?.isOutOfSync && (
                <div className="sync-banner">
                  <span>You are out of sync with the leader.</span>
                  <button
                    type="button"
                    className="sync-banner-button"
                    onClick={() => sessionMeta?.onSyncToLeader?.()}
                  >
                    <SyncOutlined fontSize="inherit" />
                    Sync
                  </button>
                </div>
              )}

              <div className="presentation-footer-bottom">
                {isSyncedPerformance && !disablePresentationControls && (
                  <PerformanceTimeline
                    audioRef={audioRef}
                    performance={performance}
                    seekToTime={seekToTime}
                  />
                )}
                {!isSyncedPerformance && totalScreens > 1 && !disablePresentationControls && (
                  <div className="presentation-slider">
                    {slideshowChapters.length > 1 && (
                      <div className="presentation-chapters" role="group" aria-label="Slideshow chapters">
                        {slideshowChapters.map(({ index, title }) => (
                          <Tooltip
                            key={index}
                            title={title}
                            placement="top"
                            arrow
                            slotProps={{
                              tooltip: {
                                sx: {
                                  fontSize: "1.5rem",
                                  lineHeight: 1.4,
                                  px: 1.5,
                                  py: 0.75,
                                  overflowWrap: "anywhere",
                                },
                              },
                            }}
                          >
                            <button
                              type="button"
                              className="presentation-chapter"
                              aria-label={`${title}, slide ${index + 1}`}
                              style={{ left: `${(index / (totalScreens - 1)) * 100}%` }}
                              onClick={() => {
                                if (index !== currentIndex) updatePresentationIndex(index);
                              }}
                            />
                          </Tooltip>
                        ))}
                      </div>
                    )}
                    <Slider
                      aria-label="Go to slide"
                      getAriaValueText={(slide) => `${slide} of ${totalScreens}`}
                      min={1}
                      max={totalScreens}
                      value={previewSlide ?? Math.min(currentScreen, totalScreens)}
                      valueLabelDisplay="auto"
                      onChange={(_, slide) => setPreviewSlide(slide)}
                      onChangeCommitted={(_, slide) => {
                        setPreviewSlide(null);
                        const nextIndex = slide - 1;
                        if (nextIndex !== currentIndex) updatePresentationIndex(nextIndex);
                      }}
                      onTouchCancel={() => setPreviewSlide(null)}
                      onKeyDown={(event) => {
                        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                          event.stopPropagation();
                        }
                      }}
                      sx={{
                        color: "#e4c878",
                        display: "block",
                        "& .MuiSlider-valueLabel": { fontSize: "1.5rem" },
                      }}
                    />
                  </div>
                )}
                <div className="slide-number">
                  {slideNumber(currentScreen, totalScreens)}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            <FootnotePopper
              openFootnote={openFootnote}
              anchorEl={anchorEl}
              setOpenFootnote={setOpenFootnote}
              setAnchorEl={setAnchorEl}
              footnotes={activeFootnotes}
            />
            <div
              ref={readingContainerRef}
              style={{
                backgroundColor: "inherit",
                margin: "0 auto",
              }}
              className={`text-container ${isSyncedPerformance ? "performance-reading" : ""
                }`}
              tabIndex={isSyncedPerformance ? 0 : undefined}
              onWheel={suspendAutoFollow}
              onTouchStart={handleReadingTouchStart}
              onTouchMove={handleReadingTouchMove}
              onTouchEnd={() => {
                touchStartRef.current = null;
              }}
              onTouchCancel={() => {
                touchStartRef.current = null;
              }}
              onKeyDown={handleReadingKeyDown}
              onPointerDown={handleReadingPointerDown}
            >
              <div
                style={{ border: "1px dotted white" }}
                className="body"
              >
                {isSlideshow
                  ? renderSlideshowReading()
                  : slides.map((slide, index) => {
                    const isCurrent =
                      isSyncedPerformance &&
                      index === performanceIndex;

                    return (
                      <div
                        key={slide.key || index}
                        ref={(element) => {
                          if (element) {
                            readingSlideRefs.current[index] = element;
                          } else {
                            delete readingSlideRefs.current[index];
                          }
                        }}
                        className={[
                          "translation-container",
                          isSyncedPerformance
                            ? "performance-reading-slide"
                            : "",
                          isCurrent
                            ? "performance-reading-active"
                            : "",
                        ].filter(Boolean).join(" ")}
                        aria-current={isCurrent ? "true" : undefined}
                      >
                        {isSyncedPerformance &&
                          slide.lines.length === 0 &&
                          slide.cueIndex !== -1 && (
                            <div className="performance-reading-interlude">
                              Interlude
                            </div>
                          )}

                        {renderNasheedSlide(slide, index)}

                        {isSyncedPerformance && (
                          <button
                            type="button"
                            className="performance-reading-seek"
                            onClick={(event) => {
                              event.stopPropagation();

                              if (slide.cueIndex === -1) {
                                seekToIntro(true);
                              } else {
                                seekToTime(slide.startMs, true);
                              }
                            }}
                            aria-label={
                              slide.cueIndex === -1
                                ? "Play from introduction"
                                : `Play from performance slide ${index + 1}`
                            }
                          >
                            <PlayArrow fontSize="inherit" />
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>

            {isSyncedPerformance &&
              !autoFollow &&
              performanceIndex < performanceSlides.length && (
                <button
                  type="button"
                  className="performance-resume-following"
                  onClick={(event) => {
                    event.stopPropagation();
                    resumeAutoFollow();
                  }}
                >
                  <MyLocation fontSize="inherit" />
                  Resume following
                </button>
              )}
          </>
        )}
      </Box>
    </Modal>
  );
}
