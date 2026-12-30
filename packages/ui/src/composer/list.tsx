"use client";

import { createContext, use, useId, useMemo, useRef, useState } from "react";
import {
  type ChangeEventDetails,
  createChangeEventDetails,
} from "../internal/change-event-details";
import type { PrimitiveProps } from "../internal/primitive-props";
import { makeEventPreventable } from "../internal/render/mergeProps";
import type { PreventableEvent } from "../internal/render/types";
import { useRefWithInit } from "../internal/render/useRefWithInit";
import { useRenderElement } from "../internal/render/useRenderElement";
import { useControlled } from "../internal/use-controlled";
import { useAsRef, useIsomorphicLayoutEffect } from "./internals";
import { isField, type ListKeyOrigin } from "./keyboard";
import {
  type ComposerListInitialFocus,
  getNextItem,
  type Items,
  isFocusWithin,
  type OnItemHighlighted,
  useEntryFocus,
  useHighlightRepair,
  useItems,
} from "./list-items";
import {
  getControls,
  isInsideControl,
  type ListHandle,
  type ListKeyDownEvent,
} from "./list-registry";
import { useComposerContextStore, useLists } from "./store";
import { SurfaceContext } from "./surface";
import type { ComposerListValue } from "./types";

export type ComposerListChooseReason = "item-press" | "keyboard";
export type ComposerListValueChangeReason = ComposerListChooseReason | "input-change";

type ListContextValue = {
  /** The editor keeps the focus, and `aria-activedescendant` points at the highlighted item. */
  isPrefixList: boolean;
  isEmpty: boolean;
  isLoading: boolean;
  multiple: boolean;
  grid: boolean;
  value: ComposerListValue;
  showsValue: boolean;
  highlighted: string | null;
  tabStop: string | null;
  itemsId: string;
  labelId: string;
  hasLabel: boolean;
  setHasLabel: (hasLabel: boolean) => void;
  register: Items["register"];
  onItemPointer: (value: string, event: Event) => void;
  onItemFocus: (value: string, event: Event) => void;
  onItemClick: (item: ItemClick) => void;
};

type ItemClick = {
  value: string;
  event: React.MouseEvent<HTMLDivElement>;
  onClick: ComposerItemProps["onClick"];
};

const ListContext = createContext<ListContextValue | null>(null);

const useList = (part: string) => {
  const context = use(ListContext);
  if (!context) throw new Error(`<Composer.${part}> must be rendered inside <Composer.List>.`);
  return context;
};

export type ComposerListState = {
  active: boolean;
  /** It has no items, and none are loading. */
  empty: boolean;
  loading: boolean;
  multiple: boolean;
};

export type ComposerListKeyDownDetails = {
  origin: ListKeyOrigin;
  highlightedValue: string | null;
};

export type ComposerListProps<Multiple extends boolean | undefined = false> = Omit<
  PrimitiveProps<"div", ComposerListState>,
  "onKeyDown"
> & {
  /** The `useComposerLists` entry this list renders. Without one, the list doesn't use the editor. */
  name?: string;
  /** Whether the list is open. Defaults to true. */
  active?: boolean;
  /** Fires when the user closes the list, never when `active` changes. */
  onActiveChange?: (active: boolean, details: ChangeEventDetails<"escape-key">) => void;
  /** Lets more than one item be picked. */
  multiple?: Multiple;
  value?: ComposerListValue<Multiple>;
  defaultValue?: ComposerListValue<Multiple>;
  onValueChange?: (
    value: ComposerListValue<Multiple>,
    details: ChangeEventDetails<ComposerListValueChangeReason>,
  ) => void;
  onItemHighlighted?: OnItemHighlighted;
  /**
   * Every key meant for the list, wherever it was pressed: `origin` tells. A key from the page
   * is a native event. `event.preventPrimitiveHandler()` skips the list's own handling.
   */
  onKeyDown?: (event: ListKeyDownEvent, details: ComposerListKeyDownDetails) => void;
  /**
   * What gets the focus when the list opens: true for the first item, false for nothing, or an
   * element. By default the first item does, unless the editor has it. Focus in a field outside
   * the composer always stays there.
   */
  initialFocus?: ComposerListInitialFocus;
  /** Gives the items grid roles, so Left and Right reach the controls in a row. */
  grid?: boolean;
};

