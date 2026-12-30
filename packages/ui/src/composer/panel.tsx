"use client";

// Composer.Panel — a surface region for the command list / ask-user / steps. `children`
// is either normal nodes or a callback receiving the composer state, so you can pick what to
// show by priority: `{(c) => c.commands.active ? <CommandList/> : …}`. The state omits `size`,
// which moves on every wrapped line and would re-render the content; read it with useComposer.
//
// Two layouts:
//   • positioned overlay (default, `anchor`) — collision-aware (flip/shift/size) + portaled to
//     the body via useAnchorPositioning; `anchor` (`true`) anchors to the composer Container, a
//     ref/element anchors elsewhere. The positioner publishes --anchor-width /
//     --anchor-available-height for the styling layer (e.g. width: var(--anchor-width)); it
//     doesn't set the panel's own width. `pin` opts out of flip/shift (holds side/align).
//   • in-flow block (`anchor={false}`) — grows the composer; contained by the styling layer's
//     max-height. No positioning, no portal.
//
// It stays mounted through its close animation. Closed, it still renders the Composer.Lists in
// it, hidden, so an inactive one can open it. Animate data-open / data-closed /
// data-starting-style / data-ending-style.

import { type ReactNode, type RefObject, useCallback, useRef } from "react";
import { Portal } from "../internal/portal";
import type { PrimitiveProps } from "../internal/primitive-props";
import {
  type AnchorAlign,
  type AnchorSide,
  useAnchorPositioning,
} from "../internal/render/positioning";
import type { TransitionStatus } from "../internal/render/transition";
import { useRenderElement } from "../internal/render/useRenderElement";
import { openStateMapping, transitionStatusMapping } from "../internal/state-mappings";
import { type ComposerState, useComposerContent, useComposerContextStore } from "./store";
import { HIDDEN_SURFACE_PROPS, SurfaceContext, useSurface } from "./surface";

export type ComposerPanelState = {
  open: boolean;
  transitionStatus: TransitionStatus;
};

export type ComposerPanelChildren =
  | ReactNode
  | ((composer: Omit<ComposerState, "size">) => ReactNode);

export type ComposerPanelProps = Omit<PrimitiveProps<"div", ComposerPanelState>, "children"> & {
  children?: ComposerPanelChildren;
  /**
   * Positioned, portaled overlay (default `true`, anchored to the composer Container) or an
   * in-flow block (`false`). Pass a ref/element to anchor elsewhere. Match the anchor's width
   * with `width: var(--anchor-width)` in your styling.
   */
  anchor?: boolean | Element | RefObject<Element | null>;
  /** Overlay preferred side; flips to the opposite on collision. Default "top". */
  side?: AnchorSide;
  /** Overlay alignment along the side. Default "center". */
  align?: AnchorAlign;
  /** Overlay gap between the anchor and the panel. Default 0. */
  sideOffset?: number;
  /** Hold `side`/`align` without collision repositioning (drops flip + shift). Default false. */
  pin?: boolean;
};

export const ComposerPanel = ({
  className,
  render,
  style,
  children,
  anchor = true,
  side = "top",
  align = "center",
  sideOffset = 0,
  pin = false,
  ...elementProps
}: ComposerPanelProps) => {
  const store = useComposerContextStore();
  const composer = useComposerContent();
  const content = typeof children === "function" ? children(composer) : children;
  const ref = useRef<HTMLDivElement>(null);
  const surface = useSurface(store, content, ref);

  // Overlay mode: position against the anchor with collision handling + portal. `anchor` omitted
  // (or false) → in-flow block, no positioning.
  const positioned = anchor != null && anchor !== false;
  const getAnchor = useCallback((): Element | null => {
    if (anchor === true) return store.containerRef.current;
    if (anchor instanceof Element) return anchor;
    if (anchor && typeof anchor === "object" && "current" in anchor) return anchor.current;
    return null;
  }, [anchor, store]);
  useAnchorPositioning(getAnchor, ref, {
    enabled: positioned && surface.isShown,
    side,
    align,
    sideOffset,
    pin,
  });

  const element = useRenderElement(
    "div",
    { className, render, style: surface.isShown ? style : undefined },
    {
      enabled: surface.isRendered,
      state: { open: surface.open, transitionStatus: surface.transitionStatus },
      stateAttributesMapping: { ...openStateMapping, ...transitionStatusMapping },
      ref: [ref, surface.attach],
      props: [
        { "data-composer-panel": "", children: surface.rendered },
        elementProps,
        surface.isShown ? undefined : HIDDEN_SURFACE_PROPS,
      ],
    },
  );

  return (
    <SurfaceContext value={surface.context}>
      {positioned ? <Portal>{element}</Portal> : element}
    </SurfaceContext>
  );
};
