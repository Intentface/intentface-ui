"use client";

import { useEffect, useRef, useState } from "react";
import { warn } from "../internal/render/warn";
import { filterArrayItems } from "./fuzzy";
import { useAsRef, useIsomorphicLayoutEffect } from "./internals";
import { findActiveEntry, type ListEntry } from "./list-registry";
import { useComposerContextStore, useLists } from "./store";
import type { ChipData, TriggerRule } from "./types";

export type ComposerListItem = {
  value: string;
  label?: string;
  /** Extra text the filter matches. */
  keywords?: string;
};

/** An array, which typing after a prefix filters, or a function that does its own filtering. */
export type ComposerListItems<Item extends ComposerListItem = ComposerListItem> =
  | readonly Item[]
  | ((query: string, options: { signal: AbortSignal }) => Item[] | Promise<Item[]>);

type ComposerListEntryBase<Item extends ComposerListItem> = {
  items?: ComposerListItems<Item>;
  /** Keeps the list closed. */
  disabled?: boolean;
};

export type ComposerPrefixListEntry<Item extends ComposerListItem = ComposerListItem> =
  ComposerListEntryBase<Item> & {
    /** Typing it in the editor opens the list. */
    prefix: string;
    rule: TriggerRule;
    /** Completes the query with the highlighted item's label. Defaults to true. */
    suggestion?: boolean;
    /** Shown after the prefix until something is typed. Defaults to "Type to filter". */
    placeholder?: string;
    active?: undefined;
  };

export type ComposerActiveListEntry<Item extends ComposerListItem = ComposerListItem> =
  ComposerListEntryBase<Item> & {
    /** Whether the list is open. Text typed while it is answers the list. */
    active: boolean;
    prefix?: undefined;
  };

export type ComposerListEntry<Item extends ComposerListItem = ComposerListItem> =
  | ComposerPrefixListEntry<Item>
  | ComposerActiveListEntry<Item>;

export type ComposerListResult<Item extends ComposerListItem = ComposerListItem> = {
  /** Open, and not covered by an entry before it. */
  active: boolean;
  items: Item[];
  /** The text typed after the prefix. */
  query: string;
  /** Async items are on their way. `items` holds the last ones until then. */
  loading: boolean;
  /** Puts a chip in place of the prefix and query, or at the caret without them. */
  insertChip: (chip: Omit<ChipData, "prefix">) => void;
  /** Closes a prefix list and keeps the typed text. A list opened with `active` is the app's to close. */
  close: () => void;
};

type ItemOf<Entry> = Entry extends { items: infer Items }
  ? Items extends readonly (infer Item extends ComposerListItem)[]
    ? Item
    : Items extends (...args: never[]) => infer Result
      ? Awaited<Result> extends readonly (infer Item extends ComposerListItem)[]
        ? Item
        : ComposerListItem
      : ComposerListItem
  : ComposerListItem;

export type ComposerListResults<Entries extends Record<string, ComposerListEntry>> = {
  [Name in keyof Entries]: ComposerListResult<ItemOf<Entries[Name]>>;
};

/**
 * Declares the lists that use the composer's editor: they get its keys, and Enter answers them.
 * One is active at a time, the first open one. Render each in a `Composer.List` with its name.
 */