export const ComposerList = <Multiple extends boolean | undefined = false>({
  name,
  active = true,
  onActiveChange,
  multiple,
  value: valueProp,
  defaultValue,
  onValueChange,
  onItemHighlighted,
  onKeyDown,
  initialFocus,
  grid = false,
  className,
  render,
  style,
  children,
  ...elementProps
}: ComposerListProps<Multiple>) => {
  const id = useId();
  const store = useComposerContextStore();
  const { lists } = store;
  const surface = use(SurfaceContext);
  const entry = useLists((snapshot) =>
    snapshot.entries.find((candidate) => candidate.name === name),
  );
  const isAnswering = useLists(
    (snapshot) => snapshot.answering !== null && snapshot.answering === name,
  );
  const query = useLists((snapshot) => snapshot.token.query);
  const isPrefixList = entry?.kind === "prefix";
  const isActive = active && !surface?.isEmptied;
  const isClosing = !isActive && surface !== null && surface.isShown && surface.currentList === id;

  const [value, setValue] = useControlled<ComposerListValue>({
    controlled: valueProp,
    default: defaultValue ?? (multiple ? [] : null),
    name: "Composer.List",
  });

  const live = {
    children,
    value,
    isMultiple: multiple === true,
    isLoading: entry?.isLoading ?? false,
    grid,
  };
  const lastActive = useRef(live);
  useIsomorphicLayoutEffect(() => {
    if (isActive) lastActive.current = live;
  });
  const { isMultiple, isLoading, ...shown } = isActive ? live : lastActive.current;

  const elementRef = useRef<HTMLDivElement | null>(null);
  const items = useItems({ lists, onItemHighlighted });
  const [hasNoItems, setHasNoItems] = useState(false);
  const [hasLabel, setHasLabel] = useState(false);

  const latest = useAsRef({
    name,
    entry,
    isActive,
    isMultiple,
    isPrefixList,
    isLoading,
    grid,
    value,
    onActiveChange,
    onValueChange: onValueChange as ComposerListProps<boolean>["onValueChange"],
    onKeyDown,
    initialFocus,
    items,
    setValue,
  });
  const chooseReason = useRef<ComposerListChooseReason>("item-press");
  // Until the user moves it, the highlight of a prefix list follows its first item.
  const isAutoHighlight = useRef(true);

  const behavior = useRefWithInit(() => {
    const changeValue = (
      next: ComposerListValue,
      details: ChangeEventDetails<ComposerListValueChangeReason>,
    ) => {
      const { onValueChange, isPrefixList, setValue } = latest.current;
      onValueChange?.(next, details);
      if (details.isCanceled) return false;
      // A prefix list is a menu: it keeps no pick of its own for the next time it opens.
      if (!isPrefixList) setValue(next);
      return true;
    };

    const pick = (item: string, details: ChangeEventDetails<ComposerListChooseReason>) => {
      const { value, isMultiple, entry } = latest.current;
      if (isMultiple) {
        const picked = toPicks(value);
        const isPicked = picked.includes(item);
        changeValue(
          isPicked ? picked.filter((other) => other !== item) : [...picked, item],
          details,
        );
        return;
      }
      const hasChanged = value !== item;
      if (hasChanged && !changeValue(item, details)) return;
      if (entry?.kind === "answer") lists.clearAnswerText();
    };

    const focusItem = (item: string | null) =>
      latest.current.items.getElement(item)?.focus({ preventScroll: true });

    const handle: ListHandle = {
      getName: () => latest.current.name,
      getElement: () => elementRef.current,
      isActive: () => latest.current.isActive,
      isGrid: () => latest.current.grid,
      canClose: () => latest.current.onActiveChange !== undefined,
      getValue: () => latest.current.value,
      getHighlighted: () => latest.current.items.highlightedRef.current,
      getPopup: () => {
        const { records, highlightedRef } = latest.current.items;
        const optionId = records.get(highlightedRef.current ?? "")?.id ?? null;
        return { listboxId: `${id}-items`, optionId };
      },
      onKeyDown: (event, origin) =>
        latest.current.onKeyDown?.(event, { origin, highlightedValue: handle.getHighlighted() }),

      navigate: (direction, event) => {
        const { items, isPrefixList, entry } = latest.current;
        const order = items.getOrder();
        const next = getNextItem(order, handle.getHighlighted(), direction, {
          wraps: isPrefixList,
        });
        if (next === null) return entry === undefined;
        isAutoHighlight.current = false;
        const hasMoved = items.highlight(next, { reason: "keyboard", event });
        if (hasMoved && !isPrefixList) focusItem(next);
        return true;
      },
      navigateRow: (direction) => {
        const item = latest.current.items.getElement(handle.getHighlighted());
        if (!item) return;
        const stops = [item, ...getControls(item)];
        const focused = item.ownerDocument.activeElement;
        const index = stops.findLastIndex((stop) => stop.contains(focused));
        stops[index + direction]?.focus({ preventScroll: true });
      },
      choose: () => {
        const { items, isPrefixList, isLoading } = latest.current;
        const element = items.getElement(handle.getHighlighted());
        if (element) {
          chooseReason.current = "keyboard";
          element.click();
          chooseReason.current = "item-press";
          return;
        }
        const isEmpty = items.records.size === 0 && !isLoading;
        if (isPrefixList && isEmpty) store.editorRef.current?.dismissCommands();
      },
      close: (event) => {
        const details = createChangeEventDetails(
          "escape-key",
          event,
          elementRef.current ?? undefined,
        );
        latest.current.onActiveChange?.(false, details);
        return !details.isCanceled;
      },
      clearHighlight: (event) => {
        latest.current.items.highlight(null, { reason: "none", event });
      },
      clearPick: (event) => {
        const { isMultiple, value } = latest.current;
        if (isMultiple || value === null) return;
        changeValue(null, createChangeEventDetails("input-change", event));
      },
    };

    return {
      handle,
      focusItem,
      onItemPointer: (item: string, event: Event) => {
        const { isActive, items } = latest.current;
        if (!isActive) return;
        isAutoHighlight.current = false;
        items.highlight(item, { reason: "pointer", event });
      },
      onItemFocus: (item: string, event: Event) => {
        const { isActive, items } = latest.current;
        if (isActive) items.highlight(item, { reason: "none", event });
      },
      onItemClick: ({ value: item, event, onClick }: ItemClick) => {
        const { isActive, isPrefixList } = latest.current;
        if (!isActive || isInsideControl(event.target, event.currentTarget)) return;
        const reason = chooseReason.current;
        const trigger = event.currentTarget;
        if (isPrefixList) store.editorRef.current?.deleteTrigger();
        const preventable = makeEventPreventable(event as PreventableEvent<typeof event>);
        onClick?.(preventable, { reason });
        if (preventable.primitiveHandlerPrevented) return;
        pick(item, createChangeEventDetails(reason, event.nativeEvent, trigger));
      },
    };
  }).current;

  useIsomorphicLayoutEffect(() => lists.registerList(behavior.handle), [lists, behavior]);

  const reportList = surface?.reportList;
  useIsomorphicLayoutEffect(() => {
    lists.refresh();
    return reportList?.(id, isActive);
  }, [lists, reportList, id, isActive]);

  useIsomorphicLayoutEffect(() => {
    if (isActive) setHasNoItems(items.records.size === 0);
  }, [isActive, items.records, items.version]);

  useHighlightRepair({
    items,
    isActive,
    isShown: isActive || isClosing,
    isPrefixList,
    query,
    isAutoHighlight,
    focusItem: behavior.focusItem,
  });

  useEntryFocus({
    items,
    store,
    // A named list is not in the registry yet on its first render.
    isReady: isAnswering || name === undefined,
    isAnswering,
    isVisible: isActive && (surface?.isShown ?? true),
    initialFocus,
    focusItem: behavior.focusItem,
  });

  // The registry returns the focus to the editor if no other list takes it.
  const usesEditor = entry !== undefined;
  useIsomorphicLayoutEffect(() => {
    if (!isActive || !usesEditor) return;
    return () => {
      if (isFocusWithin(elementRef.current)) lists.noteLostFocus();
    };
  }, [lists, isActive, usesEditor]);

  const isEmpty = hasNoItems && !isLoading;

  const element = useRenderElement(
    "div",
    { className, render, style },
    {
      state: { active: isActive, empty: isEmpty, loading: isLoading, multiple: isMultiple },
      ref: elementRef,
      props: [
        {
          "data-composer-list": "",
          inert: isClosing || undefined,
          onMouseDown: (event) => {
            if (isPrefixList && !isField(event.target)) event.preventDefault();
          },
          onMouseLeave: () => {
            const isIdle = !usesEditor && !isFocusWithin(elementRef.current);
            if (isIdle) behavior.handle.clearHighlight();
          },
          onBlur: (event) => {
            const hasLeft = !event.currentTarget.contains(event.relatedTarget);
            if (!usesEditor && hasLeft) behavior.handle.clearHighlight(event.nativeEvent);
          },
          children: shown.children,
        },
        elementProps,
      ],
    },
  );

  const showsValue = !isPrefixList || valueProp !== undefined;
  const context = useMemo<ListContextValue>(
    () => ({
      isPrefixList,
      isEmpty,
      isLoading,
      multiple: isMultiple,
      grid: shown.grid,
      value: shown.value,
      showsValue,
      highlighted: items.highlighted,
      tabStop: items.tabStop,
      itemsId: `${id}-items`,
      labelId: `${id}-label`,
      hasLabel,
      setHasLabel,
      register: items.register,
      onItemPointer: behavior.onItemPointer,
      onItemFocus: behavior.onItemFocus,
      onItemClick: behavior.onItemClick,
    }),
    [
      isPrefixList,
      isEmpty,
      isLoading,
      isMultiple,
      shown.grid,
      shown.value,
      showsValue,
      items.highlighted,
      items.tabStop,
      items.register,
      id,
      hasLabel,
      behavior,
    ],
  );

  if (!isActive && !isClosing) return null;
  return <ListContext value={context}>{element}</ListContext>;
};

