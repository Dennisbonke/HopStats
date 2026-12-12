import "./Explorer.css";
import { NavLink, Outlet, useLocation } from "react-router-dom";

export default function ExplorerLayout() {
  const location = useLocation();
  return (
    <div className="explorer-page">
      <div className="page-heading">
        <h2>Explorer</h2>
        <p>
          Browse your imported check-ins and explore the beers, breweries and
          styles in your history.
        </p>
      </div>
      <nav className="explorer-tabs" aria-label="Explorer sections">
        <NavLink
          to="/explore/beers"
          aria-current={
            location.pathname.startsWith("/explore/beers") ? "page" : undefined
          }
        >
          Beers
        </NavLink>
        <NavLink to="/explore/breweries">Breweries</NavLink>
        <NavLink to="/explore/styles">Styles</NavLink>
        <NavLink to="/explore/checkins">Check-ins</NavLink>
      </nav>
      {["/explore/styles", "/explore/styles/completion"].includes(
        location.pathname,
      ) && (
        <nav className="explorer-tabs" aria-label="Styles views">
          <NavLink to="/explore/styles" end>
            Catalogue
          </NavLink>
          <NavLink to="/explore/styles/completion" end>
            Completion
          </NavLink>
        </nav>
      )}
      <Outlet />
    </div>
  );
}
