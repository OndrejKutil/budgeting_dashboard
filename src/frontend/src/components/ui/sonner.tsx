import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

// Same breakpoint at which the mobile dock (components/layout/MobileDock) is replaced by the sidebar.
const DESKTOP_QUERY = "(min-width: 1024px)";

// The dock is ~4.4rem tall and floats above the home indicator, so toasts sit 5rem plus the
// safe-area inset up from the bottom edge: always clear of the dock, never under the home bar.
const MOBILE_BOTTOM = "calc(5rem + env(safe-area-inset-bottom, 0px))";

function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(DESKTOP_QUERY).matches,
  );
  useEffect(() => {
    const mql = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setIsDesktop(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

/**
 * The app's one toast surface (use `notify` from lib/notify, not Sonner directly).
 *
 * - Mobile/tablet: bottom-centre, lifted above the dock and the safe area.
 * - Desktop: bottom-right. Pages are scanned from the top-left, the top-right holds the user menu
 *   and notification bell, and the bottom-right corner is the one spot that rarely holds
 *   anything but empty margin.
 * - Narrow (max ~360px), at most 3 visible, and click-through: only the toast itself takes
 *   pointer events (see index.css).
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedTheme } = useTheme();
  const isDesktop = useIsDesktop();

  return (
    <Sonner
      theme={resolvedTheme === "light" ? "light" : "dark"}
      position={isDesktop ? "bottom-right" : "bottom-center"}
      offset={isDesktop ? 24 : { bottom: MOBILE_BOTTOM, left: 16, right: 16 }}
      mobileOffset={{ bottom: MOBILE_BOTTOM, left: 16, right: 16 }}
      visibleToasts={3}
      closeButton
      className="toaster group"
      style={{ "--width": "min(360px, calc(100vw - 32px))" } as React.CSSProperties}
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:rounded-xl group-[.toaster]:border group-[.toaster]:border-border group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:shadow-lg group-[.toaster]:px-3.5 group-[.toaster]:py-3 group-[.toaster]:text-sm",
          title: "group-[.toast]:font-medium",
          description: "group-[.toast]:text-muted-foreground",
          actionButton: "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton: "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
          closeButton:
            "group-[.toast]:border-border group-[.toast]:bg-background group-[.toast]:text-foreground",
          // Errors: a destructive accent (border + icon), not a solid red block.
          error:
            "group-[.toaster]:border-destructive/60 group-[.toaster]:border-l-4 [&_[data-icon]]:text-destructive",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