const toPicks = (value: ComposerListValue) => {
  if (value === null) return [];
  return typeof value === "string" ? [value] : value;
};

export type ComposerLabelProps = PrimitiveProps<"div">;

/** Names the list for screen readers. */
export const ComposerLabel = ({
  className,
  render,
  style,
  ...elementProps
}: ComposerLabelProps) => {
  const { labelId, setHasLabel } = useList("Label");
  useIsomorphicLayoutEffect(() => {
    setHasLabel(true);
    return () => setHasLabel(false);
  }, [setHasLabel]);

  return useRenderElement(
    "div",
    { className, render, style },
    { props: [{ "data-composer-label": "" }, elementProps, { id: labelId }] },
  );
};

export type ComposerItemsProps = PrimitiveProps<"div">;

export const ComposerItems = ({
  className,
  render,
  style,
  ...elementProps
}: ComposerItemsProps) => {
  const { grid, isLoading, isPrefixList, itemsId, labelId, hasLabel, multiple } = useList("Items");
  return useRenderElement(
    "div",
    { className, render, style },
    {
      props: [
        {
          role: grid ? "grid" : "listbox",
          "aria-label": isPrefixList && !hasLabel ? "Suggestions" : undefined,
          "aria-labelledby": hasLabel ? labelId : undefined,
          "aria-multiselectable": multiple || undefined,
          "aria-busy": isLoading || undefined,
          "data-composer-items": "",
        },
        elementProps,
        { id: itemsId },
      ],
    },
  );
};

