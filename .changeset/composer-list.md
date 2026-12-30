---
"@intentface/ui": minor
---

- [Composer] Add `Composer.List` and its parts `Label`, `Items`, `Group`, `GroupLabel`, `Item`, `ItemIndicator`, `ItemAction`, `Empty` and `Status`, for questions, menus and queues of your own.
- [Composer] Add `useComposerLists`, which declares the lists that use the composer's editor and opens them from a prefix or from `active`.
- [Composer] `Composer.Panel` and `Composer.Popover` open and close with the `Composer.List`s in them.
- [Composer] `Composer.Popover` keeps its content while it closes, exposes `data-starting-style` and `data-ending-style`, and is out of the layout while closed.
- [Composer] An in-flow `Composer.Panel` with content on the first render is hidden in the server's HTML and shows when the page hydrates.
- [Composer] Setting `Composer.Root`'s `value` no longer moves the focus to the editor.
- [Composer] [Breaking] `Composer.Root`'s `value` and `onValueChange` use `null` for an empty editor, and `onValueChange` gets `{ list }` second. Allow `null` where you store the snapshot.