export const useComposerLists = <Entries extends Record<string, ComposerListEntry>>(
  entries: Entries,
): ComposerListResults<Entries> => {
  const { lists } = useComposerContextStore();
  const token = useLists((snapshot) => snapshot.token);

  const declared = Object.entries(entries).map(([name, entry]) => describeEntry(name, entry));
  const active = findActiveEntry(declared, token);
  const activeName = active?.name ?? null;
  const query = active?.kind === "prefix" ? token.query : "";
  const loaded = useLoadedItems(entries, activeName, query);

  const results = Object.fromEntries(
    Object.entries(entries).map(([name, entry]) => {
      const isActive = name === activeName;
      const entryQuery = isActive ? query : "";
      const result: ComposerListResult = {
        active: isActive,
        query: entryQuery,
        ...resolveItems(entry, entryQuery, { isActive, loaded: loaded[name] }),
        insertChip: (chip) => lists.insertChip(name, chip),
        close: () => lists.closePrefixList(name),
      };
      return [name, result];
    }),
  );

  const owner = useRef({}).current;
  useIsomorphicLayoutEffect(() => {
    const published = declared.map((entry): ListEntry => {
      const result = results[entry.name];
      return { ...entry, items: result?.items ?? [], isLoading: result?.loading ?? false };
    });
    lists.setEntries(owner, published);
  });
  useIsomorphicLayoutEffect(() => () => lists.releaseEntries(owner), [lists, owner]);

  useEffect(() => {
    if (process.env.NODE_ENV === "production" || activeName === null) return;
    // Portaled content mounts after this effect.
    const timer = setTimeout(() => {
      if (lists.hasList(activeName)) return;
      warn(
        `useComposerLists opened "${activeName}", but no active <Composer.List name="${activeName}"> is mounted.`,
      );
    }, 100);
    return () => clearTimeout(timer);
  }, [lists, activeName]);

  // Safe: built from `entries`, key by key.
  return results as ComposerListResults<Entries>;
};

const describeEntry = (name: string, entry: ComposerListEntry): ListEntry => {
  const base = { name, isLoading: false, items: [] };
  const isEnabled = !entry.disabled;
  if (entry.prefix === undefined) {
    return { ...base, kind: "answer", isOpen: entry.active && isEnabled };
  }
  return {
    ...base,
    kind: "prefix",
    prefix: entry.prefix,
    rule: entry.rule,
    isEnabled,
    suggestion: entry.suggestion ?? true,
    placeholder: entry.placeholder ?? "Type to filter",
  };
};

type LoadedItems = { items: ComposerListItem[]; isLoading: boolean };

const resolveItems = (
  { items = [] }: ComposerListEntry,
  query: string,
  { isActive, loaded }: { isActive: boolean; loaded: LoadedItems | undefined },
) => {
  if (typeof items !== "function") {
    return { items: filterArrayItems([...items], query), loading: false };
  }
  if (!loaded) return { items: [], loading: isActive };
  // Filtering the last items keeps typing responsive until the new ones arrive.
  const visible = loaded.isLoading ? filterArrayItems(loaded.items, query) : loaded.items;
  return { items: visible, loading: isActive && loaded.isLoading };
};

const useLoadedItems = (
  entries: Record<string, ComposerListEntry>,
  activeName: string | null,
  query: string,
) => {
  const [loaded, setLoaded] = useState<Record<string, LoadedItems>>({});
  const entriesRef = useAsRef(entries);

  // Reads the entries through a ref: an inline `items` function is new on every render, and
  // must not load again until the query changes or the list opens.
  useIsomorphicLayoutEffect(() => {
    if (activeName === null) return;
    const load = entriesRef.current[activeName]?.items;
    if (typeof load !== "function") return;

    const controller = new AbortController();
    const settle = (items?: ComposerListItem[]) => {
      if (controller.signal.aborted) return;
      setLoaded((previous) => ({
        ...previous,
        [activeName]: { items: items ?? previous[activeName]?.items ?? [], isLoading: false },
      }));
    };
    const fail = (error: unknown) => {
      if (controller.signal.aborted) return;
      console.warn(`useComposerLists: loading the items of "${activeName}" failed:`, error);
      settle();
    };

    try {
      const result = load(query, { signal: controller.signal });
      if (result instanceof Promise) {
        setLoaded((previous) => ({
          ...previous,
          [activeName]: { items: previous[activeName]?.items ?? [], isLoading: true },
        }));
        result.then(settle, fail);
      } else {
        settle(result);
      }
    } catch (error) {
      fail(error);
    }
    return () => controller.abort();
  }, [activeName, query]);

  return loaded;
};