type GroupContextValue = { labelId: string; setHasLabel: (hasLabel: boolean) => void };

const GroupContext = createContext<GroupContextValue | null>(null);

export type ComposerGroupProps = PrimitiveProps<"div">;

export const ComposerGroup = ({
  className,
  render,
  style,
  ...elementProps
}: ComposerGroupProps) => {
  const { grid } = useList("Group");
  const labelId = useId();
  const [hasLabel, setHasLabel] = useState(false);
  const context = useMemo(() => ({ labelId, setHasLabel }), [labelId]);

  const element = useRenderElement(
    "div",
    { className, render, style },
    {
      props: [
        {
          role: grid ? "rowgroup" : "group",
          "aria-labelledby": hasLabel ? labelId : undefined,
          "data-composer-group": "",
        },
        elementProps,
      ],
    },
  );
  return <GroupContext value={context}>{element}</GroupContext>;
};

export type ComposerGroupLabelProps = PrimitiveProps<"div">;

export const ComposerGroupLabel = ({
  className,
  render,
  style,
  ...elementProps
}: ComposerGroupLabelProps) => {
  const group = use(GroupContext);
  if (!group) throw new Error("<Composer.GroupLabel> must be rendered inside <Composer.Group>.");
  const { labelId, setHasLabel } = group;
  useIsomorphicLayoutEffect(() => {
    setHasLabel(true);
    return () => setHasLabel(false);
  }, [setHasLabel]);

  return useRenderElement(
    "div",
    { className, render, style },
    {
      props: [
        { role: "presentation", "data-composer-group-label": "" },
        elementProps,
        { id: labelId },
      ],
    },
  );
};

export type ComposerItemState = { highlighted: boolean; selected: boolean; disabled: boolean };

export type ComposerItemProps = Omit<PrimitiveProps<"div", ComposerItemState>, "onClick"> & {
  /** Unique in the list. */
  value: string;
  /** Skipped by the keyboard, and can't be chosen. */
  disabled?: boolean;
  /**
   * The item was chosen, even if it was picked already. Runs before the list picks it, which
   * `event.preventPrimitiveHandler()` skips. A prefix list has removed the typed prefix by now.
   */
  onClick?: (
    event: PreventableEvent<React.MouseEvent<HTMLDivElement>>,
    details: { reason: ComposerListChooseReason },
  ) => void;
};

