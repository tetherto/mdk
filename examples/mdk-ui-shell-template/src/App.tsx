import {
  useInstalledAppUis,
  useTokenPolling,
} from "@tetherto/mdk-react-adapter";
import {
  AppHeader,
  appPageSidebarItems,
  Sidebar,
  sidebarActiveId,
} from "@tetherto/mdk-react-devkit";
import { CoPilot } from "@tetherto/mdk-ui-agent";
import { useMemo } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";

import { AppHeaderContent } from "./apps/AppHeaderContent";
import { useShowCoPilot } from "./apps/agent";
import { headerBrandApp } from "./apps/brand";
import { HeaderBrand } from "./components/HeaderBrand";
import { UserMenu } from "./components/UserMenu";
import { AUTH_BYPASS } from "./constants/env";
import { getNavIcon } from "./constants/navigation";
import { ROUTE_PATHS } from "./constants/routes";
import { ROUTES } from "./routes";

import "./App.scss";

// The sidebar is derived from the ROUTES registry — the single source of truth
// for feature pages — followed by the installed apps' pages, read at runtime
// from the app list this dashboard serves (/app-ui.json). A bare shell only shows Home; each added page or installed
// app appears here automatically (hidden deep-link routes are skipped).

// Matches the phone breakpoint in App.scss. On a phone an expanded sidebar
// leaves the page a sliver, so it starts collapsed there; a choice the user
// makes with the toggle is remembered and wins on later loads.
const PHONE_MEDIA_QUERY = "(max-width: 768px)";
const startsExpanded = (): boolean =>
  typeof window === "undefined" || !window.matchMedia(PHONE_MEDIA_QUERY).matches;

export const App = () => {
  const navigate = useNavigate();
  const location = useLocation();

  // Keeps the session token fresh; clears it on a 401 / 500 and bounces back
  // to /signin via `onSessionEnded`. Disabled under AUTH_BYPASS so the stub
  // session is never torn down against a missing OAuth backend.
  useTokenPolling({
    enabled: AUTH_BYPASS ? false : undefined,
    onSessionEnded: () => {
      void navigate(ROUTE_PATHS.SIGN_IN, { replace: true });
    },
  });

  const { apps } = useInstalledAppUis();
  // The app the header belongs to: its name next to the lockup, and its own
  // header content in the middle.
  const headerApp = headerBrandApp(apps, location.pathname);
  const showCoPilot = useShowCoPilot();

  const sidebarItems = useMemo(
    () => [
      {
        id: ROUTE_PATHS.HOME,
        label: "Home",
        icon: getNavIcon(ROUTE_PATHS.HOME),
      },
      ...ROUTES.filter((route) => !route.hidden).map((route) => ({
        id: route.path,
        label: route.label,
        icon: getNavIcon(route.path),
      })),
      ...appPageSidebarItems(apps, getNavIcon),
    ],
    [apps],
  );

  return (
    <div className="mdk-ui-shell-root">
      <AppHeader
        // The MDK lockup with the name of the app a page belongs to (or of the
        // only installed app); the shell's own name otherwise.
        logo={<HeaderBrand app={headerApp} />}
        actions={
          <UserMenu
            onSignOut={() => {
              void navigate(ROUTE_PATHS.SIGN_IN, { replace: true });
            }}
          />
        }
      >
        {/* That app's own header content, such as its stats bar. */}
        <AppHeaderContent app={headerApp} />
      </AppHeader>

      <div className="mdk-ui-shell-content">
        <Sidebar
          items={sidebarItems}
          activeId={sidebarActiveId(sidebarItems, location.pathname, location.search)}
          onItemClick={(item) => {
            void navigate(item.id);
          }}
          defaultExpanded={startsExpanded()}
        />

        <div className="mdk-ui-shell-outlet">
          <main className="mdk-ui-shell-main">
            <Outlet />
          </main>
        </div>
      </div>

      {/*
        The operator co-pilot. Mounted once here rather than on a route, so it
        stays available whichever page is showing — it answers about the fleet,
        not about the page. Delete this line and `showCoPilot` above to remove it.

        It talks to the Gateway's `/agent/*` routes, which the agent app serves,
        so it appears only when the stack installs `@tetherto/mdk-app-agent`
        (add it to `mdk.yaml`). `VITE_AGENT_COPILOT=true` mounts it regardless.
      */}
      {showCoPilot && <CoPilot />}
    </div>
  );
};

export default App;
