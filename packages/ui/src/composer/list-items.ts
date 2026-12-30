"use client";

import { type RefObject, useCallback, useRef, useState } from "react";
import {
  type ChangeEventDetails,
  createChangeEventDetails,
} from "../internal/change-event-details";
import { scrollIntoViewWithin } from "../internal/scroll-into-view-within";
import { useAsRef, useIsomorphicLayoutEffect } from "./internals";
import type { ComposerStore } from "./store";

type ItemRecord = { id: string; getElement: () => HTMLElement | null; isDisabled: () => boolean };

export type ComposerListHighlightReason = "keyboard" | "pointer" | "none";

export type OnItemHighlighted = (
  value: string | null,
  details: ChangeEventDetails<ComposerListHighlightReason>,
) => void;

type HighlightChange = { reason: ComposerListHighlightReason; event?: Event };

const sortByPosition = (a: { element: HTMLElement }, b: { element: HTMLElement }) =>
  a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;

export const isFocusWithin = (element: HTMLElement | null | undefined) =>
  element?.contains(element.ownerDocument.activeElement) ?? false;

export const useItems = ({
  lists,
  onItemHighlighted,
}: {
  lists: ComposerStore["lists"];
  onItemHighlighted: OnItemHighlighted | undefined;
}) => {
  const records = useRef(new Map<string, ItemRecord>()).current;
  const [version, setVersion] = useState(0);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  // The item Tab reaches while none is highlighted.
  const [tabStop, setTabStop] = useState<string | null>(null);
  // Mirrors the state for key events, which can come faster than renders.
  const highlightedRef = useRef<string | null>(null);
  const hasLostFocus = useRef(false);
  const onItemHighlightedRef = useAsRef(onItemHighlighted);

  const register = useCallback(
    (value: string, record: ItemRecord) => {
      records.set(value, record);
      setVersion((previous) => previous + 1);
      return () => {
        if (records.get(value) !== record) return;
        if (isFocusWithin(record.getElement())) hasLostFocus.current = true;
        records.delete(value);
        setVersion((previous) => previous + 1);
      };
    },
    [records],
  );

  const getElement = (value: string | null) =>
    value === null ? null : (records.get(value)?.getElement() ?? null);

  // Registration order drifts from display order when items are reordered.
  const getOrder = () =>
    [...records]
      .flatMap(([value, record]) => {
        const element = record.getElement();
        return element?.isConnected && !record.isDisabled() ? [{ value, element }] : [];
      })
      .sort(sortByPosition)
      .map(({ value }) => value);

  const highlight = (next: string | null, { reason, event }: HighlightChange) => {
    if (highlightedRef.current === next) return true;
    const details = createChangeEventDetails(reason, event, getElement(next) ?? undefined);
    onItemHighlightedRef.current?.(next, details);
    if (details.isCanceled && reason !== "none") return false;

    highlightedRef.current = next;
    setHighlighted(next);
    if (next !== null) setTabStop(next);
    lists.refresh();
    if (reason !== "pointer") scrollToItem(getElement(next));
    return true;
  };

  return {
    records,
    version,
    highlighted,
    highlightedRef,
    tabStop: highlighted ?? tabStop,
    setTabStop,
    hasLostFocus,
    register,
    getElement,
    getOrder,
    highlight,
  };
};

export type Items = ReturnType<typeof useItems>;

const scrollToItem = (element: HTMLElement | null) => {
  if (!element) return;
  const boundary =
    element.closest("[data-composer-root]") ??
    element.closest("[data-composer-popover], [data-composer-panel]") ??
    element.closest("[data-composer-list]") ??
    element;
  scrollIntoViewWithin(element, boundary);
};

export type ComposerListInitialFocus =
  | boolean
  | RefObject<HTMLElement | null>
  // biome-ignore lint/suspicious/noConfusingVoidType: a function that only moves focus itself returns nothing.
  | (() => HTMLElement | boolean | null | void);

export const getNextItem = (
  order: string[],
  current: string | null,
  direction: 1 | -1,
  { wraps }: { wraps: boolean },
) => {
  if (current === null) return (direction > 0 ? order[0] : order.at(-1)) ?? null;
  const next = order.indexOf(current) + direction;
  if (wraps) return order.at(next % order.length) ?? null;
  return next < 0 ? null : (order[next] ?? null);
};

