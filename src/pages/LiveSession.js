import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, Container, Dialog, DialogActions, DialogTitle,
  Stack, Typography,
} from "@mui/material";
import { Navigate, useHref, useNavigate, useParams } from "react-router-dom";
import Home from "./Home";
import Loader from "../components/Loader";
import MyModal from "../components/Modal";
import SeoHelmet from "../components/SeoHelmet";
import { useAuth } from "../components/AuthContext";
import { SnackbarAlert } from "../utils/helperFunctions";
import {
  endLiveSession, getLiveSession,
  loadLivePresentation, updateLiveSession,
} from "../utils/liveSession";
import { getSocket } from "../utils/socket";

const LiveSession = () => {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const { user, expireSession } = useAuth();
  const sharePath = useHref(`/session/${encodeURIComponent(sessionId)}`);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadedPresentation, setLoadedPresentation] = useState(null);
  const [localSlide, setLocalSlide] = useState(null);
  const [changingPresentation, setChangingPresentation] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [alert, setAlert] = useState(null);
  const writeQueue = useRef(Promise.resolve());
  const pendingSlide = useRef(null);
  const pendingChange = useRef(false);
  const routeCode = useRef(sessionId);
  routeCode.current = sessionId;

  const isLeader = Boolean(user?.id && session?.leaderUserId === user.id);
  const active = session?.isActive;
  const { nasheedId, slideshowId, presentationVersion = 0 } = session || {};
  const sourceId = nasheedId || slideshowId;
  const presentationKey = sourceId
    ? `${presentationVersion}:${nasheedId ? "nasheed" : "slideshow"}:${sourceId}`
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
    const controller = new AbortController();
    setLoading(true);
    setSession(null);
    setLocalSlide(null);
    setLoadedPresentation(null);
    setAlert(null);
    getLiveSession(sessionId, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) applySession(found);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setAlert({ type: "error", message: error.message });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [sessionId, applySession]);

  const canonicalCode = session?.sessionId;
  useEffect(() => {
    if (!canonicalCode) return;
    const socket = getSocket();
    const join = () => socket.emit("join-session", { sessionId: canonicalCode });
    const receive = (updated) => {
      if (updated.sessionId === canonicalCode) applySession(updated);
    };
    const onError = ({ message }) => setAlert({ type: "error", message });
    socket.on("connect", join);
    socket.on("session-joined", receive);
    socket.on("session-updated", receive);
    socket.on("session-ended", receive);
    socket.on("session-error", onError);
    if (socket.connected) join();
    else socket.connect();
    return () => {
      socket.emit("leave-session", { sessionId: canonicalCode });
      socket.off("connect", join);
      socket.off("session-joined", receive);
      socket.off("session-updated", receive);
      socket.off("session-ended", receive);
      socket.off("session-error", onError);
      socket.disconnect();
    };
  }, [canonicalCode, applySession]);

  useEffect(() => {
    if (!active || !presentationKey) return;
    const controller = new AbortController();
    loadLivePresentation(nasheedId, slideshowId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setLoadedPresentation({ key: presentationKey, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadedPresentation({ key: presentationKey, data: null });
          setAlert({ type: "error", message: error.message });
        }
      });
    return () => controller.abort();
  }, [active, nasheedId, slideshowId, presentationKey]);

  const reportWriteError = (error, token) => {
    if (error.status === 401) expireSession(token);
    else setAlert({ type: "error", message: error.message });
  };

  const changeSlide = (index) => {
    if (index === currentIndex || pendingChange.current) return;
    const position = { key: presentationKey, index };
    setLocalSlide(position);
    if (!isLeader) return;

    const token = localStorage.getItem("token");
    pendingSlide.current = position;
    writeQueue.current = writeQueue.current.then(async () => {
      if (pendingSlide.current !== position || pendingChange.current) return;
      try {
        const updated = await updateLiveSession(session._id, token, {
          currentSlideIndex: index, presentationVersion,
        });
        applySession(updated);
      } catch (error) {
        reportWriteError(error, token);
      } finally {
        if (pendingSlide.current === position) {
          pendingSlide.current = null;
          setLocalSlide(null);
        }
      }
    });
  };

  const changePresentation = async (presentation) => {
    if (pendingChange.current || !isLeader) return;
    pendingChange.current = true;
    pendingSlide.current = null;
    setLocalSlide(null);
    setChangingPresentation(true);
    const token = localStorage.getItem("token");
    try {
      await writeQueue.current;
      applySession(await updateLiveSession(session._id, token, { presentation }));
    } catch (error) {
      reportWriteError(error, token);
    } finally {
      pendingChange.current = false;
      setChangingPresentation(false);
    }
  };

  const handleEndSession = async () => {
    if (pendingChange.current || !isLeader) return;
    pendingChange.current = true;
    setConfirmEnd(false);
    const token = localStorage.getItem("token");
    try {
      await endLiveSession(session._id, token);
      navigate("/", { replace: true });
    } catch (error) {
      reportWriteError(error, token);
    } finally {
      pendingChange.current = false;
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

  const presentFromLibrary = (item) => {
    const type = item.type === "slideshow" ? "slideshow" : "nasheed";
    if (type === "nasheed" && !item.isPublic) {
      setAlert({ type: "error", message: "Only public nasheeds can be presented live." });
      return;
    }
    changePresentation({ type, id: item._id });
  };

  const leave = () => navigate("/");

  if (active === false) return <Navigate to="/" replace />;

  return (
    <>
      <SeoHelmet
        title={`Live session ${sessionId}`}
        description="Join a synchronized live presentation."
        url={`https://dhikrpedia.com/session/${sessionId}`}
        type="website"
      />
      <SnackbarAlert open={Boolean(alert)} onClose={() => setAlert(null)}
        message={alert?.message} type={alert?.type} />
      {loading ? <Loader /> : !active ? (
        <Container maxWidth="lg" sx={{ py: 3 }}>
          <Alert severity="error">Unable to load this live session.</Alert>
          <Button onClick={leave}>Back home</Button>
        </Container>
      ) : (
        <>
          <Stack spacing={1} sx={{
            mx: "auto", mb: 2, px: 2, py: 1,
            width: "fit-content", maxWidth: "100%", borderRadius: 2,
            bgcolor: "rgba(255,255,255,0.94)", color: "#102844",
          }}>
            <Typography variant="h4" sx={{ fontSize: "2.4rem" }}>Live session {canonicalCode}</Typography>
            <Stack direction="row" justifyContent="center" spacing={2}>
              <Button onClick={copyLink} sx={{ fontSize: "1.4rem" }}>Copy link</Button>
              {isLeader ? (
                <Button color="error" onClick={() => setConfirmEnd(true)} sx={{ fontSize: "1.4rem" }}>
                  End session
                </Button>
              ) : (
                <Button onClick={leave} sx={{ fontSize: "1.4rem" }}>Leave session</Button>
              )}
            </Stack>
            {isLeader && sourceId && !modalData && (
              <Button onClick={() => changePresentation(null)} disabled={changingPresentation}>
                Close presentation
              </Button>
            )}
          </Stack>
          {isLeader ? (
            <Home onPresent={presentFromLibrary} />
          ) : !modalData && (
            <Container maxWidth="lg">
              <Box aria-label="Presentation screen" sx={{ minHeight: "65vh", bgcolor: "#061c2e", borderRadius: 2 }} />
            </Container>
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
              disablePresentationControls={changingPresentation}
              sessionMeta={{
                sessionCode: canonicalCode,
                isLeader,
                isOutOfSync: !isLeader && isBrowsing,
                onCopyLink: copyLink,
                onEndSession: handleEndSession,
                onLeaveSession: leave,
                onClosePresentation: isLeader ? () => changePresentation(null) : null,
                onSyncToLeader: () => setLocalSlide(null),
              }}
            />
          )}
          <Dialog open={confirmEnd} onClose={() => setConfirmEnd(false)} aria-labelledby="end-live-session">
            <DialogTitle id="end-live-session" sx={{ fontSize: "1.8rem" }}>
              Are you sure you want to end the session?
            </DialogTitle>
            <DialogActions sx={{ "& .MuiButton-root": { fontSize: "1.6rem", minHeight: 44 } }}>
              <Button onClick={() => setConfirmEnd(false)}>Cancel</Button>
              <Button color="error" variant="contained" onClick={handleEndSession}>End session</Button>
            </DialogActions>
          </Dialog>
        </>
      )}
    </>
  );
};

export default LiveSession;
