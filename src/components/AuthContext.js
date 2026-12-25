import { jwtDecode } from "jwt-decode";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import { SnackbarAlert } from "../utils/helperFunctions";
import { AUTH_EXPIRED_EVENT } from "../utils/apiClient";

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loggedIn, setLoggedIn] = useState(false);
  const [showExpiredNotice, setShowExpiredNotice] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (token) {
      try {
        const decoded = jwtDecode(token);
        if (typeof decoded.exp === "number" && decoded.exp <= Date.now() / 1000) {
          localStorage.removeItem("token");
          setShowExpiredNotice(true);
        } else {
          setUser(decoded);
          setLoggedIn(true);
        }
      } catch (err) {
        console.error("Invalid token");
        localStorage.removeItem("token");
        setUser(null);
        setLoggedIn(false);
      }
    } else {
      setLoggedIn(false);
    }
  }, []);

  const signOut = useCallback(() => {
    localStorage.removeItem("token");
    setLoggedIn(false);
    setUser(null);
  }, []);

  const expireSession = useCallback((token) => {
    if (token !== localStorage.getItem("token")) return;

    signOut();
    setShowExpiredNotice(true);
  }, [signOut]);

  useEffect(() => {
    const handleAuthExpired = (event) => {
      expireSession(event.detail?.token);
    };

    window.addEventListener(
      AUTH_EXPIRED_EVENT,
      handleAuthExpired
    );

    return () => {
      window.removeEventListener(
        AUTH_EXPIRED_EVENT,
        handleAuthExpired
      );
    };
  }, [expireSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        loggedIn,
        setLoggedIn,
        signOut,
        expireSession,
      }}
    >
      {children}
      <SnackbarAlert
        open={showExpiredNotice}
        onClose={() => setShowExpiredNotice(false)}
        type="warning"
        message="Your sign-in expired. Sign in again to continue."
      />
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
