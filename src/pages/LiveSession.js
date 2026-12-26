import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Alert, Box, Button, Container, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, Modal, Tooltip,
} from "@mui/material";
import { ShareOutlined, StopCircleOutlined } from "@mui/icons-material";
import { Navigate, useHref, useNavigate, useParams } from "react-router-dom";
import Home from "./Home";
import Loader from "../components/Loader";
import MyModal from "../components/Modal";
import SeoHelmet from "../components/SeoHelmet";
import { useAuth } from "../components/AuthContext";
import { SnackbarAlert } from "../utils/helperFunctions";
import {
  endLiveSession, getLiveSession, getHostedLiveSession,
  loadLivePresentation, updateLiveSession,
} from "../utils/liveSession";
import {
  createSessionSocketRecovery,
  SOCKET_RECOVERY_STATES,
} from "../utils/sessionSocketRecovery";
import { getApiCooldown } from "../utils/apiClient";
import { useApiCooldown } from "../hooks/useApiCooldown";
import ApiCooldownNotice from "../components/ApiCooldownNotice";
import { getCooldownButtonLabel } from "../utils/cooldownFeedback";
import {
  getErrorFeedback,
  FEEDBACK_CATEGORIES,
} from "../utils/errorFeedback";

const sessionUnavailable = (error) => error.status === 404 || error.status === 410;
const sessionEndedState = { liveSessionEnded: true };

