"use client";

import { useEffect, useRef, useState } from "react";
import type { Variants } from "framer-motion";

/**
 * Standardized AmbagUp animation durations (seconds) & easing curve.
 * Designed for subtle, responsive financial UI microinteractions.
 */
export const MOTION_DURATION = {
  hover: 0.15,
  button: 0.15,
  dropdown: 0.15,
  card: 0.2,
  modal: 0.2,
  page: 0.25,
  counterMs: 800,
} as const;

export const EASE_STANDARD = [0.22, 1, 0.36, 1] as const;

export const pageVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.page, ease: EASE_STANDARD },
  },
  exit: {
    opacity: 0,
    y: -6,
    transition: { duration: 0.15, ease: EASE_STANDARD },
  },
};

export const staggerListVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.035, delayChildren: 0.02 },
  },
};

export const listItemVariants: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.card, ease: EASE_STANDARD },
  },
};

export const dropdownVariants: Variants = {
  hidden: { opacity: 0, y: -6, scale: 0.97 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: MOTION_DURATION.dropdown, ease: EASE_STANDARD },
  },
  exit: {
    opacity: 0,
    y: -4,
    scale: 0.97,
    transition: { duration: 0.12, ease: EASE_STANDARD },
  },
};

export const modalBackdropVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: MOTION_DURATION.modal } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

export const modalPanelVariants: Variants = {
  hidden: { opacity: 0, scale: 0.96, y: 10 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.modal, ease: EASE_STANDARD },
  },
  exit: {
    opacity: 0,
    scale: 0.97,
    y: 6,
    transition: { duration: 0.15, ease: EASE_STANDARD },
  },
};

export const toastVariants: Variants = {
  hidden: { opacity: 0, y: -12, scale: 0.96 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: MOTION_DURATION.card, ease: EASE_STANDARD },
  },
  exit: {
    opacity: 0,
    y: -10,
    scale: 0.96,
    transition: { duration: 0.15, ease: EASE_STANDARD },
  },
};

/**
 * Smooth ease-out numeric counter hook (default 800ms).
 * Automatically respects prefers-reduced-motion and cleans up RAF listeners.
 */
export function useCountUp(
  target: number,
  durationMs: number = MOTION_DURATION.counterMs,
  enabled: boolean = true
): number {
  const [value, setValue] = useState(enabled ? 0 : target);
  const previousRef = useRef<number>(enabled ? 0 : target);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (!enabled || prefersReduced || !Number.isFinite(target)) {
      previousRef.current = target;
      setValue(target);
      return;
    }

    const startValue = previousRef.current;
    const delta = target - startValue;
    if (Math.abs(delta) < 0.005) {
      previousRef.current = target;
      setValue(target);
      return;
    }

    let rafId = 0;
    let startTime: number | null = null;

    const tick = (now: number) => {
      if (startTime === null) startTime = now;
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Cubic ease-out for crisp financial settling
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = startValue + delta * eased;
      setValue(next);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        previousRef.current = target;
        setValue(target);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      previousRef.current = target;
    };
  }, [target, durationMs, enabled]);

  return value;
}
