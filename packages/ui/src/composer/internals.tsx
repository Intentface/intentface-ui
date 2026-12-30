"use client";

// Component-wiring shared by the composer parts: the internals context
// (command registry, editor-update reporting, container measuring) and the
// small hooks the parts build on. Not consumer API.

import {
  createContext,
  type RefObject,
  use,
  useCallback,
  useEffect,
  useInsertionEffect,
  useRef,
} from "react";
import { useIsomorphicLayoutEffect } from "../internal/iso-layout-effect";
import { createDragHandlers } from "./attachments-machine";
import { type ListRegistry, readSnapshot } from "./list-registry";
import type { RegisteredPrefix } from "./prefix-detection";
import type { ComposerCommandsMap, ComposerSnapshot, RegisteredEditor } from "./types";

// ---------------------------------------------------------------------------
// Generic hooks — small, composer-agnostic utilities the parts build on.
// ---------------------------------------------------------------------------

// Re-exported so the composer parts keep importing it from one place.
export { useIsomorphicLayoutEffect };

// Mirror a prop into a ref so closures always see the latest value without
// having to add the prop to dep arrays. Layout effect ensures `.current` is
// updated before any sibling layout effect or sync user event observes it.
export const useAsRef = <T,>(value: T) => {
  const ref = useRef(value);
  useIsomorphicLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
};

// ---------------------------------------------------------------------------
// Internals context — command registry + editor-update reporting shared down
// the tree. Not consumer API.
// ---------------------------------------------------------------------------

export type ComposerInternalsValue = {
  commands: ComposerCommandsMap;
  getRegisteredPrefixes: () => RegisteredPrefix[];
  reportEditorUpdate: () => void;
  attachContainer: (element: HTMLElement) => () => void;
};

export const ComposerInternalsContext = createContext<ComposerInternalsValue | null>(null);

export const useComposerInternals = (): ComposerInternalsValue => {
  const context = use(ComposerInternalsContext);
  if (!context) {
    throw new Error("useComposerInternals must be called inside a <Composer> subtree.");
  }
  return context;
};

// ---------------------------------------------------------------------------
// Feature hooks — the composer-specific wiring: command registry, drag-and-drop
// file intake, and the controlled/uncontrolled snapshot bridge.
// ---------------------------------------------------------------------------

export const useCommandRegistry = (commands: ComposerCommandsMap, lists: ListRegistry) => {
  const registryRef = useAsRef(commands);

  const getRegisteredPrefixes = useCallback((): RegisteredPrefix[] => {
    const result: RegisteredPrefix[] = lists.getPrefixes();
    for (const [prefix, entry] of Object.entries(registryRef.current)) {
      result.push({ prefix, triggerRule: entry.trigger });
    }
    return result;
  }, [lists]);

  return { getRegisteredPrefixes };
};

export const useDragDropFiles = ({
  rootRef,
  globalDropRef,
  onFiles,
  setDragging,
}: {
  rootRef: RefObject<HTMLElement | null>;
  globalDropRef: RefObject<boolean>;
  onFiles: (files: FileList) => void;
  setDragging: (active: boolean) => void;
}) => {
  const onFilesRef = useAsRef(onFiles);

  useEffect(() => {
    const isInScope = (event: DragEvent) =>
      globalDropRef.current || (rootRef.current?.contains(event.target as Node) ?? false);

    const handlers = createDragHandlers({
      isInScope,
      onFiles: (files) => onFilesRef.current(files),
      setDragging,
    });

    document.addEventListener("dragover", handlers.onDragOver);
    document.addEventListener("dragenter", handlers.onDragEnter);
    document.addEventListener("dragleave", handlers.onDragLeave);
    document.addEventListener("drop", handlers.onDrop);
    return () => {
      document.removeEventListener("dragover", handlers.onDragOver);
      document.removeEventListener("dragenter", handlers.onDragEnter);
      document.removeEventListener("dragleave", handlers.onDragLeave);
      document.removeEventListener("drop", handlers.onDrop);
    };
  }, [rootRef, globalDropRef, setDragging]);
};

export const useComposerSnapshot = ({
  editorRef,
  lists,
  defaultValue,
  value,
  onValueChange,
}: {
  editorRef: RefObject<RegisteredEditor | null>;
  lists: ListRegistry;
  defaultValue?: ComposerSnapshot | null;
  value?: ComposerSnapshot | null;
  onValueChange?: (snapshot: ComposerSnapshot | null, details: { list: string | null }) => void;
}): { reportEditorUpdate: () => void } => {
  const isControlled = value !== undefined;
  const lastAppliedRef = useRef<ComposerSnapshot | null>(null);
  const valueRef = useAsRef(value);
  const initializedRef = useRef(false);

  const onValueChangeRef = useAsRef(onValueChange);

  // Before every layout effect: a list opening in this commit reads it in its own.
  useInsertionEffect(() => lists.setTextControlled(isControlled), [lists, isControlled]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || initializedRef.current) return;
    if (defaultValue) {
      // Before applying: the apply reports, and the report records the snapshot the host echoes.
      lastAppliedRef.current = defaultValue;
      lists.applyDefaultValue(defaultValue);
    }
    initializedRef.current = true;
  }, [editorRef, lists, defaultValue]);

  useIsomorphicLayoutEffect(() => {
    const editor = editorRef.current;
    if (!isControlled || !editor) return;
    editor.whenComposed(() => {
      const next = valueRef.current;
      if (next === undefined || lastAppliedRef.current === next) return;
      lastAppliedRef.current = next;
      editor.applySnapshot(next);
    });
  }, [editorRef, isControlled, value]);

  const reportEditorUpdate = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || !onValueChangeRef.current) return;
    const snapshot = readSnapshot(editor);
    lastAppliedRef.current = snapshot;
    onValueChangeRef.current(snapshot, { list: lists.getTextOwner() });
  }, [editorRef, lists]);

  return { reportEditorUpdate };
};
