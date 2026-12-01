"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { CheckIcon, MenuIcon } from "./app-icons";
import { track } from "../lib/analytics";
import styles from "./phase5-menu.module.css";

export function HeaderMenu({ interestsHref = "/?edit=1" }: { interestsHref?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className={`header-menu ${styles.menu}`} ref={rootRef}>
      <button
        className="header-menu-trigger"
        ref={triggerRef}
        type="button"
        aria-label={open ? "Close navigation menu" : "Open navigation menu"}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((current) => { const next = !current; if (next) track("screen_viewed", { screen: "menu" }); return next; })}
      >
        <MenuIcon />
      </button>
      {open ? (
        <nav className="header-menu-panel" id={id} aria-label="Main navigation">
          <Link href="/game/badges" aria-current={pathname === "/game/badges" ? "page" : undefined} onClick={() => setOpen(false)}><span className={styles.rowIcon} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m12 2 2.8 6.2 6.7.7-5 4.5 1.4 6.6L12 16.7 6.1 20l1.4-6.6-5-4.5 6.7-.7Z" /></svg></span><span>Badges</span>{pathname === "/game/badges" ? <CheckIcon /> : null}</Link>
          <Link href="/game" aria-current={pathname === "/game" ? "page" : undefined} onClick={() => setOpen(false)}><span className={styles.rowIcon} aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="11" rx="4" /><path d="M8 10v5m-2.5-2.5h5M16 11h.01M18 14h.01" /></svg></span><span>Games</span>{pathname === "/game" ? <CheckIcon /> : null}</Link>
          <Link href={interestsHref} aria-current={pathname === "/" ? "page" : undefined} onClick={() => setOpen(false)}><span className={styles.rowIcon} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" /><circle cx="15" cy="12" r="2" /><circle cx="9" cy="18" r="2" /></svg></span><span>Edit interests</span>{pathname === "/" ? <CheckIcon /> : null}</Link>
        </nav>
      ) : null}
    </div>
  );
}
