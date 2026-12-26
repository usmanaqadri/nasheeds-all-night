import { jwtDecode } from "jwt-decode";
import { Alert, Snackbar } from "@mui/material";
import { apiRequest, ApiError } from "./apiClient";
import { getFeedbackAutoHideDuration } from "./errorFeedback";

export const alphabetize = (a, b) =>
  a.engTitle
    .replace(/Ṣ/g, "S")
    .replace(/Ṭ/g, "T")
    .replace(/ʿ/g, "")
    .replace(/Ā/g, "A")
    .replace(/Ḥ/g, "H")
    .replace(/Ī/g, "I") >
    b.engTitle
      .replace(/Ṣ/g, "S")
      .replace(/Ṭ/g, "T")
      .replace(/ʿ/g, "")
      .replace(/Ā/g, "A")
      .replace(/Ḥ/g, "H")
      .replace(/Ī/g, "I")
    ? 1
    : -1;

export const removeDiacritics = (str) => {
  return str
    .replace(/[Ā]/g, "A")
    .replace(/[ā]/g, "a")
    .replace(/[Ḍ]/g, "D")
    .replace(/[ḍ]/g, "d")
    .replace(/[Ē]/g, "E")
    .replace(/[ē]/g, "e")
    .replace(/[Ḥ]/g, "H")
    .replace(/[ḥ]/g, "h")
    .replace(/[Ī]/g, "I")
    .replace(/[ī]/g, "i")
    .replace(/[Ṅ]/g, "N")
    .replace(/[ṅ]/g, "n")
    .replace(/[Ō]/g, "O")
    .replace(/[ō]/g, "o")
    .replace(/[Ṛ]/g, "R")
    .replace(/[ṛ]/g, "r")
    .replace(/[Ṣ]/g, "S")
    .replace(/[ṣ]/g, "s")
    .replace(/[Ṭ]/g, "T")
    .replace(/[ṭ]/g, "t")
    .replace(/[Ū]/g, "U")
    .replace(/[ū]/g, "u")
    .replace(/[ʾʿ]/g, "'");
};

export const handleGoogleLogin = async (
  code,
  setLoggedIn,
  setUser,
  onFailure
) => {
  try {
    const data = await apiRequest("/user/auth", {
      auth: "none",
      method: "POST",
      body: { code },
    });

    if (
      typeof data?.token !== "string" ||
      !data.token.trim()
    ) {
      throw new ApiError(
        "The sign-in response was invalid.",
        200,
        null,
        {
          code: "INVALID_AUTH_RESPONSE",
          retryable: false,
        }
      );
    }

    const user = jwtDecode(data.token);

    localStorage.setItem("token", data.token);

    setUser(user);
    setLoggedIn(true);

    return true;
  } catch (error) {
    const failure =
      error instanceof ApiError
        ? error
        : new ApiError(
          "Could not complete sign-in. Please try again.",
          0,
          null,
          {
            code: "SIGN_IN_FAILED",
            retryable: false,
          }
        );

    console.warn("Sign-in failed:", failure.code);

    if (typeof onFailure === "function") {
      try {
        onFailure(failure);
      } catch {
        console.warn("Sign-in failure handler failed.");
      }
    }

    return false;
  }
};

export const SnackbarAlert = ({
  type,
  message,
  open,
  onClose,
  persistent = false,
  autoHideDuration,
}) => {
  const severity = [
    "success",
    "info",
    "warning",
    "error",
  ].includes(type)
    ? type
    : "error";

  const duration = persistent
    ? null
    : autoHideDuration !== undefined
      ? autoHideDuration
      : getFeedbackAutoHideDuration(severity);

  const handleClose = (event, reason) => {
    if (reason === "clickaway") {
      return;
    }

    onClose?.(event, reason);
  };

  return (
    <Snackbar
      open={Boolean(open)}
      autoHideDuration={duration}
      onClose={handleClose}
      anchorOrigin={{
        vertical: "top",
        horizontal: "center",
      }}
    >
      <Alert
        onClose={onClose ? handleClose : undefined}
        severity={severity}
        variant="filled"
        role={
          severity === "error" ||
            severity === "warning"
            ? "alert"
            : "status"
        }
        sx={{
          fontSize: "1.3rem",
          overflowWrap: "anywhere",
        }}
      >
        {message}
      </Alert>
    </Snackbar>
  );
};
