import { Link } from "react-router-dom";
import HeaderMenu from "./HeaderMenu";

function Header({ isHome }) {
  return (
    <header className="app-header">
      <div id="header-session-slot" />
      <div className="app-header-title">
        <h1 className="title">
          <Link
            style={{
              textDecoration: "none",
              color: isHome ? "white" : "inherit",
            }}
            to={`/`}
          >
            dhikrpedia
          </Link>
        </h1>
      </div>
      <div className="app-header-menu">
        <HeaderMenu isHome={isHome} />
      </div>
    </header>
  );
}

export default Header;
