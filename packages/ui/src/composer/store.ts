"use client";

// Composer store — all reactive composer state in one store, so useComposer
// can offer Zustand-style selectors and components re-render only for the
// slice they read. Actions and refs are created once and survive every
// update; a slice's identity changes only when that slice's data changes.
//
// Instance model: every Composer.Root owns a store (an explicit
// Composer.createStore() handle, or one created per mount) and provides it via
// ComposerStoreContext. Inside the tree, useComposer resolves it implicitly;
// outside, useComposerStore(store, selector) and store.controller take an
// explicit handle — no global fallback, so state is never read or driven by
// accident. SSR-safe by invariant: every write happens in an effect or event
// handler (client-only), so server renders only ever read the pristine
// snapshot.

import { createContext, type RefObject, use, useSyncExternalStore } from "react";
import type { AskUserOptionsHandle } from "../ask-user";
import {
  type AttachmentErrorCode,
  type AttachmentItem,
  revokeAttachmentUrl,
  toAttachmentItem,
} from "../attachments";
import {
  type AskUserEffect,
  type AskUserEvent,
  type AskUserFlow,
  type AskUserView,
  IDLE_FLOW,
  parseQuestions,
  reduceAskUser,
  viewAskUser,
} from "./ask-user-machine";
import {
  type AttachmentStoreAction,
  type AttachmentStoreConfig,
  attachmentReducer,
  INITIAL_ATTACHMENT_STATE,
} from "./attachments-machine";
import {
  type ComposerKeyAction,
  type ComposerKeyState,
  classifyStrayKey,
  classifyTreeKey,
  decideComposerKey,
  toKeyPress,
} from "./keyboard";
import type {
  AskUserQuestion,
  ComposerEditorHandle,
  ComposerSubmitData,
  RegisteredEditor,
} from "./types";

// ---------------------------------------------------------------------------
// Editor controller — the null-safe imperative surface over the store's
// registered editor. Safe to hold before any editor mounts and across
// engine swaps; every call no-ops (or returns an empty value) while no
// editor is registered.
// ---------------------------------------------------------------------------

export type ComposerEditorState = ComposerEditorHandle & {
  getText: () => string;
  setText: (text: string) => void;
  serialize: () => { text: string };
  ensureFocus: () => void;
};

const createEditorController = (
  editorRef: RefObject<RegisteredEditor | null>,
): ComposerEditorState => ({
  focus: (options) => editorRef.current?.focus(options),
  blur: () => editorRef.current?.blur(),
  clear: () => editorRef.current?.clear(),
  insertText: (text) => editorRef.current?.insertText(text),
  insertChip: (chip) => editorRef.current?.insertChip(chip),
  getText: () => editorRef.current?.getText() ?? "",
  setText: (text) => editorRef.current?.setText(text),
  serialize: () => editorRef.current?.serialize() ?? { text: "" },
  ensureFocus: () => {
    const editor = editorRef.current;
    if (editor && !editor.isFocused()) editor.focus();
  },
});

// ---------------------------------------------------------------------------
// State slices
// ---------------------------------------------------------------------------

export type ComposerAttachmentsState = {
  items: AttachmentItem[];
  add: (files: File[] | FileList) => void;
  remove: (id: string) => void;
  openFileDialog: () => void;
  error: AttachmentErrorCode | null;
  isDragging: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  globalDropRef: RefObject<boolean>;
};

// The flow's actions do nothing unless a question is being asked.
export type ComposerAskUserState = ComposerPanelSlice &
  AskUserView & {
    toggleOption: (label: string) => void;
    continueStep: (freeText?: string) => void;
    dismissStep: () => void;
    clearSelections: () => void;
    goBack: () => void;
    goNext: () => void;
    optionsRef: RefObject<AskUserOptionsHandle | null>;
  };

// The shared skeleton every native panel slice (commands, ask-user, and later
// tool-approval) is built on: `active` is the logical open flag a consumer gates
// on (`{commands.active && <…/>}`); `present` is sticky-true — it stays set through
// the close animation so the panel can keep the last content mounted while it
// animates out, and is cleared only by finalizePanelClose() once the animation
// ends. Each slice adds its own payload/actions on top.
export type ComposerPanelSlice = { active: boolean; present: boolean };

