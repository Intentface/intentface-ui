"use client";

// What the composer knows about its lists: the entries useComposerLists declares, the mounted
// Composer.Lists, which list is open, and whose text the editor holds.

import type { RefObject } from "react";
import { makeEventPreventable } from "../internal/render/mergeProps";
import type { PreventableEvent } from "../internal/render/types";
import { suggestionRemainder } from "./fuzzy";
import {
  classifyStrayKey,
  classifyTreeKey,
  decideListKey,
  isField,
  type ListKeyOrigin,
  toKeyPress,
} from "./keyboard";
import type { RegisteredPrefix } from "./prefix-detection";
import type {
  ChipData,
  ComposerEditorHandle,
  ComposerListValue,
  ComposerSnapshot,
  RegisteredEditor,
  TriggerRule,
} from "./types";

type EntryBase = {
  name: string;
  isLoading: boolean;
  items: readonly { value: string; label?: string }[];
};

/** Opened by a prefix typed in the editor, which keeps the focus. */
export type PrefixEntry = EntryBase & {
  kind: "prefix";
  prefix: string;
  rule: TriggerRule;
  isEnabled: boolean;
  suggestion: boolean;
  placeholder: string;
};

/** Opened by the app. Text typed while it is open answers it. */
export type AnswerEntry = EntryBase & { kind: "answer"; isOpen: boolean };

export type ListEntry = PrefixEntry | AnswerEntry;

export type TriggerToken = { trigger: string | null; query: string };

export type ListKeyDownEvent =
  | PreventableEvent<React.KeyboardEvent<HTMLElement>>
  | (KeyboardEvent & Pick<PreventableEvent<React.KeyboardEvent>, PreventableKeys>);

type PreventableKeys = "preventPrimitiveHandler" | "primitiveHandlerPrevented";

export type ListHandle = {
  getName: () => string | undefined;
  getElement: () => HTMLElement | null;
  isActive: () => boolean;
  isGrid: () => boolean;
  canClose: () => boolean;
  getValue: () => ComposerListValue;
  getHighlighted: () => string | null;
  getPopup: () => ListPopup;
  onKeyDown: (event: ListKeyDownEvent, origin: ListKeyOrigin) => void;
  /** False when there is no item further in that direction. */
  navigate: (direction: 1 | -1, event: Event) => boolean;
  navigateRow: (direction: 1 | -1) => void;
  choose: () => void;
  /** False when the app cancelled it. */
  close: (event: Event) => boolean;
  clearHighlight: (event?: Event) => void;
  /** The user typed an answer, which replaces a single choice. */
  clearPick: (event: Event) => void;
};

export type ListPopup = { listboxId: string; optionId: string | null };

export type ListRegistrySnapshot = {
  entries: readonly ListEntry[];
  token: TriggerToken;
  active: string | null;
  /** The open list that typed text answers. A prefix list can be active on top of it. */
  answering: string | null;
  popup: ListPopup | null;
};

const NO_TOKEN: TriggerToken = { trigger: null, query: "" };

export const EMPTY_LISTS: ListRegistrySnapshot = {
  entries: [],
  token: NO_TOKEN,
  active: null,
  answering: null,
  popup: null,
};

const isEntryOpen = (entry: ListEntry, token: TriggerToken) =>
  entry.kind === "prefix" ? entry.isEnabled && entry.prefix === token.trigger : entry.isOpen;

export const findActiveEntry = (entries: readonly ListEntry[], token: TriggerToken) =>
  entries.find((entry) => isEntryOpen(entry, token)) ?? null;

const isOpenAnswer = (entry: ListEntry) => entry.kind === "answer" && entry.isOpen;

// A prefix after an open answer entry could never win, so it doesn't open at all.
const getPrefixes = (entries: readonly ListEntry[]): RegisteredPrefix[] => {
  const answerIndex = entries.findIndex(isOpenAnswer);
  const reachable = answerIndex === -1 ? entries : entries.slice(0, answerIndex);
  return reachable.flatMap((entry) =>
    entry.kind === "prefix" && entry.isEnabled
      ? [{ prefix: entry.prefix, triggerRule: entry.rule }]
      : [],
  );
};

const isSameEntry = (a: ListEntry, b: ListEntry | undefined) => {
  if (!b || a.name !== b.name || a.isLoading !== b.isLoading) return false;
  if (a.kind === "answer") return b.kind === "answer" && a.isOpen === b.isOpen;
  return b.kind === "prefix" && a.prefix === b.prefix && a.isEnabled === b.isEnabled;
};

