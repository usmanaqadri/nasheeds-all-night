import { useEffect, useRef, useState } from "react";
import {
  Avatar,
  Box,
  Button,
  Collapse,
  Divider,
  IconButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Menu,
  MenuItem,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  CastConnectedOutlined,
  ExpandMore,
  HomeOutlined,
  LibraryAddOutlined,
  LoginOutlined,
  LogoutOutlined,
  Menu as MenuIcon,
  MeetingRoomOutlined,
  SlideshowOutlined,
} from "@mui/icons-material";
import { useGoogleLogin } from "@react-oauth/google";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { baseURL } from "../utils/constants";
import { createLiveSession, getHostedLiveSession } from "../utils/liveSession";
import { handleGoogleLogin, SnackbarAlert } from "../utils/helperFunctions";

const createActions = [
  { path: "/create/nasheed", label: "New Nasheed", Icon: LibraryAddOutlined },
  { path: "/create/slideshow", label: "New Slideshow", Icon: SlideshowOutlined },
  { path: "/create/session", label: "Host a session", Icon: CastConnectedOutlined },
];

export default function HeaderMenu({ isHome }) {
  const { loggedIn, user, signOut, setLoggedIn, setUser, expireSession } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [hostedSession, setHostedSession] = useState(null);
  const [startingSession, setStartingSession] = useState(false);
  const [hostError, setHostError] = useState("");
  const [anchorEl, setAnchorEl] = useState(null);
  const [tooltipPath, setTooltipPath] = useState(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [sessionCode, setSessionCode] = useState("");
  const [joinError, setJoinError] = useState("");
  const [checkingCode, setCheckingCode] = useState(false);
  const pendingJoin = useRef(null);
  const codeInput = useRef(null);
  const open = Boolean(anchorEl);
  const accountName = user?.name || user?.email || "Account";

  const login = useGoogleLogin({
    onSuccess: ({ code }) => handleGoogleLogin(code, setLoggedIn, setUser),
    flow: "auth-code",
    onError: (err) => console.log("Login Failed:", err),
  });

  useEffect(() => () => pendingJoin.current?.abort(), []);

  useEffect(() => {
    if (!open || !user?.id) return;
    const controller = new AbortController();
    getHostedLiveSession(user.id, controller.signal)
      .then((session) => {
        if (!controller.signal.aborted) setHostedSession(session);
      })
      .catch(() => {
        if (!controller.signal.aborted) setHostedSession(null);
      });
    return () => controller.abort();
  }, [open, user?.id]);

  const resetJoinValidation = () => {
    pendingJoin.current?.abort();
    pendingJoin.current = null;
    setCheckingCode(false);
    setJoinError("");
  };

  const closeMenu = () => {
    resetJoinValidation();
    setTooltipPath(null);
    setAnchorEl(null);
    setJoinOpen(false);
    setSessionCode("");
  };

  const navigateFromMenu = (path) => {
    closeMenu();
    navigate(path);
  };

  const handleHostSession = async () => {
    if (startingSession || hostedSession) return;
    const token = localStorage.getItem("token");
    if (!token) {
      closeMenu();
      setHostError("Sign in first to start a live session.");
      return;
    }

    setStartingSession(true);
    setHostError("");
    closeMenu();
    try {
      const sessionId = await createLiveSession(null, token);
      navigate(`/session/${sessionId}`);
    } catch (error) {
      if (error.status === 401) {
        expireSession(token);
        setHostError("Your sign-in expired. Sign in again to continue.");
      } else {
        setHostError(error.message || "Failed to create live session.");
      }
    } finally {
      setStartingSession(false);
    }
  };

  const handleJoinFormKeyDown = (event) => {
    if (event.key === "Escape") return;

    if (event.key === "Tab") {
      const fromInput = event.target === codeInput.current;
      const staysInForm = fromInput
        ? !event.shiftKey && Boolean(sessionCode.trim())
        : event.shiftKey;
      if (!staysInForm) return;
    }

    // Keep typing and movement within the form out of the menu's key handler.
    event.stopPropagation();
  };

  const handleJoin = async (event) => {
    event.preventDefault();
    const code = sessionCode.trim();
    if (!code || pendingJoin.current) return;

    const controller = new AbortController();
    pendingJoin.current = controller;
    setCheckingCode(true);
    setJoinError("");

    try {
      const response = await fetch(
        `${baseURL}/live-session/session/${encodeURIComponent(code)}`,
        { signal: controller.signal },
      );

      let errorMessage;
      if (response.status === 404) {
        errorMessage = "No session with that code.";
      } else {
        if (!response.ok) throw new Error("Session lookup failed.");

        const { foundLiveSession } = await response.json();
        if (!foundLiveSession) {
          errorMessage = "No session with that code.";
        } else if (!foundLiveSession.isActive) {
          errorMessage = "This live session has ended.";
        }
      }

      if (controller.signal.aborted) return;
      if (errorMessage) {
        setJoinError(errorMessage);
        codeInput.current?.focus();
      } else {
        navigateFromMenu(`/session/${encodeURIComponent(code)}`);
      }
    } catch {
      if (!controller.signal.aborted) {
        setJoinError("Couldn’t check the code. Try again.");
        codeInput.current?.focus();
      }
    } finally {
      if (pendingJoin.current === controller) {
        pendingJoin.current = null;
        setCheckingCode(false);
      }
    }
  };

  return (
    <>
      <IconButton
        id="main-menu-button"
        aria-label="Main menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? "main-menu" : undefined}
        onClick={(event) => setAnchorEl(event.currentTarget)}
        sx={{
          mr: "10px",
          width: 48,
          height: 48,
          border: "1px solid rgba(255,255,255,0.65)",
          borderRadius: 2,
          color: "#fff",
          backgroundColor: "#102844",
          boxShadow: "0 2px 8px rgba(0,0,0,0.28)",
          "&:hover, &[aria-expanded='true']": { backgroundColor: "#214466" },
          "&.Mui-focusVisible": { outline: "2px solid #1f4b99", outlineOffset: 2 },
        }}
      >
        <MenuIcon sx={{ fontSize: "3rem" }} />
      </IconButton>

      <Menu
        anchorEl={anchorEl}
        open={open}
        onClose={closeMenu}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        MenuListProps={{ id: "main-menu", "aria-labelledby": "main-menu-button" }}
        PaperProps={{
          sx: {
            mt: 1,
            width: 272,
            borderRadius: 2,
            backgroundColor: isHome ? "#222" : "white",
            color: isHome ? "white" : "#222",
            "& .MuiMenuItem-root": {
              minHeight: 48,
              "&:hover": { backgroundColor: isHome ? "#333" : "#f5f5f5" },
            },
            "& .MuiListItemIcon-root": {
              color: "inherit",
              "& .MuiSvgIcon-root": { fontSize: "2rem" },
            },
            "& .MuiListItemText-primary": {
              fontSize: "1.6rem",
              fontWeight: 500,
            },
          },
        }}
      >
        {loggedIn && (
          <ListSubheader
            disableSticky
            role="presentation"
            sx={{
              px: 2,
              py: 1,
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              color: "inherit",
              backgroundColor: "inherit",
            }}
          >
            <Avatar src={user?.picture} alt={accountName}>
              {accountName.charAt(0)}
            </Avatar>
            <Typography sx={{ fontSize: "1.8rem", fontWeight: 600, overflowWrap: "anywhere" }}>
              {accountName}
            </Typography>
          </ListSubheader>
        )}
        {loggedIn && <Divider />}
        {!isHome && (
          <MenuItem onClick={() => navigateFromMenu("/")}>
            <ListItemIcon><HomeOutlined /></ListItemIcon>
            <ListItemText primary="Home" />
          </MenuItem>
        )}
        {loggedIn && hostedSession && pathname !== `/session/${hostedSession.sessionId}` && (
          <MenuItem onClick={() => navigateFromMenu(`/session/${hostedSession.sessionId}`)}>
            <ListItemIcon><CastConnectedOutlined /></ListItemIcon>
            <ListItemText primary="Resume hosted session" />
          </MenuItem>
        )}
        {createActions.map(({ path, label, Icon }) => {
          const isHostAction = path === "/create/session";
          const alreadyHosting = isHostAction && Boolean(hostedSession);
          const contents = (
            <>
              <ListItemIcon><Icon /></ListItemIcon>
              <ListItemText primary={label} />
            </>
          );

          return loggedIn && !alreadyHosting ? (
            <MenuItem
              key={path}
              disabled={isHostAction && startingSession}
              onClick={isHostAction ? handleHostSession : () => navigateFromMenu(path)}
            >
              {contents}
            </MenuItem>
          ) : (
            <MenuItem key={path} disabled sx={{ p: 0 }}>
              <Tooltip
                describeChild
                title={alreadyHosting && loggedIn ? "You’re already hosting a live session" : "Sign in to access this feature"}
                placement="top"
                disableTouchListener
                disableInteractive
                open={tooltipPath === path}
                onOpen={() => setTooltipPath(path)}
                onClose={() => setTooltipPath((current) => current === path ? null : current)}
                slotProps={{ tooltip: { sx: { fontSize: "1.3rem" } } }}
              >
                <Box
                  onClick={() => setTooltipPath(path)}
                  sx={{ display: "flex", alignItems: "center", flex: 1, alignSelf: "stretch", px: 2, pointerEvents: "auto" }}
                >
                  {contents}
                </Box>
              </Tooltip>
            </MenuItem>
          );
        })}
        <MenuItem
          aria-expanded={joinOpen}
          aria-controls={joinOpen ? "join-session-form" : undefined}
          onClick={() => {
            setTooltipPath(null);
            if (joinOpen) resetJoinValidation();
            setJoinOpen(!joinOpen);
          }}
        >
          <ListItemIcon><MeetingRoomOutlined /></ListItemIcon>
          <ListItemText primary="Join live session" />
          <ExpandMore
            sx={{
              fontSize: "2rem",
              transform: joinOpen ? "rotate(180deg)" : "none",
              transition: "transform 180ms ease",
            }}
          />
        </MenuItem>
        <Collapse
          component="li"
          role="presentation"
          in={joinOpen}
          timeout={180}
          unmountOnExit
          onEntered={() => codeInput.current?.focus()}
        >
          <Box
            id="join-session-form"
            component="form"
            onSubmit={handleJoin}
            onKeyDown={handleJoinFormKeyDown}
            sx={{ px: 2, pt: 0.5, pb: 1.5 }}
          >
            <Typography
              id="join-session-instructions"
              sx={{ mb: 1, fontSize: "1.3rem" }}
            >
              At a gathering? Enter the code your host shared to follow along.
            </Typography>
            <Box sx={{ display: "flex", gap: 1 }}>
              <TextField
                id="join-session-code"
                inputRef={codeInput}
                error={Boolean(joinError)}
                inputProps={{
                  "aria-describedby": joinError
                    ? "join-session-instructions join-session-error"
                    : "join-session-instructions",
                }}
                fullWidth
                size="small"
                autoComplete="off"
                label="Session code"
                value={sessionCode}
                onChange={(event) => {
                  resetJoinValidation();
                  setSessionCode(event.target.value);
                }}
                sx={{
                  minWidth: 0,
                  "& .MuiInputBase-root, & .MuiInputLabel-root": {
                    fontSize: "1.4rem",
                    color: "inherit",
                  },
                  "& .MuiOutlinedInput-notchedOutline": {
                    borderColor: isHome && !joinError ? "#888" : undefined,
                  },
                  "& .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline": {
                    borderColor: isHome && !joinError ? "#bbb" : undefined,
                  },
                }}
              />
              <Button
                type="submit"
                variant="contained"
                disabled={!sessionCode.trim() || checkingCode}
                sx={{
                  fontSize: "1.4rem",
                  textTransform: "none",
                  "@keyframes shakeJoinButton": {
                    "25%, 75%": { transform: "translateX(-3px)" },
                    "50%": { transform: "translateX(3px)" },
                  },
                  "@media (prefers-reduced-motion: no-preference)": {
                    animation: joinError ? "shakeJoinButton 220ms ease-in-out" : "none",
                  },
                  "&.Mui-disabled": isHome ? { color: "#aaa", bgcolor: "#383838" } : {},
                }}
              >
                Join
              </Button>
            </Box>
            {joinError && (
              <Typography
                id="join-session-error"
                role="alert"
                sx={{ mt: 0.5, fontSize: "1.3rem", color: isHome ? "#ff8a80" : "error.main" }}
              >
                {joinError}
              </Typography>
            )}
          </Box>
        </Collapse>
        <Divider />
        {loggedIn ? (
          <MenuItem onClick={() => {
            closeMenu();
            signOut();
          }}>
            <ListItemIcon><LogoutOutlined /></ListItemIcon>
            <ListItemText primary="Sign out" />
          </MenuItem>
        ) : (
          <MenuItem onClick={() => {
            login();
            closeMenu();
          }}>
            <ListItemIcon><LoginOutlined /></ListItemIcon>
            <ListItemText primary="Sign in" />
          </MenuItem>
        )}
      </Menu>

      <SnackbarAlert type="error" message={hostError} open={Boolean(hostError)} onClose={() => setHostError("")} />
    </>
  );
}
