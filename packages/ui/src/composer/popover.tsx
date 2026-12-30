"use client";

// Composer.Popover — the floating alternative to a Composer.Panel for the
// command list. Where a Panel renders in-flow (growing the composer), Popover
// lifts the same CommandList children into a portal above the field, so it
// overlays instead of pushing layout. Like Panel, it's content-driven: the
// consumer gates its children on `commands.active`, so an empty popover (all
// gated out) stays closed. Positioned against the active command badge with
// collision handling (flip / shift / size) via useAnchorPositioning, portaled to
// the body. Exposes data-open/data-closed for the open/close animation plus
// data-side/data-align (from the positioner) so the transition origin can follow
// a flip, and a --anchor-available-height var so the list caps height + scrolls. It opens and
// closes like Panel (surface.ts), and is out of the layout while closed.

import { type ReactNode, useCallback, useRef } from "react";
import { Portal } from "../internal/portal";
import type { PrimitiveProps } from "../internal/primitive-props";
import { useAnchorPositioning } from "../internal/render/positioning";
import type { TransitionStatus } from "../internal/render/transition";
import { useRenderElement } from "../internal/render/useRenderElement";
import { openStateMapping, transitionStatusMapping } from "../internal/state-mappings";
import { type ComposerState, useComposerContent, useComposerContextStore } from "./store";
import { HIDDEN_SURFACE_PROPS, SurfaceContext, useSurface } from "./surface";

export type ComposerPopoverState = {
  open: boolean;
  transitionStatus: TransitionStatus;
};

export type ComposerPopoverProps = Omit<PrimitiveProps<"div", ComposerPopoverState>, "children"> & {
  children?: ReactNode | ((composer: Omit<ComposerState, "size">) => ReactNode);
  /** Hold the placement without collision repositioning (drops flip + shift). Default false. */
  pin?: boolean;
};

export const ComposerPopover = ({
  children,
  className,
  render,
  style,
  pin = false,
  ...elementProps
}: ComposerPopoverProps) => {
  const store = useComposerContextStore();
  const composer = useComposerContent();
  const content = typeof children === "function" ? children(composer) : children;
  const elementRef = useRef<HTMLDivElement | null>(null);
  const surface = useSurface(store, content, elementRef);

  // Anchor to the active command badge, opening upward and left-aligned, with collision
  // handling (flip below when there's no room above, shift into view, size to fit), tracked
  // across scroll/resize/container growth. A getter (not a captured element) so the
  // re-rendered badge decoration is always the current one.
  const getBadge = useCallback(
    () => store.editorRef.current?.getRootElement()?.querySelector("[data-command-badge]") ?? null,
    [store],
  );
  useAnchorPositioning(getBadge, elementRef, {
    enabled: surface.open,
    side: "top",
    align: "start",
    sideOffset: 8,
    pin,
  });

  const element = useRenderElement(
    "div",
    { className, render, style: surface.isShown ? style : undefined },
    {
      ref: [elementRef, surface.attach],
      state: { open: surface.open, transitionStatus: surface.transitionStatus },
      stateAttributesMapping: { ...openStateMapping, ...transitionStatusMapping },
      props: [
        {
          "data-composer-popover": "",
          // position/left/top are written imperatively by useAnchorPositioning; the styled
          // layer only supplies box/animation styling, not positioning.
          // Keep the editor focused when clicking the popover chrome so it
          // doesn't blur-dismiss; command items run their own selection on
          // mousedown. The list never takes focus.
          onMouseDown: (event) => event.preventDefault(),
          children: surface.rendered,
        },
        elementProps,
        surface.isShown ? undefined : HIDDEN_SURFACE_PROPS,
      ],
    },
  );

  return (
    <SurfaceContext value={surface.context}>
      <Portal>{element}</Portal>
    </SurfaceContext>
  );
};