const isEditorEmpty = (editor: RegisteredEditor) => editor.serialize().text === "";

export const readSnapshot = (editor: RegisteredEditor): ComposerSnapshot | null =>
  isEditorEmpty(editor) ? null : editor.getSnapshot();

const CONTROL =
  "button, a[href], input, select, textarea, [contenteditable], [role=button], [role=checkbox], [role=radio], [role=switch]";

/** The controls inside an item, which act for themselves instead of choosing it. */
export const getControls = (item: HTMLElement) =>
  [...item.querySelectorAll<HTMLElement>(CONTROL)].filter(
    (control) => !control.matches(":disabled"),
  );

// An item can itself be rendered as a button or a link.
const isControl = (target: EventTarget | null) => {
  const control = target instanceof Element ? target.closest(CONTROL) : null;
  return control !== null && !control.matches("[data-composer-item]");
};

export const isInsideControl = (target: EventTarget | null, item: Element) => {
  if (!(target instanceof Element)) return false;
  const control = target.closest(CONTROL);
  return control !== null && control !== item && item.contains(control);
};

const createHint = (badge: Element) => {
  const hint = badge.ownerDocument.createElement("span");
  hint.setAttribute("data-command-hint", "");
  hint.setAttribute("contenteditable", "false");
  hint.setAttribute("aria-hidden", "true");
  badge.appendChild(hint);
  return hint;
};

const FOCUS_IN_PLACE: FocusOptions = { preventScroll: true };

export type ListRegistry = ReturnType<typeof createListRegistry>;

