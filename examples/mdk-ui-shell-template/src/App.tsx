import {
  useInstalledAppUis,
  useTokenPolling,
} from "@tetherto/mdk-react-adapter";
import {
  AppHeader,
  appPageSidebarItems,
  Sidebar,
  sidebarActiveId,
  usePhoneMenu,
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

  // On a phone or tablet (1024px or narrower) the sidebar leaves the page: the header's
  // menu button opens it as a menu under the header, and picking a page,
  // Escape or the button again closes it. Leaving the phone layout closes it,
  // so it does not reopen by itself on the way back.
  const menu = usePhoneMenu();

  // The open menu covers the page and the co-pilot, so they are inert (below)
  // and Tab stays in the menu and the header, whose button closes it. The
  // devkit moves focus into the menu as it opens and back to the button as it
  // closes, and keeps the closed menu out of the Tab order.
  const behindMenuInert = menu.open;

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
        // An installed app that ships an `icon` brands the header on its own
        // pages (and everywhere, when it is the only app); otherwise MDK's.
        logo={<HeaderBrand app={headerBrandApp(apps, location.pathname)} />}
        menu={menu}
        actions={
          <UserMenu
            onSignOut={() => {
              void navigate(ROUTE_PATHS.SIGN_IN, { replace: true });
            }}
          />
        }
      >
        {/* That app's own header content, such as its stats bar. */}
        <AppHeaderContent app={headerBrandApp(apps, location.pathname)} />
      </AppHeader>

      <div className="mdk-ui-shell-content">
        <Sidebar
          items={sidebarItems}
          activeId={sidebarActiveId(sidebarItems, location.pathname, location.search)}
          onItemClick={(item) => {
            menu.close();
            void navigate(item.id);
          }}
          defaultExpanded
          overlay={menu.isPhone}
          visible={!menu.isPhone || menu.open}
          onClose={menu.close}
        />

        <div className="mdk-ui-shell-outlet" inert={behindMenuInert}>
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
      {showCoPilot && (
        <div className="mdk-ui-shell-behind-drawer" inert={behindMenuInert}>
          <CoPilot />
        </div>
      )}
    </div>
  );
};

export default App;
