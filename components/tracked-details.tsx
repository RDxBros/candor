"use client";

import type { DetailsHTMLAttributes, ReactNode } from "react";
import { useRef, useState } from "react";
import { track } from "../lib/analytics";

export function TrackedDetails({ storyId, section, label, children, ...props }: DetailsHTMLAttributes<HTMLDetailsElement> & { storyId: string; section: "sources" | "whats_different"; label: string; children: ReactNode }) {
  const logged = useRef(false);
  const [expanded, setExpanded] = useState(false);
  return <details {...props} onToggle={(event) => {
    props.onToggle?.(event);
    setExpanded(event.currentTarget.open);
    if (event.currentTarget.open && !logged.current) {
      logged.current = true;
      track("section_opened", { story_id: storyId, section });
    }
  }}>
    <summary aria-expanded={expanded}>{label}</summary>
    {children}
  </details>;
}