export const createListRegistry = ({
  editorRef,
  controller,
  rootRef,
  isFocusOutside,
}: {
  editorRef: RefObject<RegisteredEditor | null>;
  controller: ComposerEditorHandle;
  rootRef: RefObject<HTMLElement | null>;
  isFocusOutside: () => boolean;
}) => {
  const listeners = new Set<() => void>();
  const handles = new Set<ListHandle>();
  let entries: readonly ListEntry[] = [];
  let owner: object | null = null;
  let token = NO_TOKEN;
  let snapshot = EMPTY_LISTS;

  const findEntry = (name: string | null | undefined) =>
    entries.find((entry) => entry.name === name) ?? null;

  const findHandle = (name: string | null) => {
    if (name === null) return null;
    return [...handles].find((handle) => handle.getName() === name && handle.isActive()) ?? null;
  };

  const getActive = () => findActiveEntry(entries, token);
  const getAnswering = () => entries.find(isOpenAnswer)?.name ?? null;

  const refresh = () => {
    const active = getActive();
    const popup = active?.kind === "prefix" ? (findHandle(active.name)?.getPopup() ?? null) : null;
    const isSamePopup =
      snapshot.popup?.listboxId === popup?.listboxId &&
      snapshot.popup?.optionId === popup?.optionId;
    const hasSameEntries =
      entries.length === snapshot.entries.length &&
      entries.every((entry, index) => isSameEntry(entry, snapshot.entries[index]));
    const next: ListRegistrySnapshot = {
      entries: hasSameEntries ? snapshot.entries : entries,
      token,
      active: active?.name ?? null,
      answering: getAnswering(),
      popup: isSamePopup ? snapshot.popup : popup,
    };
    syncHint();

    const isSame =
      hasSameEntries &&
      next.popup === snapshot.popup &&
      next.token === snapshot.token &&
      next.active === snapshot.active &&
      next.answering === snapshot.answering;
    if (isSame) return;
    snapshot = next;
    for (const listener of listeners) listener();
  };

  // The engine owns the badge's DOM, so the hint is written by hand.
  const syncHint = () => {
    const active = getActive();
    if (active?.kind !== "prefix") return;
    const badge = editorRef.current?.getRootElement()?.querySelector("[data-command-badge]");
    if (!badge) return;

    const highlighted = findHandle(active.name)?.getHighlighted() ?? null;
    const label = active.items.find((item) => item.value === highlighted)?.label;
    const suggestion =
      active.suggestion && label !== undefined ? suggestionRemainder(token.query, label) : null;
    const text = suggestion ?? (token.query === "" ? active.placeholder : null);

    const existing = badge.querySelector("[data-command-hint]");
    if (!text) {
      existing?.remove();
      return;
    }
    const hint = existing ?? createHint(badge);
    if (hint.textContent !== text) hint.textContent = text;
  };

  // Null while the editor holds the message, otherwise the list its text answers.
  let textOwner: string | null = null;
  let isTextControlled = false;
  const drafts = new Map<string | null, ComposerSnapshot>();

  const switchTextOwner = () => {
    const next = getAnswering();
    if (next === textOwner) return;
    const previous = textOwner;
    textOwner = next;
    const editor = editorRef.current;
    if (isTextControlled || !editor) return;

    const draft = readSnapshot(editor);
    const isPreviousOpen =
      previous === null || entries.some((entry) => entry.name === previous && isOpenAnswer(entry));
    if (draft && isPreviousOpen) drafts.set(previous, draft);
    else drafts.delete(previous);

    const restored = drafts.get(next) ?? null;
    drafts.delete(next);
    if (draft || restored) editor.applySnapshot(restored);
  };

  const syncTextOwner = () => {
    const editor = editorRef.current;
    if (editor) editor.whenComposed(switchTextOwner);
    else switchTextOwner();
  };

  const clearAnswerText = () => {
    const editor = editorRef.current;
    if (isTextControlled || textOwner === null || !editor || isEditorEmpty(editor)) return;
    editor.applySnapshot(null);
  };

  let hasLostFocus = false;

  const returnFocusToEditor = () => {
    const root = rootRef.current;
    const isOnPage = root?.ownerDocument.activeElement === root?.ownerDocument.body;
    if (hasLostFocus || (!isOnPage && !isFocusOutside())) controller.focus(FOCUS_IN_PLACE);
  };

  const setEntries = (nextOwner: object, next: readonly ListEntry[]) => {
    owner = nextOwner;
    const wasAnswering = snapshot.answering !== null;
    entries = next;
    const isTokenOrphaned =
      token.trigger !== null && !getPrefixes(entries).some((it) => it.prefix === token.trigger);
    if (isTokenOrphaned) editorRef.current?.closeCommands();
    refresh();
    syncTextOwner();
    if (wasAnswering && getAnswering() === null) returnFocusToEditor();
    hasLostFocus = false;
  };

  // StrictMode replays the effect that calls this, and a keyed parent swaps owners in one
  // commit; neither may close the lists.
  const releaseEntries = (released: object) => {
    queueMicrotask(() => {
      if (owner !== released || !rootRef.current?.isConnected) return;
      setEntries(released, []);
      owner = null;
    });
  };

  const setToken = (next: TriggerToken) => {
    if (next.trigger !== token.trigger || next.query !== token.query) token = next;
    refresh();
  };

  // The editor offers its keys before it acts on them, and they bubble to Composer.Root after.
  const offeredKeys = new WeakSet<Event>();

  const findKeyTarget = (
    target: EventTarget | null,
  ): { handle: ListHandle; origin: ListKeyOrigin }[] => {
    const root = rootRef.current;
    const active = getActive();
    const activeHandle = findHandle(active?.name ?? null);
    const editor = editorRef.current?.getRootElement() ?? null;

    if (target instanceof Element && editor?.contains(target)) {
      return activeHandle ? [{ handle: activeHandle, origin: "editor" }] : [];
    }
    if (isField(target)) return [];

    const composerHandle = active?.kind === "answer" ? activeHandle : null;
    const container = [...handles].find(
      (handle) => target instanceof Node && handle.getElement()?.contains(target),
    );
    if (container && !container.isActive()) return [];
    if (container === composerHandle && container) return [{ handle: container, origin: "list" }];

    const composerTarget = (origin: ListKeyOrigin) =>
      composerHandle ? [{ handle: composerHandle, origin }] : [];
    if (container) return [{ handle: container, origin: "list" }, ...composerTarget("part")];

    if (classifyStrayKey(target, root)) return composerTarget("page");
    const isPart = classifyTreeKey(target, { root, editor, options: null }) === "part";
    return isPart ? composerTarget("part") : [];
  };

  const handleListKey = (
    handle: ListHandle,
    origin: ListKeyOrigin,
    event: ListKeyDownEvent,
  ): boolean => {
    const native = "nativeEvent" in event ? event.nativeEvent : event;
    const usesEditor = findEntry(handle.getName()) !== null;
    const action = decideListKey(toKeyPress(native), {
      origin,
      onControl: origin === "list" && isControl(native.target),
      highlighted: handle.getHighlighted() !== null,
      usesEditor,
      grid: handle.isGrid(),
      canClose: handle.canClose() && classifyStrayKey(native.target, rootRef.current) !== "around",
    });
    switch (action?.type) {
      case undefined:
        return false;
      case "close":
        if (handle.close(native) && usesEditor) clearAnswerText();
        return true;
      case "navigate":
        if (!handle.navigate(action.direction, native) && usesEditor) {
          handle.clearHighlight(native);
          controller.focus(FOCUS_IN_PLACE);
        }
        return true;
      case "navigate-row":
        handle.navigateRow(action.direction);
        return true;
      case "choose":
        handle.choose();
        return true;
      case "type-answer":
        handle.clearHighlight(native);
        controller.focus(FOCUS_IN_PLACE);
        controller.insertText(action.character);
        handle.clearPick(native);
        return true;
    }
  };

  /**
   * Offers a key to the lists it is meant for: the app's onKeyDown first, then the defaults.
   * True when nothing else in the composer may act on it.
   */
  const handleKeyDown = (event: ListKeyDownEvent): boolean => {
    const native = "nativeEvent" in event ? event.nativeEvent : event;
    if (offeredKeys.has(native)) return false;
    offeredKeys.add(native);
    const press = toKeyPress(native);
    if (press.composing || press.handled || event.primitiveHandlerPrevented) return false;

    for (const { handle, origin } of findKeyTarget(native.target)) {
      handle.onKeyDown(event, origin);
      if (event.primitiveHandlerPrevented || event.defaultPrevented) return true;
      const isPrefixList = findEntry(handle.getName())?.kind === "prefix";
      if (isPrefixList) return false;
      if (handleListKey(handle, origin, event)) {
        event.preventDefault();
        return true;
      }
      if (event.key !== "Escape") return false;
    }
    return false;
  };

  const handleStrayKeyDown = (native: KeyboardEvent) => {
    if (!classifyStrayKey(native.target, rootRef.current)) return false;
    const event = native as KeyboardEvent &
      Pick<PreventableEvent<React.KeyboardEvent>, PreventableKeys>;
    makeEventPreventable(event as unknown as PreventableEvent<React.KeyboardEvent>);
    return handleKeyDown(event);
  };

  const getActiveHandle = (kind: ListEntry["kind"]) => {
    const active = getActive();
    return active?.kind === kind ? findHandle(active.name) : null;
  };

  const insertChip = (name: string, chip: Omit<ChipData, "prefix">) => {
    const entry = findEntry(name);
    const prefix = entry?.kind === "prefix" ? entry.prefix : "";
    // Only a chip's own fields: apps pass their whole item.
    const { value, label, icon } = chip;
    editorRef.current?.insertChipAtTrigger({ prefix, value, label, icon });
  };

  const closePrefixList = (name: string) => {
    if (getActive()?.name === name) editorRef.current?.dismissCommands();
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    refresh,
    syncHint,

    registerList: (handle: ListHandle) => {
      handles.add(handle);
      refresh();
      return () => {
        handles.delete(handle);
        refresh();
      };
    },
    hasList: (name: string) => findHandle(name) !== null,
    isInList: (element: Element) =>
      [...handles].some((handle) => handle.getElement()?.contains(element)),
    setEntries,
    releaseEntries,
    getPrefixes: () => getPrefixes(entries),
    hasOpenPrefix: () => getActive()?.kind === "prefix",
    ownsPrefix: (prefix: string | null) =>
      getPrefixes(entries).some((entry) => entry.prefix === prefix),
    setToken,
    insertChip,
    closePrefixList,
    getPrefixHandle: () => getActiveHandle("prefix"),

    noteLostFocus: () => {
      hasLostFocus = true;
    },
    forgetLostFocus: () => {
      hasLostFocus = false;
    },
    isFocusOutside,
    handleEditorFocus: () => getActiveHandle("answer")?.clearHighlight(),
    handleTyping: (event: Event) => {
      const handle = getActiveHandle("answer");
      handle?.clearHighlight(event);
      handle?.clearPick(event);
    },
    handleKeyDown,
    handleStrayKeyDown,

    getTextOwner: () => textOwner,
    setTextControlled: (isControlled: boolean) => {
      isTextControlled = isControlled;
    },
    applyDefaultValue: (value: ComposerSnapshot) => {
      if (textOwner === null) editorRef.current?.applySnapshot(value);
      else drafts.set(null, value);
    },
    clearAnswerText,
    /** The answer Enter or Composer.Submit sends, or null when they send the message. */
    readAnswer: () => {
      const list = getAnswering();
      if (list === null) return null;
      const handle = [...handles].find((candidate) => candidate.getName() === list);
      return { list, value: handle?.getValue() ?? null };
    },
    reset: () => {
      entries = [];
      token = NO_TOKEN;
      textOwner = null;
      drafts.clear();
      refresh();
    },
  };
};
