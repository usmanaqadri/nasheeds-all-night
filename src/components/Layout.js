import { GoogleOAuthProvider } from "@react-oauth/google";
import Header from "./Header";
import { useLocation } from "react-router-dom";
import minaret from "../assets/imgs/minaret.jpg";

export default function Layout({ children }) {
  const location = useLocation();

  const isHome = location.pathname === "/";

  return (
    <GoogleOAuthProvider clientId={process.env.REACT_APP_GOOGLE_CLIENT_ID}>
      <div
        key={isHome ? "home" : "other"}
        className="App"
        style={{
          backgroundImage: isHome ? minaret : "none",
        }}
      >
        <Header isHome={isHome} />
        {children}
      </div>
    </GoogleOAuthProvider>
  );
}
