// Public composer types — the wire-level contracts consumers interact with:
// command configs, submit payloads, the opaque editor snapshot, and the
// imperative editor/attachments APIs.

import type { AttachmentItem } from "../attachments";
import type { ChipData, ChipIconKey } from "../chip-markdown";

// The composer's ask-user question contract — the minimal shape the flow needs
// to step through questions, toggle options, and compile answers. It carries no
// app-tool schema: richer consumer types (extra fields like a tab header)
// satisfy it structurally.
export type AskUserOption = {
  label: string;
  description?: string;
};

export type AskUserQuestion = {
  question: string;
  options: AskUserOption[];
  multiSelect?: boolean;
};

export type CommandItemKind = "insert" | "execute";

/**
 * Where a prefix is allowed to open its command list.
 *
 * - `doc-start` — only when the prefix is the very first thing in the document
 *   (the `/` slash-command convention).
 * - `word-boundary` — at the start of a line or after whitespace, so `@` opens
 *   a mention but the `@` in `user@example.com` does not.
 */
export type TriggerRule = "doc-start" | "word-boundary";

export type { ChipData };

export type ComposerEditorHandle = {
  /** Focus the editor. Takes `HTMLElement.focus()`'s options: pass `{ preventScroll: true }` to leave the page where it is. */
  focus: (options?: FocusOptions) => void;
  blur: () => void;
  clear: () => void;
  insertText: (text: string) => void;
  insertChip: (chip: ChipData) => void;
};

// The contract a mounted editor engine registers with the composer store.
// The store, internals, and the shared command list speak only this interface —
// never a concrete editor — so engines are interchangeable behind it. The
// engine owns its document model, trigger-token tracking, and DOM; the
// composer drives it through these operations.
export type RegisteredEditor = ComposerEditorHandle & {
  getText: () => string;
  setText: (text: string) => void;
  serialize: () => { text: string };
  isFocused: () => boolean;
  /** The editable root element — event scoping and badge queries anchor to it. */
  getRootElement: () => HTMLElement | null;
  getSnapshot: () => ComposerSnapshot;
  /** Replace the content; null empties it. Leaves focus where it is. */
  applySnapshot: (snapshot: ComposerSnapshot | null) => void;
  /** Run now, or once the IME composition in progress has been committed. */
  whenComposed: (run: () => void) => void;
  /** Replace the active trigger token with a chip, plus a trailing space unless one follows. */
  insertChipAtTrigger: (chip: ChipData) => void;
  /** Remove the active trigger token (execute-kind command selections). A chip inserted before the next edit still takes its place. */
  deleteTrigger: () => void;
  /** Close the command popup state after a selection committed. */
  closeCommands: () => void;
  /** Refocus the editor and close the command popup — the Escape/Dismiss path. */
  dismissCommands: () => void;
};

export type AttachmentsApi = {
  add: (files: File[] | FileList) => void;
  remove: (id: string) => void;
  openFileDialog: () => void;
};

export type PrefixOnSelectContext = {
  editor: ComposerEditorHandle;
  attachments: AttachmentsApi;
};

export type CommandItemData = {
  value: string;
  label: string;
  description?: string;
  icon?: ChipIconKey;
  keywords?: string;
  /**
   * Renders the row inert (aria-disabled / data-disabled) and removes it from
   * keyboard navigation and selection. Disabled rows still match the filter.
   */
  disabled?: boolean;
  onSelect?: (context: PrefixOnSelectContext) => void;
};

/**
 * Opaque editor content for the controlled `value` / `defaultValue` API. Treat
 * it as a token: persist and hand it back, but don't read into `__doc` — the
 * payload shape is an implementation detail (currently paragraph JSON).
 */
export type ComposerSnapshot = {
  readonly __doc: object;
  readonly __brand: "ComposerSnapshot";
};

export type ComposerMessageSubmit = {
  kind: "message";
  text: string;
  files: AttachmentItem[];
  list?: undefined;
  value?: undefined;
};

export type ComposerAnswerEntry =
  | { question: string; option: string }
  | { question: string; text: string }
  | { question: string; options: string[]; text: string }
  | { question: string };

export type ComposerAnswersSubmit = {
  kind: "answers";
  answers: ComposerAnswerEntry[];
  list?: undefined;
  value?: undefined;
};

/** A list's picks: the items' values with `multiple`, otherwise one value or null. */
export type ComposerListValue<Multiple extends boolean | undefined = boolean> =
  Multiple extends true ? string[] : string | null;

/** The answer to an open `useComposerLists` list, sent with Enter or Composer.Submit. */
export type ComposerListSubmit = {
  kind: "list";
  /** The list's name. */
  list: string;
  value: ComposerListValue;
  text: string;
  /** Always empty: the attachments stay for the next message. */
  files: AttachmentItem[];
};

export type ComposerSubmitData = ComposerMessageSubmit | ComposerAnswersSubmit | ComposerListSubmit;

export type ComposerCommandsItems =
  | CommandItemData[]
  | ((
      query: string,
      options: { signal: AbortSignal },
    ) => CommandItemData[] | Promise<CommandItemData[]>);

export type ComposerCommandsConfig = {
  kind: CommandItemKind;
  trigger: TriggerRule;
  items: ComposerCommandsItems;
  /**
   * Ghost-text completion of the highlighted item in the active token
   * (data-command-suggestion). Defaults to true; turn off per prefix when the
   * highlight is unstable (e.g. async sources re-ranking while typing).
   */
  suggestion?: boolean;
  /**
   * Per-prefix hint shown while the query is empty, rendered into the badge's
   * hint element (span[data-command-hint]). Defaults to "Type to
   * filter". Never shows alongside a suggestion — one hint slot, suggestion
   * wins — so this is the resident hint for suggestion: false prefixes and
   * the fallback when nothing can complete.
   */
  placeholder?: string;
};

export type ComposerCommandsMap = Record<string, ComposerCommandsConfig>;