const getNeighbor = (before: string[], order: string[], removed: string) => {
  const index = before.indexOf(removed);
  const remains = (value: string) => order.includes(value);
  return (
    before.slice(index + 1).find(remains) ??
    before.slice(0, Math.max(index, 0)).findLast(remains) ??
    order[0] ??
    null
  );
};

/** Keeps the highlight on an item that is there as items come and go. */
export const useHighlightRepair = ({
  items,
  isActive,
  isShown,
  isPrefixList,
  query,
  isAutoHighlight,
  focusItem,
}: {
  items: Items;
  isActive: boolean;
  isShown: boolean;
  isPrefixList: boolean;
  query: string;
  isAutoHighlight: RefObject<boolean>;
  focusItem: (value: string | null) => void;
}) => {
  const itemsRef = useAsRef(items);
  const previousOrder = useRef<string[]>([]);

  useIsomorphicLayoutEffect(() => {
    isAutoHighlight.current = true;
  }, [isActive, query, isAutoHighlight]);

  useIsomorphicLayoutEffect(() => {
    if (!isShown) itemsRef.current.highlight(null, { reason: "none" });
  }, [isShown]);

  useIsomorphicLayoutEffect(() => {
    if (!isActive) return;
    const { getOrder, highlight, highlightedRef, hasLostFocus, setTabStop } = itemsRef.current;
    const order = getOrder();
    const before = previousOrder.current;
    previousOrder.current = order;

    const current = highlightedRef.current;
    if (isPrefixList && isAutoHighlight.current) {
      highlight(order[0] ?? null, { reason: "none" });
    } else if (current !== null && !order.includes(current)) {
      const neighbor = getNeighbor(before, order, current);
      highlight(neighbor, { reason: "none" });
      if (hasLostFocus.current) focusItem(neighbor);
    }
    hasLostFocus.current = false;
    setTabStop((previous) =>
      previous !== null && order.includes(previous) ? previous : (order[0] ?? null),
    );
  }, [items.version, isActive, isPrefixList, query, isAutoHighlight, focusItem]);
};

/** Moves the focus once when a list opens, by the rules on `initialFocus`. */
export const useEntryFocus = ({
  items,
  store,
  isReady,
  isAnswering,
  isVisible,
  initialFocus,
  focusItem,
}: {
  items: Items;
  store: ComposerStore;
  isReady: boolean;
  isAnswering: boolean;
  isVisible: boolean;
  initialFocus: ComposerListInitialFocus | undefined;
  focusItem: (value: string | null) => void;
}) => {
  const hasEntered = useRef(false);
  const latest = useAsRef({ items, initialFocus });

  // A question that prefix commands covered is still answering when it comes back.
  useIsomorphicLayoutEffect(() => {
    if (!isVisible && !isAnswering) hasEntered.current = false;
  }, [isVisible, isAnswering]);

  useIsomorphicLayoutEffect(() => {
    if (!isVisible || !isReady || hasEntered.current) return;
    const { items, initialFocus } = latest.current;
    if (!isAnswering && initialFocus === undefined) return;

    const first = items.getOrder()[0] ?? null;
    const isInEditor = store.editorRef.current?.isFocused() ?? false;
    const target = resolveInitialFocus(initialFocus, { isInEditor });
    if (target === "first-item" && first === null) return;
    hasEntered.current = true;
    store.lists.forgetLostFocus();

    const isOutside = store.lists.isFocusOutside();
    if (!isInEditor || target === "first-item") items.highlight(first, { reason: "none" });
    if (isOutside || target === null) return;
    if (target === "first-item") focusItem(first);
    else target.focus({ preventScroll: true });
  }, [isVisible, isReady, isAnswering, items.version, store, focusItem]);
};

const resolveInitialFocus = (
  initialFocus: ComposerListInitialFocus | undefined,
  { isInEditor }: { isInEditor: boolean },
): "first-item" | HTMLElement | null => {
  if (initialFocus === undefined) return isInEditor ? null : "first-item";
  const target = typeof initialFocus === "function" ? initialFocus() : initialFocus;
  if (target === true) return "first-item";
  if (!target) return null;
  return "current" in target ? target.current : target;
};