// Command-list state: the plugin mirror (whether a trigger prefix is active,
// which one, the query typed after it) plus the navigation highlight. The
// highlight lives here — not in the CommandList component — so the editor's
// keydown handler (outside React) can move it through a plain store method
// instead of a bridged ref. It's a raw index; readers wrap it by item count.
export type ComposerCommandsState = ComposerPanelSlice & {
  trigger: string | null;
  query: string;
  highlightIndex: number;
  /** DOM id of the highlighted option row — the editor's aria-activedescendant. Written by the mounted Command as the highlight resolves. */
  activeOptionId: string | null;
};

/** A part's layout box in whole CSS px (offsetWidth / offsetHeight). */
export type ComposerBox = { readonly width: number; readonly height: number };

/** Composer.Root's box, with Composer.Container's nested: no container size without a root size. */
export type ComposerSize = ComposerBox & { readonly container: ComposerBox | null };

export type ComposerState = {
  // Data only — the reactive editor flags. The imperative methods live on
  // store.controller (or useComposerController()), so a component that only
  // needs to know whether the editor has content doesn't hold a handle to
  // everything that can mutate it.
  textarea: { hasContent: boolean };
  isSubmitting: boolean;
  commands: ComposerCommandsState;
  attachments: ComposerAttachmentsState;
  askUser: ComposerAskUserState;
  /** null while no Composer.Root is mounted (server, before the first commit, after an explicit store's Root unmounts). 0 is a real measurement. */
  size: ComposerSize | null;
};

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export type ComposerStore = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ComposerState;
  /** The state as the server rendered it, with `size` null. Pass it as useSyncExternalStore's getServerSnapshot, so hydration matches the server HTML after the Root has measured. */
  getServerSnapshot: () => ComposerState;
  // Everything but `size`, so a Panel or Popover callback doesn't re-render on
  // every wrapped line. Not consumer API, like the bridges below.
  getContentSnapshot: () => Omit<ComposerState, "size">;
  // Bridges for props and editor/document integrations — not consumer API.
  setSize: (next: ComposerSize | null) => void;
  setHasContent: (value: boolean) => void;
  setIsSubmitting: (value: boolean) => void;
  setCommands: (next: { active: boolean; trigger: string | null; query: string }) => void;
  setActiveOptionId: (id: string | null) => void;
  /**
   * Stable per-instance id for the command listbox — the editor references it
   * via aria-controls; option rows derive their ids from it. Assigned by the
   * mounting Composer.Root from React's useId (SSR-stable); the factory can't
   * mint it because explicit handles are created outside React.
   */
  listboxId: string;
  moveHighlight: (direction: number) => void;
  setHighlight: (index: number) => void;
  setQuestions: (questions: AskUserQuestion[] | null) => void;
  setDragging: (active: boolean) => void;
  /**
   * Composer.Attachments' hold on file intake, taken in a layout effect. The
   * latest holder sets the policy, and intake stays on until the last one lets
   * go. Returns the release.
   */
  claimAttachments: (policy: AttachmentPolicy) => () => void;
  /**
   * A departing Composer.Attachments' passive cleanup, given the file input it
   * rendered. Once no holder is left and the root stays, it clears the files,
   * unless the input is still in the document (StrictMode, a hidden
   * <Activity>): those are kept for the holder's return.
   */
  settleAttachments: (input: HTMLInputElement | null) => void;
  /** Composer.Root's keydown: the question's and generation's keys for anything in its tree. True when it used the key; the caller marks it used. */
  handleKeyDown: (event: KeyboardEvent) => boolean;
  /** The question's keys when focus fell onto the page itself or a container around the composer. Mounted by Composer.Root; returns the cleanup. */
  listenForStrayKeys: (ownerDocument: Document) => () => void;
  // Clears `present` on native panel slices whose `active` is false — the Panel calls
  // this once its close animation finishes, so closing content stays mounted until then.
  finalizePanelClose: () => void;
  /**
   * Sends the composer: continues the step while a question is being asked,
   * otherwise delivers the message through the mounted Root's onSubmit and
   * clears the editor and attachments. Enter and Composer.Submit send through it.
   */
  submit: () => Promise<void>;
  reset: () => void;
  // The store's editor engine: registered by the mounted Textarea as a
  // RegisteredEditor adapter, driven through the controller (a null-safe port
  // over editorRef).
  editorRef: RefObject<RegisteredEditor | null>;
  controller: ComposerEditorState;
  registerEditor: (editor: RegisteredEditor) => () => void;
  // The mounted Composer.Container's element, registered by its render ref.
  // Composer.Popover anchors to the active command badge inside the editor, but
  // observes this box to reposition — the badge moves when the container grows
  // (attachments strip, multi-line input).
  containerRef: RefObject<HTMLElement | null>;
  // The mounted Composer.Root's element, a <form> when rendered as one.
  rootRef: RefObject<HTMLElement | null>;
  // Co-located refs the mounted Composer wires up at runtime.
  attachmentConfigRef: RefObject<AttachmentStoreConfig>;
  onSubmitRef: RefObject<((data: ComposerSubmitData) => void | Promise<void>) | null>;
  // The mounted Submit's stop while generating; an Escape in Composer.Root calls it.
  stopGeneratingRef: RefObject<(() => void) | null>;
  // Invokes the active list's current selection. Registered by the mounted
  // CommandList via a callback ref (commit-time), not an effect.
  commandSelectRef: RefObject<(() => void) | null>;
};

