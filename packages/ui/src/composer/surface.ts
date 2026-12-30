"use client";

// Whether a Panel or Popover is open depends on the Composer.Lists below it, which it only
// learns from their layout effects. It stays hidden until then, on the server too.

import {
  Children,
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { useIsomorphicLayoutEffect } from "../internal/iso-layout-effect";
import { useOpenTransition } from "../internal/render/transition";
import type { ComposerStore } from "./store";

export type SurfaceContextValue = {
  isShown: boolean;
  /** The consumer removed the content; what is rendered is the last copy, animating closed. */
  isEmptied: boolean;
  /** The list that was active last, which keeps its content while the surface closes. */
  currentList: string | null;
  reportList: (id: string, active: boolean) => () => void;
};

export const SurfaceContext = createContext<SurfaceContextValue | null>(null);

// Until its lists report, content is "initial" on the first render, which must not animate in,
// and "pending" when it appears later.
type Phase = "initial" | "pending" | "settled";

type ListSummary = { allInactive: boolean; currentList: string | null };

const NO_LISTS: ListSummary = { allInactive: false, currentList: null };

export const useSurface = (
  store: ComposerStore,
  content: ReactNode,
  ref: RefObject<HTMLElement | null>,
) => {
  const hasContent = Children.toArray(content).length > 0;
  const [phase, setPhase] = useState<Phase>("initial");

  const activeById = useRef(new Map<string, boolean>());
  const [lists, setLists] = useState(NO_LISTS);

  // After hydration a portaled element mounts later than its component.
  const [isAttached, setIsAttached] = useState(false);
  const attach = useCallback((element: HTMLElement | null) => setIsAttached(element !== null), []);

  const isOpenByLists = phase === "settled" ? !lists.allInactive : phase === "initial";
  const isOpening = hasContent && isOpenByLists;
  const { mounted, setMounted, transitionStatus } = useOpenTransition(isOpening, ref, {
    onClosed: store.finalizePanelClose,
  });

  if (!hasContent && !mounted && phase !== "pending") setPhase("pending");

  useIsomorphicLayoutEffect(() => {
    if (!hasContent || !isAttached || phase === "settled") return;
    if (phase === "initial" && areAllInactive(activeById.current)) setMounted(false);
    setPhase("settled");
  }, [hasContent, isAttached, phase, setMounted]);

  useIsomorphicLayoutEffect(() => store.registerSurface(ref), [store, ref]);

  const reportList = useCallback((id: string, active: boolean) => {
    const summarize = () =>
      setLists((previous) => {
        const allInactive = areAllInactive(activeById.current);
        const currentList = activeById.current.get(id) ? id : previous.currentList;
        const isSame = previous.allInactive === allInactive && previous.currentList === currentList;
        return isSame ? previous : { allInactive, currentList };
      });

    activeById.current.set(id, active);
    summarize();
    return () => {
      activeById.current.delete(id);
      summarize();
    };
  }, []);

  const lastContent = useRef(content);
  useIsomorphicLayoutEffect(() => {
    if (hasContent) lastContent.current = content;
  }, [hasContent, content]);

  const closingContent = mounted ? lastContent.current : null;

  const isShown = phase === "settled" && mounted;
  const context = useMemo<SurfaceContextValue>(
    () => ({
      isShown,
      isEmptied: !hasContent,
      currentList: lists.currentList,
      reportList,
    }),
    [isShown, hasContent, lists.currentList, reportList],
  );

  return {
    attach,
    context,
    isShown,
    open: phase === "settled" && isOpening,
    transitionStatus,
    isRendered: hasContent || mounted,
    rendered: hasContent ? content : closingContent,
  };
};

const areAllInactive = (activeById: Map<string, boolean>) =>
  activeById.size > 0 && ![...activeById.values()].includes(true);

// The inline style wins over a class that sets `display`.
export const HIDDEN_SURFACE_PROPS = { hidden: true, style: { display: "none" } };