const LiveSessionContent = () => {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const sharePath = useHref(`/session/${encodeURIComponent(sessionId)}`);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadedPresentation, setLoadedPresentation] = useState(null);
  const [localSlide, setLocalSlide] = useState(null);
  const [changingPresentation, setChangingPresentation] = useState(false);
  const [endingSession, setEndingSession] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [pendingJoin, setPendingJoin] = useState(null);
  const [switchingSession, setSwitchingSession] = useState(false);
  const [alert, setAlert] = useState(null);
  const [socketRecoveryState, setSocketRecoveryState] = useState(SOCKET_RECOVERY_STATES.IDLE);
  const writeQueue = useRef(Promise.resolve());
  const pendingSlide = useRef(null);
  const pendingChange = useRef(false);
  const lifecycleRef = useRef(null);
  const socketRecoveryRef = useRef(null);
  const pendingSwitch = useRef(false);

  useLayoutEffect(() => {
    const lifecycle = {
      controller: new AbortController(),
      token: localStorage.getItem("token"),
    };

    lifecycleRef.current = lifecycle;

    return () => {
      lifecycle.controller.abort();
      lifecycleRef.current = null;
      pendingSlide.current = null;
      pendingChange.current = false;
      pendingSwitch.current = false;
    };
  }, []);

  const isCurrentLifecycle = (lifecycle) =>
    Boolean(
      lifecycle &&
      lifecycleRef.current === lifecycle &&
      !lifecycle.controller.signal.aborted &&
      lifecycle.token === localStorage.getItem("token")
    );

  const canExecuteWrite = (lifecycle) =>
    Boolean(
      isCurrentLifecycle(lifecycle) &&
      lifecycle.token
    );
  const routeCode = useRef(sessionId);
  routeCode.current = sessionId;

  const isLeader = Boolean(user?.id && session?.leaderUserId === user.id);
  const active = session?.isActive;
  const sessionUpdatePath = session?._id
    ? `/live-session/${session._id}`
    : null;

  const sessionUpdateCooldown = useApiCooldown(
    sessionUpdatePath,
    {
      method: "PUT",
      auth: "required",
      enabled: Boolean(isLeader && active && sessionUpdatePath),
    }
  );

  const sessionUpdateBlocked =
    changingPresentation || sessionUpdateCooldown.isCoolingDown;

  const hasSessionUpdateCooldown = () =>
    Boolean(
      sessionUpdatePath &&
      getApiCooldown(sessionUpdatePath, {
        method: "PUT",
        auth: "required",
      })
    );
  const sessionEndPath = sessionUpdatePath;

  const hostedEndPath = pendingJoin?.hosted?._id
    ? `/live-session/${pendingJoin.hosted._id}`
    : null;

  const destinationLookupPath = pendingJoin?.target?.sessionId
    ? `/live-session/session/${encodeURIComponent(
      pendingJoin.target.sessionId
    )}`
    : null;

  const destinationLookupCooldown = useApiCooldown(
    destinationLookupPath,
    {
      method: "GET",
      auth: "none",
      enabled: Boolean(
        pendingJoin && destinationLookupPath
      ),
    }
  );

  const hasDestinationLookupCooldown = () =>
    Boolean(
      destinationLookupPath &&
      getApiCooldown(destinationLookupPath, {
        method: "GET",
        auth: "none",
      })
    );

  const sessionEndCooldown = useApiCooldown(
    sessionEndPath,
    {
      method: "DELETE",
      auth: "required",
      enabled: Boolean(isLeader && active && sessionEndPath),
    }
  );

  const hostedEndCooldown = useApiCooldown(
    hostedEndPath,
    {
      method: "DELETE",
      auth: "required",
      enabled: Boolean(pendingJoin && hostedEndPath),
    }
  );

  const hasSessionEndCooldown = (path) =>
    Boolean(
      path &&
      getApiCooldown(path, {
        method: "DELETE",
        auth: "required",
      })
    );

  const sessionEndBlocked =
    changingPresentation ||
    endingSession ||
    sessionEndCooldown.isCoolingDown;

  const sessionSwitchBlocked =
    switchingSession ||
    destinationLookupCooldown.isCoolingDown ||
    hostedEndCooldown.isCoolingDown;
  const { nasheedId, slideshowId, presentationVersion = 0 } = session || {};
  const sourceId = nasheedId || slideshowId;
  const presentationKey = sourceId
    ? `${session.sessionId}:${presentationVersion}:${nasheedId ? "nasheed" : "slideshow"}:${sourceId}`
    : null;
  const modalData = loadedPresentation?.key === presentationKey ? loadedPresentation.data : null;
  const isBrowsing = localSlide?.key === presentationKey && Boolean(presentationKey);
  const currentIndex = isBrowsing ? localSlide.index : session?.currentSlideIndex || 0;
  const shareUrl = new URL(sharePath, window.location.origin).href;

  const applySession = useCallback((updated) => {
    if (updated.sessionId.toLowerCase() !== routeCode.current.trim().toLowerCase()) return;
    setSession((previous) => {
      if (previous?.sessionId === updated.sessionId &&
        (!previous.isActive || (updated.isActive && (previous.stateVersion || 0) > (updated.stateVersion || 0)))) {
        return previous;
      }
      return updated;
    });
  }, []);


  useEffect(() => {
    const lifecycle = lifecycleRef.current;
    const controller = new AbortController();

    const isCurrent = () =>
      !controller.signal.aborted &&
      isCurrentLifecycle(lifecycle);

    setLoading(true);
    setSession(null);
    setLocalSlide(null);
    setLoadedPresentation(null);
    setAlert(null);
    setPendingJoin(null);

    const load = async () => {
      try {
        const found = await getLiveSession(
          sessionId,
          controller.signal
        );

        if (!isCurrent()) return;

        const hosted =
          user?.id && found.leaderUserId !== user.id
            ? await getHostedLiveSession(controller.signal)
            : null;

        if (!isCurrent()) return;

        if (hosted) {
          setPendingJoin({ target: found, hosted });
        } else {
          applySession(found);
        }
      } catch (error) {
        if (!isCurrent()) return;

        if (sessionUnavailable(error)) {
          navigate("/", {
            replace: true,
            state: sessionEndedState,
          });
          return;
        }

        if (error.status !== 401) {
          setAlert({
            type: "error",
            message: error.message,
          });
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
    };

    load();

    return () => controller.abort();
  }, [sessionId, user?.id, applySession, navigate]);


  const canonicalCode = session?.sessionId;

  useEffect(() => {
    if (active !== true || !canonicalCode) {
      setSocketRecoveryState(
        SOCKET_RECOVERY_STATES.IDLE
      );

      return;
    }

    const lifecycle = lifecycleRef.current;

    const recovery = createSessionSocketRecovery({
      sessionId: canonicalCode,

      isCurrent: () =>
        Boolean(
          lifecycle &&
          lifecycleRef.current === lifecycle &&
          !lifecycle.controller.signal.aborted &&
          lifecycle.token ===
          localStorage.getItem("token")
        ),

      onSession: applySession,

      onStateChange: (nextState) => {
        setSocketRecoveryState(nextState);
      },

      onError: (error) => {
        setAlert({
          type: "error",
          message: error.message,
        });
      },
    });

    socketRecoveryRef.current = recovery;

    recovery.start();

    return () => {
      if (socketRecoveryRef.current === recovery) {
        socketRecoveryRef.current = null;
      }

      recovery.dispose();
    };
  }, [active, canonicalCode, applySession]);


  useEffect(() => {
    setLoadedPresentation(null);

    if (!active || !presentationKey || !canonicalCode) {
      return;
    }

    const controller = new AbortController();

    async function load() {
      try {
        const result = await loadLivePresentation(
          canonicalCode,
          controller.signal,
        );

        if (controller.signal.aborted) return;

        const matchesSession =
          result.sessionId === canonicalCode;

        const matchesVersion =
          result.presentationVersion === presentationVersion;

        const matchesSource =
          String(result.data?._id) === String(sourceId);

        if (
          !matchesSession ||
          !matchesVersion ||
          !matchesSource
        ) {
          const error = new Error(
            "The live presentation changed.",
          );
          error.status = 409;
          throw error;
        }

        setLoadedPresentation({
          key: presentationKey,
          data: result.data,
        });
      } catch (error) {
        if (controller.signal.aborted) return;

        let presentationError = error;

        if (error.status === 409) {
          try {
            const updated = await getLiveSession(
              canonicalCode,
              controller.signal,
            );

            if (controller.signal.aborted) return;

            applySession(updated);

            if (
              (updated.presentationVersion ?? 0) !==
              presentationVersion ||
              updated.nasheedId !== nasheedId ||
              updated.slideshowId !== slideshowId
            ) {
              return;
            }
          } catch (lookupError) {
            if (controller.signal.aborted) return;

            if (sessionUnavailable(lookupError)) {
              navigate("/", {
                replace: true,
                state: sessionEndedState,
              });
              return;
            }

            presentationError = lookupError;
          }
        }

        setLoadedPresentation(null);

        setAlert({
          type: "error",
          message: presentationError.message,
        });
      }
    }

    load();

    return () => controller.abort();
  }, [
    active,
    canonicalCode,
    nasheedId,
    slideshowId,
    sourceId,
    presentationVersion,
    presentationKey,
    applySession,
    navigate,
  ]);

  const reportWriteError = (
    error,
    lifecycle,
    {
      operation = "update",
      path = sessionUpdatePath,
    } = {}
  ) => {
    if (
      !isCurrentLifecycle(lifecycle) ||
      error?.status === 401
    ) {
      return;
    }

    const feedback = getErrorFeedback(error, {
      fallbackMessage:
        "Unable to complete the live session request.",
    });

    if (!feedback) return;

    if (feedback.category === FEEDBACK_CATEGORIES.RATE_LIMIT) {
      const hasVisibleCooldown =
        operation === "update"
          ? hasSessionUpdateCooldown()
          : operation === "end" || operation === "hosted-end"
            ? hasSessionEndCooldown(path)
            : operation === "destination-lookup"
              ? hasDestinationLookupCooldown()
              : false;

      if (hasVisibleCooldown) return;

      setAlert({
        type: "warning",
        message:
          operation === "destination-lookup"
            ? "Too many session lookup requests. Please wait before trying again."
            : "Too many live session requests. Please wait before trying again.",
        persistent: false,
      });

      return;
    }

    if (feedback.category === FEEDBACK_CATEGORIES.NETWORK) {
      let message;

      switch (operation) {
        case "destination-lookup":
          message =
            "Unable to verify the destination session. " +
            "Your hosted session has not been ended by this request. " +
            "Check your connection before trying again.";
          break;

        case "hosted-end":
          message =
            "Unable to confirm whether your hosted session ended. " +
            "Check its current state before trying again.";
          break;

        case "end":
          message =
            "Unable to confirm whether the live session ended. " +
            "Check the current session state before trying again.";
          break;

        default:
          message =
            "Unable to confirm whether the live session change completed. " +
            "Check the current session state before trying again.";
      }

      setAlert({
        type: "warning",
        message,
        persistent: true,
      });

      return;
    }

    setAlert({
      type: feedback.type,
      message: feedback.message,
      persistent: feedback.persistent,
    });
  };

  const recoverSessionWrite = async (
    error,
    lifecycle,
    {
      operation = "update",
      path = sessionUpdatePath,
    } = {}
  ) => {
    if (!isCurrentLifecycle(lifecycle)) return;

    if (sessionUnavailable(error) || error.status === 409) {
      try {
        const updated = await getLiveSession(
          session.sessionId,
          lifecycle.controller.signal
        );

        if (!isCurrentLifecycle(lifecycle)) return;

        applySession(updated);

        setAlert({
          type: "warning",
          message:
            "The current live session state has been retrieved. " +
            "Review it before trying again.",
          persistent: false,
        });

        return;
      } catch (lookupError) {
        if (!isCurrentLifecycle(lifecycle)) return;

        if (sessionUnavailable(lookupError)) {
          applySession({
            ...session,
            isActive: false,
          });

          return;
        }

        if (
          lookupError?.status === 401 ||
          lookupError?.name === "AbortError"
        ) {
          return;
        }
      }
    }

    reportWriteError(error, lifecycle, {
      operation,
      path,
    });
  };

  const changeSlide = (index) => {
    if (
      index === currentIndex ||
      pendingChange.current ||
      active !== true ||
      !presentationKey ||
      !Number.isInteger(index) ||
      index < 0
    ) {
      return;
    }

    const lifecycle = lifecycleRef.current;

    if (!isCurrentLifecycle(lifecycle)) return;

    const position = {
      key: presentationKey,
      index,
    };

    // Audience navigation is local and does not consume
    // the host's authenticated write allowance.
    if (!isLeader) {
      setLocalSlide(position);
      return;
    }

    if (
      !canExecuteWrite(lifecycle) ||
      !sessionUpdatePath ||
      hasSessionUpdateCooldown()
    ) {
      return;
    }

    setLocalSlide(position);
    pendingSlide.current = position;

    writeQueue.current = writeQueue.current
      .catch(() => { })
      .then(async () => {
        if (
          !canExecuteWrite(lifecycle) ||
          pendingSlide.current !== position ||
          pendingChange.current
        ) {
          return;
        }

        try {
          // A preceding request may have established a cooldown
          // while this update was waiting in the queue.
          if (hasSessionUpdateCooldown()) return;

          const updated = await updateLiveSession(
            session,
            {
              currentSlideIndex: index,
              presentationVersion,
            },
            lifecycle.controller.signal
          );

          if (!isCurrentLifecycle(lifecycle)) return;

          applySession(updated);
        } catch (error) {
          await recoverSessionWrite(error, lifecycle);
        } finally {
          if (
            isCurrentLifecycle(lifecycle) &&
            pendingSlide.current === position
          ) {
            pendingSlide.current = null;
            setLocalSlide(null);
          }
        }
      });
  };
  const changePresentation = async (presentation) => {
    const lifecycle = lifecycleRef.current;

    if (
      pendingChange.current ||
      !isLeader ||
      active !== true ||
      !sessionUpdatePath ||
      !canExecuteWrite(lifecycle) ||
      hasSessionUpdateCooldown()
    ) {
      return;
    }

    pendingChange.current = true;
    pendingSlide.current = null;

    setLocalSlide(null);
    setChangingPresentation(true);

    try {
      await writeQueue.current.catch(() => { });

      if (!canExecuteWrite(lifecycle)) return;

      // A preceding slide update may have been rate-limited.
      if (hasSessionUpdateCooldown()) return;

      const updated = await updateLiveSession(
        session,
        { presentation },
        lifecycle.controller.signal
      );

      if (!isCurrentLifecycle(lifecycle)) return;

      applySession(updated);
    } catch (error) {
      await recoverSessionWrite(error, lifecycle);
    } finally {
      if (isCurrentLifecycle(lifecycle)) {
        pendingChange.current = false;
        setChangingPresentation(false);
      }
    }
  };

  const handleEndSession = async () => {
    const lifecycle = lifecycleRef.current;

    if (
      pendingChange.current ||
      !isLeader ||
      active !== true ||
      !sessionEndPath ||
      !canExecuteWrite(lifecycle) ||
      hasSessionEndCooldown(sessionEndPath)
    ) {
      return false;
    }

    pendingChange.current = true;
    pendingSlide.current = null;

    setLocalSlide(null);
    setChangingPresentation(true);
    setEndingSession(true);
    setAlert(null);

    try {
      await writeQueue.current.catch(() => { });

      if (!canExecuteWrite(lifecycle)) return false;

      // A preceding request may have established
      // a global API cooldown.
      if (hasSessionEndCooldown(sessionEndPath)) {
        return false;
      }

      await endLiveSession(
        session,
        lifecycle.controller.signal
      );

      if (!isCurrentLifecycle(lifecycle)) return false;

      setConfirmEnd(false);

      navigate("/", {
        replace: true,
        state: sessionEndedState,
      });

      return true;
    } catch (error) {
      await recoverSessionWrite(error, lifecycle, {
        operation: "end",
        path: sessionEndPath,
      });

      return false;
    } finally {
      if (isCurrentLifecycle(lifecycle)) {
        pendingChange.current = false;
        setChangingPresentation(false);
        setEndingSession(false);
      }
    }
  };

  const resumeHostedSession = () => {
    if (pendingSwitch.current || !pendingJoin) return;

    navigate(
      `/session/${pendingJoin.hosted.sessionId}`,
      { replace: true }
    );
  };

  const endAndJoin = async () => {
    const lifecycle = lifecycleRef.current;

    if (
      pendingSwitch.current ||
      !pendingJoin ||
      !destinationLookupPath ||
      !hostedEndPath ||
      !canExecuteWrite(lifecycle) ||
      hasDestinationLookupCooldown() ||
      hasSessionEndCooldown(hostedEndPath)
    ) {
      return;
    }

    pendingSwitch.current = true;

    setSwitchingSession(true);
    setAlert(null);

    let operation = "destination-lookup";

    try {
      const target = await getLiveSession(
        pendingJoin.target.sessionId,
        lifecycle.controller.signal
      );

      if (!canExecuteWrite(lifecycle)) return;

      // The target lookup may have established
      // a global API cooldown.
      if (hasSessionEndCooldown(hostedEndPath)) {
        return;
      }

      operation = "hosted-end";

      await endLiveSession(
        pendingJoin.hosted,
        lifecycle.controller.signal
      );

      if (!isCurrentLifecycle(lifecycle)) return;

      setPendingJoin(null);
      applySession(target);
    } catch (error) {
      reportWriteError(error, lifecycle, {
        operation,
        path:
          operation === "hosted-end"
            ? hostedEndPath
            : destinationLookupPath,
      });
    } finally {
      if (isCurrentLifecycle(lifecycle)) {
        pendingSwitch.current = false;
        setSwitchingSession(false);
      }
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setAlert({ type: "success", message: "Session link copied." });
    } catch {
      setAlert({ type: "error", message: "Unable to copy the session link." });
    }
  };

  const shareSession = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: `Live session ${canonicalCode}`, url: shareUrl });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    await copyLink();
  };

  const presentFromLibrary = (item) => {
    if (
      pendingChange.current ||
      !isLeader ||
      active !== true ||
      hasSessionUpdateCooldown()
    ) {
      return;
    }
    const type =
      item.type === "slideshow" ? "slideshow" : "nasheed";

    if (
      type === "nasheed" &&
      !item.isPublic &&
      String(item.creatorId) !== String(user?.id)
    ) {
      setAlert({
        type: "error",
        message: "You can only present public nasheeds or your own private nasheeds.",
      });
      return;
    }

    changePresentation({ type, id: item._id });
  };

  const leave = () => navigate("/");

  if (active === false) return <Navigate to="/" replace state={sessionEndedState} />;

  const hostBadge = (
    <Box className="modal-session-meta header-session-badge" role="group" aria-label="Live session">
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
        title="Share session">
        <IconButton className="header-session-share" aria-label="Share session" color="inherit" onClick={shareSession}>
          <ShareOutlined sx={{ fontSize: "2rem" }} />
        </IconButton>
      </Tooltip>
      <span className="header-session-label">Live session</span>
      <strong className="modal-session-code">{canonicalCode}</strong>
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
          endingSession
            ? "Ending session..."
            : getCooldownButtonLabel(
              "End session",
              sessionEndCooldown
            )
        }
      >
        <span style={{ display: "inline-flex" }}>
          <IconButton
            className="header-session-end"
            aria-label={getCooldownButtonLabel(
              "End session",
              sessionEndCooldown
            )}
            color="inherit"
            disabled={sessionEndBlocked}
            onClick={() => {
              if (
                pendingChange.current ||
                hasSessionEndCooldown(sessionEndPath)
              ) {
                return;
              }

              setConfirmEnd(true);
            }}
          >
            <StopCircleOutlined sx={{ fontSize: "2rem" }} />
          </IconButton>
        </span>
      </Tooltip>
    </Box>
  );
  const headerSlot = isLeader ? document.getElementById("header-session-slot") : null;

  return (
    <>
      <SeoHelmet
        title={`Live session ${sessionId}`}
        description="Join a synchronized live presentation."
        url={`https://dhikrpedia.com/session/${sessionId}`}
        type="website"
      />
      <SnackbarAlert
        open={Boolean(alert)}
        onClose={() => setAlert(null)}
        message={alert?.message}
        type={alert?.type}
        persistent={Boolean(alert?.persistent)}
      />
      {loading ? <Loader /> : pendingJoin ? (
        <Dialog open onClose={resumeHostedSession} aria-labelledby="switch-live-session">
          <DialogTitle id="switch-live-session" sx={{ fontSize: "1.8rem" }}>
            End your current session and join?
          </DialogTitle>
          <DialogContent sx={{ fontSize: "1.5rem" }}>
            Joining this session will end the one you're hosting
            and return your viewers to the home page.

            {destinationLookupCooldown.isCoolingDown && (
              <Box sx={{ mt: 2 }}>
                <Box sx={{ mb: 0.5, fontWeight: 600 }}>
                  Destination lookup
                </Box>

                <ApiCooldownNotice
                  cooldown={destinationLookupCooldown}
                />
              </Box>
            )}

            {hostedEndCooldown.isCoolingDown && (
              <Box sx={{ mt: 2 }}>
                <Box sx={{ mb: 0.5, fontWeight: 600 }}>
                  Hosted session termination
                </Box>

                <ApiCooldownNotice
                  cooldown={hostedEndCooldown}
                />
              </Box>
            )}
          </DialogContent>
          <DialogActions sx={{ "& .MuiButton-root": { fontSize: "1.5rem", minHeight: 44, textTransform: "none" } }}>
            <Button disabled={switchingSession} onClick={resumeHostedSession}>Cancel</Button>
            <Button
              disabled={sessionSwitchBlocked}
              color="error"
              variant="contained"
              onClick={endAndJoin}
            >
              {switchingSession
                ? "Switching session..."
                : getCooldownButtonLabel(
                  "End and Join",
                  destinationLookupCooldown.retryAfter >
                    hostedEndCooldown.retryAfter
                    ? destinationLookupCooldown
                    : hostedEndCooldown
                )}
            </Button>
          </DialogActions>
        </Dialog>
      ) : !active ? (
        <Container maxWidth="lg" sx={{ py: 3 }}>
          <Alert severity="error">Unable to load this live session.</Alert>
          <Button onClick={leave}>Back home</Button>
        </Container>
      ) : (
        <>
          {isLeader ? (
            <>
              {headerSlot ? createPortal(hostBadge, headerSlot) : hostBadge}
              {!modalData && (
                <Container maxWidth="lg" sx={{ pt: 2 }}>
                  <ApiCooldownNotice cooldown={sessionUpdateCooldown} />
                </Container>
              )}
              {!modalData && sessionEndCooldown.isCoolingDown && (
                <Container maxWidth="lg" sx={{ pt: 2 }}>
                  <Box sx={{ mb: 0.5, fontWeight: 600 }}>
                    Session termination
                  </Box>

                  <ApiCooldownNotice cooldown={sessionEndCooldown} />
                </Container>
              )}
              {sourceId && !modalData && (
                <Button
                  onClick={() => changePresentation(null)}
                  disabled={sessionUpdateBlocked}
                >
                  {getCooldownButtonLabel(
                    "Close presentation",
                    sessionUpdateCooldown
                  )}
                </Button>
              )}
              <Home
                onPresent={presentFromLibrary}
                presentationDisabled={sessionUpdateBlocked}
              />
            </>
          ) : !modalData && (
            <Modal open>
              <Box className="modal" role="dialog" aria-modal="true" aria-label="Presentation screen" />
            </Modal>
          )}
          {modalData && (
            <MyModal
              key={presentationKey}
              open
              onClose={leave}
              nasheed={modalData}
              presentationIndex={currentIndex}
              onPresentationIndexChange={changeSlide}
              forcePresentationMode
              disablePresentationControls={
                changingPresentation ||
                (isLeader && sessionUpdateCooldown.isCoolingDown)
              }
              sessionMeta={{
                sessionCode: canonicalCode,
                isLeader,
                updateCooldown: sessionUpdateCooldown,
                endCooldown: sessionEndCooldown,
                endingSession,
                endBlocked: sessionEndBlocked,
                endBusy: changingPresentation,
                canOpenEndDialog: () =>
                  !pendingChange.current &&
                  !hasSessionEndCooldown(sessionEndPath),
                canDismissEndDialog: () => !pendingChange.current,
                isOutOfSync: !isLeader && isBrowsing,
                onCopyLink: copyLink,
                onEndSession: handleEndSession,
                socketRecoveryState,
                onLeaveSession: leave,
                onClosePresentation: isLeader ? () => changePresentation(null) : null,
                onSyncToLeader: () => setLocalSlide(null),
              }}
            />
          )}
          <Dialog
            open={confirmEnd}
            onClose={() => {
              if (!pendingChange.current) {
                setConfirmEnd(false);
              }
            }}
            aria-labelledby="end-live-session"
          >
            <DialogTitle
              id="end-live-session"
              sx={{ fontSize: "1.8rem" }}
            >
              Are you sure you want to end the session?
            </DialogTitle>

            {sessionEndCooldown.isCoolingDown && (
              <DialogContent>
                <ApiCooldownNotice cooldown={sessionEndCooldown} />
              </DialogContent>
            )}

            <DialogActions
              sx={{
                "& .MuiButton-root": {
                  fontSize: "1.6rem",
                  minHeight: 44,
                },
              }}
            >
              <Button
                disabled={changingPresentation}
                onClick={() => {
                  if (!pendingChange.current) {
                    setConfirmEnd(false);
                  }
                }}
              >
                Cancel
              </Button>

              <Button
                color="error"
                variant="contained"
                disabled={sessionEndBlocked}
                onClick={handleEndSession}
              >
                {endingSession
                  ? "Ending session..."
                  : getCooldownButtonLabel(
                    "End session",
                    sessionEndCooldown
                  )}
              </Button>
            </DialogActions>
          </Dialog>
        </>
      )}
    </>
  );
};

const LiveSession = () => {
  const { user } = useAuth();
  const { sessionId } = useParams();

  return (
    <LiveSessionContent
      key={`${user?.id || "anonymous"}:${sessionId}`}
    />
  );
};

export default LiveSession;