const ItemContext = createContext<{ selected: boolean } | null>(null);

export const ComposerItem = ({
  value,
  disabled = false,
  onClick,
  className,
  render,
  style,
  children,
  id: idProp,
  ...elementProps
}: ComposerItemProps) => {
  const list = useList("Item");
  const generatedId = useId();
  const id = idProp ?? generatedId;
  const elementRef = useRef<HTMLDivElement | null>(null);

  const { register, isPrefixList, grid } = list;
  useIsomorphicLayoutEffect(
    () => register(value, { id, getElement: () => elementRef.current, isDisabled: () => disabled }),
    [register, value, id, disabled],
  );

  const highlighted = list.highlighted === value;
  const selected = list.showsValue && toPicks(list.value).includes(value);

  const element = useRenderElement(
    "div",
    { className, render, style },
    {
      ref: elementRef,
      state: { highlighted, selected, disabled },
      props: [
        {
          role: grid ? "row" : "option",
          "aria-selected": list.showsValue ? selected : highlighted,
          "aria-disabled": disabled || undefined,
          tabIndex: isPrefixList ? undefined : list.tabStop === value ? 0 : -1,
          "data-composer-item": "",
          onMouseMove: (event) => {
            if (!disabled) list.onItemPointer(value, event.nativeEvent);
          },
          onFocus: (event) => {
            if (!disabled && !isPrefixList) list.onItemFocus(value, event.nativeEvent);
          },
          onClick: (event) => {
            if (!disabled) list.onItemClick({ value, event, onClick });
          },
          children: grid ? (
            // biome-ignore lint/a11y/useFocusableInteractive: the row takes the focus, for its one cell.
            <div role="gridcell" style={{ display: "contents" }}>
              {children}
            </div>
          ) : (
            children
          ),
        },
        elementProps,
        { id },
      ],
    },
  );

  const context = useMemo(() => ({ selected }), [selected]);
  return <ItemContext value={context}>{element}</ItemContext>;
};

const useItem = (part: string) => {
  const context = use(ItemContext);
  if (!context) throw new Error(`<Composer.${part}> must be rendered inside <Composer.Item>.`);
  return context;
};

export type ComposerItemIndicatorState = { selected: boolean };

export type ComposerItemIndicatorProps = PrimitiveProps<"span", ComposerItemIndicatorState> & {
  /** Keeps it in the DOM while the item isn't picked. Defaults to false. */
  keepMounted?: boolean;
};

/** Shown while the item is picked. */
export const ComposerItemIndicator = ({
  keepMounted = false,
  className,
  render,
  style,
  ...elementProps
}: ComposerItemIndicatorProps) => {
  const { selected } = useItem("ItemIndicator");
  return useRenderElement(
    "span",
    { className, render, style },
    {
      enabled: selected || keepMounted,
      state: { selected },
      props: [{ "aria-hidden": true, "data-composer-item-indicator": "" }, elementProps],
    },
  );
};

export type ComposerItemActionProps = PrimitiveProps<"button">;

/** A button in an item. Pressing it doesn't choose the item. */
export const ComposerItemAction = ({
  className,
  render,
  style,
  ...elementProps
}: ComposerItemActionProps) => {
  const { grid, isPrefixList } = useList("ItemAction");
  useItem("ItemAction");
  return useRenderElement(
    "button",
    { className, render, style },
    {
      props: [
        {
          type: "button" as const,
          tabIndex: grid || isPrefixList ? -1 : undefined,
          "data-composer-item-action": "",
        },
        elementProps,
      ],
    },
  );
};

export type ComposerEmptyProps = PrimitiveProps<"div">;

/** Shown while the list has no items and none are loading. */
export const ComposerEmpty = ({
  className,
  render,
  style,
  ...elementProps
}: ComposerEmptyProps) => {
  const { isEmpty } = useList("Empty");
  return useRenderElement(
    "div",
    { className, render, style },
    { enabled: isEmpty, props: [{ role: "status", "data-composer-empty": "" }, elementProps] },
  );
};

export type ComposerStatusProps = PrimitiveProps<"div">;

/** Announces its content when it changes, such as "Loading". */
export const ComposerStatus = ({
  className,
  render,
  style,
  ...elementProps
}: ComposerStatusProps) => {
  useList("Status");
  return useRenderElement(
    "div",
    { className, render, style },
    { props: [{ role: "status", "aria-atomic": true, "data-composer-status": "" }, elementProps] },
  );
};