export type AttachmentPolicy = Omit<AttachmentStoreConfig, "enabled"> & { globalDrop: boolean };

// Enter and Composer.Submit send through the store, not a native submit, so a
// <form> root runs its validation here: a required, empty Composer.Textarea
// blocks an attachment-only send as it would a native submit.
const isRootValid = (root: HTMLElement | null) =>
  !(root instanceof HTMLFormElement) || root.noValidate || root.reportValidity();

// Focus moves the composer makes itself — back to the input, or in from an
// option. The composer is on screen already, and the browser's focus-scroll
// would also move the page around an embedded composer.
const FOCUS_IN_PLACE: FocusOptions = { preventScroll: true };

const deferBy = (
  after: Extract<AskUserEffect, { type: "focus-options" }>["after"],
  run: () => void,
) => {
  if (after === "frame") requestAnimationFrame(run);
  else queueMicrotask(run);
};

// ---------------------------------------------------------------------------
// Store factory
// ---------------------------------------------------------------------------

export const createComposerStore = (): ComposerStore => {
  // --- Subscriptions & refs
  const listeners = new Set<() => void>();
  const notify = () => {
    combined = null;
    unmeasured = null;
    for (const listener of listeners) listener();
  };

  // Per-store editor engine behind a null-safe controller.
  const editorRef: RefObject<RegisteredEditor | null> = { current: null };
  const controller = createEditorController(editorRef);
  const registerEditor = (editor: RegisteredEditor) => {
    editorRef.current = editor;
    return () => {
      if (editorRef.current === editor) editorRef.current = null;
    };
  };

  // Imperative refs co-located with the store; not reactive.
  const containerRef: RefObject<HTMLElement | null> = { current: null };
  const rootRef: RefObject<HTMLElement | null> = { current: null };
  const optionsRef: RefObject<AskUserOptionsHandle | null> = { current: null };
  const fileInputRef: RefObject<HTMLInputElement | null> = { current: null };
  const globalDropRef: RefObject<boolean> = { current: false };
  // Attachments are off until Composer.Attachments mounts and writes its
  // policy over this one.
  const attachmentConfigRef: RefObject<AttachmentStoreConfig> = {
    current: {
      enabled: false,
      accept: "",
      maxFiles: Number.POSITIVE_INFINITY,
      maxFileSize: Number.POSITIVE_INFINITY,
      convert: toAttachmentItem,
      destroy: revokeAttachmentUrl,
    },
  };
  const onSubmitRef: RefObject<((data: ComposerSubmitData) => void | Promise<void>) | null> = {
    current: null,
  };
  const commandSelectRef: RefObject<(() => void) | null> = { current: null };
  const stopGeneratingRef: RefObject<(() => void) | null> = { current: null };

  // Canonical machine states; the snapshot mirrors them on every update.
  let attachmentState = INITIAL_ATTACHMENT_STATE;
  let flow: AskUserFlow = IDLE_FLOW;
  let snapshot: Omit<ComposerState, "size">;
  // Owned by the size tracker, so reset() leaves it alone: nulling it under a
  // mounted Root would leave the tracker's last value blocking the next publish.
  let size: ComposerSize | null = null;
  // getSnapshot's merged view, rebuilt after each notify so its identity holds
  // between them, as useSyncExternalStore requires.
  let combined: ComposerState | null = null;
  // getServerSnapshot's view, rebuilt the same way: the server lays nothing
  // out, so its size is always null.
  let unmeasured: ComposerState | null = null;

  // --- Setters
  const setSize = (next: ComposerSize | null) => {
    if (size === next) return;
    size = next;
    notify();
  };

  const setHasContent = (value: boolean) => {
    if (snapshot.textarea.hasContent === value) return;
    snapshot = { ...snapshot, textarea: { ...snapshot.textarea, hasContent: value } };
    notify();
  };

  const setIsSubmitting = (value: boolean) => {
    if (snapshot.isSubmitting === value) return;
    snapshot = { ...snapshot, isSubmitting: value };
    notify();
  };

  const setCommands = (next: { active: boolean; trigger: string | null; query: string }) => {
    const current = snapshot.commands;
    if (
      current.active === next.active &&
      current.trigger === next.trigger &&
      current.query === next.query
    ) {
      return;
    }
    // Re-point the highlight at the first row whenever the active token or its
    // query changes, so filtering always lands on the top match.
    const resetHighlight = current.trigger !== next.trigger || current.query !== next.query;
    snapshot = {
      ...snapshot,
      commands: {
        ...next,
        // Sticky: opening sets present; closing leaves it set until the panel's
        // exit animation finishes and finalizePanelClose() clears it.
        present: next.active || current.present,
        highlightIndex: resetHighlight ? 0 : current.highlightIndex,
        // A closed popup has no active descendant; while open, the mounted
        // Command re-derives it as the highlight resolves.
        activeOptionId: next.active ? current.activeOptionId : null,
      },
    };
    notify();
  };

  // The editor's aria-activedescendant target — written by the mounted
  // Command, which is where highlight index resolves against the item list.
  const setActiveOptionId = (id: string | null) => {
    if (snapshot.commands.activeOptionId === id) return;
    snapshot = { ...snapshot, commands: { ...snapshot.commands, activeOptionId: id } };
    notify();
  };

  // Move the highlight by ±1 (raw, unbounded). The active CommandList wraps it
  // by its item count when reading, so the store needs no item knowledge.
  const moveHighlight = (direction: number) => {
    const { commands } = snapshot;
    snapshot = {
      ...snapshot,
      commands: { ...commands, highlightIndex: commands.highlightIndex + direction },
    };
    notify();
  };

  // Set the highlight to an absolute index (hover).
  const setHighlight = (index: number) => {
    if (snapshot.commands.highlightIndex === index) return;
    snapshot = { ...snapshot, commands: { ...snapshot.commands, highlightIndex: index } };
    notify();
  };

  // --- Attachments
  // Each item is released by the destroy of the policy that accepted it, even
  // after another Composer.Attachments has taken over.
  const destroyers = new WeakMap<AttachmentItem, (item: AttachmentItem) => void>();
  const destroyItem = (item: AttachmentItem) =>
    (destroyers.get(item) ?? attachmentConfigRef.current.destroy)(item);

  const dispatchAttachments = (action: AttachmentStoreAction) => {
    const config = attachmentConfigRef.current;
    const next = attachmentReducer(attachmentState, action, { ...config, destroy: destroyItem });
    if (next === attachmentState) return;
    if (action.type === "add") {
      for (const item of next.items) {
        if (!destroyers.has(item)) destroyers.set(item, config.destroy);
      }
    }
    attachmentState = next;
    snapshot = {
      ...snapshot,
      attachments: { ...snapshot.attachments, items: next.items, error: next.error },
    };
    notify();
  };

  const setDragging = (active: boolean) => {
    if (snapshot.attachments.isDragging === active) return;
    snapshot = { ...snapshot, attachments: { ...snapshot.attachments, isDragging: active } };
    notify();
  };

  // Mounted Composer.Attachments, oldest first; the newest sets the policy.
  const holders: AttachmentPolicy[] = [];
  // The input of a holder that left while its input stayed in the document (a
  // hidden <Activity>). Its files wait for it; once the input is gone for good,
  // nothing will show them again, so they are cleared.
  let waitingInput: HTMLInputElement | null = null;

  const clearAbandonedFiles = () => {
    if (!waitingInput || waitingInput.isConnected) return;
    waitingInput = null;
    dispatchAttachments({ type: "reset" });
  };

  const applyHolders = () => {
    const top = holders.at(-1);
    if (top) {
      const { globalDrop, ...policy } = top;
      attachmentConfigRef.current = { ...policy, enabled: true };
      globalDropRef.current = globalDrop;
    } else {
      attachmentConfigRef.current = { ...attachmentConfigRef.current, enabled: false };
      globalDropRef.current = false;
      setDragging(false);
    }
  };

  const claimAttachments = (policy: AttachmentPolicy) => {
    clearAbandonedFiles();
    waitingInput = null;
    holders.push(policy);
    applyHolders();
    return () => {
      const index = holders.indexOf(policy);
      if (index !== -1) holders.splice(index, 1);
      applyHolders();
    };
  };

  const settleAttachments = (input: HTMLInputElement | null) => {
    // Another holder took over (a keyed replacement) and shows the files; or
    // the whole composer went, and the root decides.
    if (holders.length || !rootRef.current?.isConnected) return;
    if (input?.isConnected) {
      waitingInput = input;
      return;
    }
    dispatchAttachments({ type: "reset" });
  };

  // --- Ask-user
  // A field or control outside this composer holds focus. The body, an element
  // around the composer (classifyStrayKey) and the composer's own parts,
  // portaled options included, do not.
  const isFocusHeldElsewhere = () => {
    const root = rootRef.current;
    const active = root?.ownerDocument.activeElement;
    if (!root || !active) return false;
    if (root.contains(active) || optionsRef.current?.getElement()?.contains(active)) return false;
    return classifyStrayKey(active, root) === null;
  };

  // The execute half of the ask-user flow: replay a transition's effects
  // against the editor controller, the options handle, and the submit
  // callback. Input-content state is the editor engine's own job — engines
  // report programmatic setText/clear through their update path.
  const runAskUserEffects = (effects: AskUserEffect[]) => {
    for (const effect of effects) {
      switch (effect.type) {
        case "clear-input":
          controller.clear();
          break;
        case "set-input-text":
          controller.setText(effect.text);
          break;
        case "focus-input":
          controller.focus(FOCUS_IN_PLACE);
          break;
        case "focus-options":
          // Focus lands on the step's highlighted option (roving tabindex),
          // never on <body>, once its options have registered. The flow may
          // have left asking by then.
          deferBy(effect.after, () => {
            if (flow.phase !== "asking") return;
            // New questions arrive unbidden, so they leave focus where the user
            // put it; a step change follows the user's own answer.
            if (effect.after === "frame" && isFocusHeldElsewhere()) return;
            optionsRef.current?.focusHighlighted();
          });
          break;
        case "reset-highlight":
          optionsRef.current?.resetHighlight();
          break;
        case "submit-answers":
          onSubmitRef.current?.({ kind: "answers", answers: effect.answers });
          break;
      }
    }
  };

  const dispatchAskUser = (event: AskUserEvent) => {
    const { flow: next, effects } = reduceAskUser(flow, event);
    if (next !== flow) {
      flow = next;
      const view = viewAskUser(next);
      snapshot = {
        ...snapshot,
        askUser: {
          ...snapshot.askUser,
          ...view,
          // Sticky, same as commands: cleared by finalizePanelClose() after the exit.
          present: view.active || snapshot.askUser.present,
        },
      };
      notify();
    }
    runAskUserEffects(effects);
  };

  const setQuestions = (questions: AskUserQuestion[] | null) => {
    dispatchAskUser({ type: "questions-changed", questions: parseQuestions(questions) });
  };

  // --- Keys
  // The composer's layers, the question then generation. Root runs them for
  // keys in its tree; the page listener for keys on the page itself or on a
  // container around the composer, so a chrome click that drops focus to <body>
  // or to a focusable popup doesn't strand the question.
  const readKeyState = (): ComposerKeyState => ({
    question:
      flow.phase === "asking"
        ? { phase: "asking", highlighted: optionsRef.current?.highlightedValue != null }
        : { phase: "none" },
    canStopGenerating: stopGeneratingRef.current !== null,
  });

  const runComposerKey = (action: ComposerKeyAction) => {
    const options = optionsRef.current;
    switch (action.type) {
      case "dismiss-step":
        dispatchAskUser({ type: "dismiss-step" });
        return;
      case "stop-generating":
        stopGeneratingRef.current?.();
        return;
      case "navigate-options":
        // Past either end of the list, focus returns to the input.
        if (options?.navigate(action.direction) === null) controller.focus(FOCUS_IN_PLACE);
        return;
      case "select-option": {
        const item = options?.select();
        if (item) dispatchAskUser({ type: "select-option", label: item.value });
        return;
      }
      case "change-step":
        dispatchAskUser({
          type: action.direction < 0 ? "step-back" : "step-forward",
          currentText: controller.getText(),
        });
        return;
      case "type-answer":
        options?.clearHighlight();
        controller.focus(FOCUS_IN_PLACE);
        controller.insertText(action.character);
        return;
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const origin = classifyTreeKey(event.target, {
      root: rootRef.current,
      editor: editorRef.current?.getRootElement() ?? null,
      options: optionsRef.current?.getElement() ?? null,
    });
    const action = decideComposerKey(toKeyPress(event), readKeyState(), origin);
    if (!action) return false;
    runComposerKey(action);
    return true;
  };

  // Every other target has a closer owner: Root for its tree, the field or
  // control itself otherwise.
  const listenForStrayKeys = (ownerDocument: Document) => {
    const handleStrayKey = (event: KeyboardEvent) => {
      const origin = classifyStrayKey(event.target, rootRef.current);
      if (!origin) return;
      const action = decideComposerKey(toKeyPress(event), readKeyState(), origin);
      if (!action) return;
      event.preventDefault();
      runComposerKey(action);
    };
    ownerDocument.addEventListener("keydown", handleStrayKey);
    return () => ownerDocument.removeEventListener("keydown", handleStrayKey);
  };

  // --- Initial snapshot
  snapshot = {
    textarea: { hasContent: false },
    isSubmitting: false,
    commands: {
      active: false,
      present: false,
      trigger: null,
      query: "",
      highlightIndex: 0,
      activeOptionId: null,
    },
    attachments: {
      items: attachmentState.items,
      error: attachmentState.error,
      isDragging: false,
      add: (files) => dispatchAttachments({ type: "add", files }),
      remove: (id) => dispatchAttachments({ type: "remove", id }),
      openFileDialog: () => fileInputRef.current?.click(),
      fileInputRef,
      globalDropRef,
    },
    askUser: {
      ...viewAskUser(flow),
      present: false,
      toggleOption: (label) => dispatchAskUser({ type: "toggle-option", label }),
      continueStep: (freeText) =>
        dispatchAskUser({ type: "continue-step", freeText: freeText ?? "" }),
      dismissStep: () => dispatchAskUser({ type: "dismiss-step" }),
      clearSelections: () => dispatchAskUser({ type: "clear-selections" }),
      goBack: () => dispatchAskUser({ type: "step-back", currentText: controller.getText() }),
      goNext: () => dispatchAskUser({ type: "step-forward", currentText: controller.getText() }),
      optionsRef,
    },
  };

  const submit = async () => {
    if (flow.phase === "asking") {
      dispatchAskUser({ type: "continue-step", freeText: controller.getText() });
      return;
    }

    if (snapshot.isSubmitting || !isRootValid(rootRef.current)) return;

    clearAbandonedFiles();
    // Files go out only while a Composer.Attachments shows them. Ones waiting
    // for a hidden holder stay behind for its return.
    const files = holders.length ? attachmentState.items : [];

    const serialized = controller.serialize();
    const trimmedText = serialized.text.trim();
    if (!trimmedText && !files.length) return;

    // Emit the generic attachment descriptors; the consumer's onSubmit adapts
    // them to its wire format (e.g. FilePart via prepareAttachmentsForSend).
    // Text may be empty on an attachments-only submit — any placeholder copy
    // is the consumer's.

    // From the hand-off on the store no longer holds the files, so everything
    // after it runs inside the try and the finally is their only release.
    try {
      if (files.length) dispatchAttachments({ type: "hand-off" });
      controller.clear();
      await onSubmitRef.current?.({
        kind: "message",
        text: trimmedText,
        files,
      });
    } finally {
      for (const item of files) destroyItem(item);
    }
  };

  // Pristine state for reset() — slice actions and refs are reused, so action
  // identities stay stable across resets.
  const initialSnapshot = snapshot;

  // Clear `present` on any native panel slice whose `active` is now false — called by
  // the Panel once its close animation finishes, so the last content stays mounted
  // (and keeps animating) until then. Identity-guarded so it no-ops when nothing changed.
  const finalizePanelClose = () => {
    const { commands, askUser } = snapshot;
    if (commands.present === commands.active && askUser.present === askUser.active) return;
    snapshot = {
      ...snapshot,
      commands:
        commands.present === commands.active ? commands : { ...commands, present: commands.active },
      askUser:
        askUser.present === askUser.active ? askUser : { ...askUser, present: askUser.active },
    };
    notify();
  };

  // --- Lifecycle
  // Drop everything mount-scoped when the Composer unmounts (route change):
  // revoke attachment object URLs, then restore the pristine snapshot.
  const reset = () => {
    dispatchAttachments({ type: "reset" });
    waitingInput = null;
    flow = IDLE_FLOW;
    commandSelectRef.current = null;
    snapshot = initialSnapshot;
    notify();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => {
      combined ??= { ...snapshot, size };
      return combined;
    },
    getServerSnapshot: () => {
      unmeasured ??= { ...snapshot, size: null };
      return unmeasured;
    },
    getContentSnapshot: () => snapshot,
    setSize,
    setHasContent,
    setIsSubmitting,
    setCommands,
    setActiveOptionId,
    listboxId: "",
    moveHighlight,
    setHighlight,
    setQuestions,
    setDragging,
    claimAttachments,
    settleAttachments,
    handleKeyDown,
    listenForStrayKeys,
    finalizePanelClose,
    submit,
    reset,
    editorRef,
    controller,
    registerEditor,
    containerRef,
    rootRef,
    attachmentConfigRef,
    onSubmitRef,
    stopGeneratingRef,
    commandSelectRef,
  };
};

// ---------------------------------------------------------------------------
// Instance resolution — the nearest <Composer>, explicitly. No global
// fallback: outside a composer tree, state comes from an explicit
// Composer.createStore() handle via useComposerStore.
// ---------------------------------------------------------------------------

export const ComposerStoreContext = createContext<ComposerStore | null>(null);

// Internal: parts resolve the store their Composer.Root provided.
export const useComposerContextStore = (): ComposerStore => {
  const store = use(ComposerStoreContext);
  if (!store) {
    throw new Error("Composer components must be used within <Composer>");
  }
  return store;
};

// Subscribe to an explicit Composer.createStore() instance — the
// outside-the-tree twin of useComposer (toolbars, status bars, shortcut
// handlers). Wrap it once per instance to drop the store argument at call
// sites:
//   const useChatComposer = <T,>(selector: (c: ComposerState) => T) =>
//     useComposerStore(chatComposerStore, selector);
export const useComposerStore = <Selected = ComposerState>(
  store: ComposerStore,
  selector?: (composer: ComposerState) => Selected,
): Selected => {
  // Safe: without a selector, Selected defaults to ComposerState.
  const select = (state: ComposerState) => (selector ? selector(state) : (state as Selected));
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.getSnapshot()),
    () => select(store.getServerSnapshot()),
  );
};

// Internal: the snapshot without `size`, for Panel and Popover callbacks.
export const useComposerContent = () => {
  const store = useComposerContextStore();
  return useSyncExternalStore(store.subscribe, store.getContentSnapshot, store.getContentSnapshot);
};

// Subscribe to composer state from inside the tree. With a selector, the
// component re-renders only when the selected value changes identity (slices
// are identity-stable):
//   const askUser = useComposer((composer) => composer.askUser);
// Without one, it returns the full snapshot and re-renders on any change.
export const useComposer = <Selected = ComposerState>(
  selector?: (composer: ComposerState) => Selected,
): Selected => useComposerStore(useComposerContextStore(), selector);
