# @intentface/ui

## 0.11.0

### Minor Changes

- [Composer] Fix an Escape the composer uses also closing a popup or dialog around it from another library, such as a Base UI `Popover` or `Dialog`.
- [Composer] Fix Escape with the command list open also stopping generation.
- [Composer] Fix an Escape that cancels an IME conversion also stopping generation or dismissing an open question's step.
- [Tabs] Fix an Escape that cancels an IME conversion also closing the popup.
- [Composer] Fix Escape, Enter or `AskUser.Continue` after the last question step sending the answers again. `askUser.active` now turns false once the last step is answered or skipped, while `questions` stays set. Pass a new array to ask again.
- [Composer] Fix an Escape typed into another field inside `Composer.Root` dismissing the open question's step or stopping generation.
- [Composer] Fix Space and the arrow keys typed into the editor selecting an option or changing the step while an option was highlighted.
- [Composer] Fix Enter or Space on a button inside the composer selecting the highlighted option instead of pressing the button.
- [Composer] Fix keys on other elements of the page driving the composer's open question. Keys still reach it when focus fell onto the page itself, or onto a popup or other container around the composer.
- [Composer] An empty `questions` array now asks nothing.
- [Composer] `preventPrimitiveHandler()` in `Composer.Root`'s `onKeyDown` now also skips the question's keys, which `Composer.Root` now handles.
- [Composer] [Breaking] Remove `interpretEditorKey`, `interpretAskUserKey`, `EditorKeyAction` and `EditorKeyContext` from `@intentface/ui/composer`; they were the composer's internal key tables, so handle keys in `Composer.Textarea`'s or `Composer.Root`'s `onKeyDown` instead.

### Patch Changes

- [Composer] Fix new questions taking focus from a field outside the composer.
- [Composer] Fix replaced questions focusing an option carried over from the last question instead of the first, and arrow keys following the old option order.
- [Shell] Fix `Shell.Sidebar` reporting a stale width after only its padding or border changed.
- [Nav] Fix `Nav.List` keeping a stale `--nav-list-height` and `--nav-list-width` during a transition after only a row's padding or border changed.
- [Composer] Fix a `value` or `defaultValue` snapshot on `Composer.Root` with an `onValueChange` that sets it back updating until React's update-depth limit.
- [Thread] Fix a `Thread.Content` mounted after `Thread.Root`, as in an empty state, never landing, following or tracking the edges.

## 0.10.0

### Minor Changes

- [Breaking] Remove the `@intentface/ui/message-utils` entry point. Copy the helpers you use from [its 0.8.0 source](https://github.com/Intentface/intentface-ui/blob/b0e1802e397d7bfa5b82f0c472ef27e87b175a9f/packages/ui/src/message-utils.ts) into your app, where they import only `@intentface/ui/types`.

### Patch Changes

- [Nav] Fix `Nav.Item`, `Nav.Trigger` and `Nav.Action` rendered as links announcing as buttons. They now set `role="button"` only on their own `div`.
- [Steps] Fix a settled `Steps.Panel` inside an opening or closing panel taking that panel's `--panel-height`.
- [Reasoning] Fix a settled `Reasoning.Content` inside an opening or closing panel taking that panel's `--panel-height`.

## 0.9.0

### Minor Changes

- [Thread] Add `--thread-scroll` (with `-duration` / `-easing` longhands) to time every smooth scroll from CSS; any easing works, `linear()` included.
- [Thread] Add `--thread-scroll-speed` to pace smooth scrolls by distance, capped by the duration.
- [Thread] Pin the follow while a timing is set; `autoScroll` decides which scrolls happen and the timing shapes the ones that animate.
- [Thread] Add `data-scrolling` on `Thread.Root` while a timed scroll runs, naming its kind.
- [Thread] Fix `scrollToMessage` scrolling the page around an embedded thread.
- [Thread] Fix `isAtBottom` staying true after `scrollToTop` or `scrollToMessage` leaves the bottom.
- [Thread] Fix scrolls animating under `prefers-reduced-motion` when the scroller sets `scroll-behavior: smooth`.

### Patch Changes

- [Composer] Fix arrowing through the command list scrolling the page in Safari and Firefox.
- [AskUser] Fix options scrolled into view ignoring their `scroll-margin` and the list's `scroll-padding`.

## 0.8.0

### Minor Changes

- [Chip] Fix `parseChipSegments` dropping chips whose label has brackets, and keeping the backslashes `encodeChipMarkdown` adds before brackets, parentheses and backslashes.
- [Chip] [Breaking] Remove `CHIP_REF_PATTERN`. Read chip tokens with `parseChipSegments`.
- [Chip] [Breaking] Remove `variant` and `ChipState` from `Chip.Root`. Style a chip with a class or your own `data-variant`, and use that value directly where a `className`, `style` or `render` callback read `state.variant`.
- [Composer] [Breaking] `Composer.Root` renders a `<div>` instead of a `<form>`. Target `[data-composer-root]` instead of `form`, and pass `render={<form />}` to keep a form.
- [Composer] [Breaking] `Composer.Submit` and `AskUser.Continue` are `type="button"` and send through the store. Don't rely on them submitting an enclosing form.
- [Composer] [Breaking] `useComposerSubmit` returns `onClick` in place of `type`. Spread `onClick` onto your button and set `type="button"`.
- [Composer] New `submit()` on the composer store.
- [Composer] Fix `Composer.Textarea`'s `required` never blocking the submit of a form it sits in.
- [Composer] New `--composer-height`, `--composer-width`, `--composer-container-height` and `--composer-container-width` on `Composer.Root`, and the same numbers as `size` on the composer store.
- [Composer] New `getServerSnapshot()` on the composer store, with `size` null as the server rendered it. `useComposer` and `useComposerStore` hydrate against it.
- [Composer] [Breaking] `Composer.Panel` and `Composer.Popover` render callbacks receive `Omit<ComposerState, "size">`. Let a separately declared callback infer its argument, or type it with that.
- [Thread] [Breaking] Remove `Thread.Overlay`, its `ThreadOverlayProps` and `ThreadOverlayState` types, the `data-thread-overlay` attribute and `--thread-overlay-top-height`. Render your own `aria-hidden`, `pointer-events-none` `div` for a fade, and set the space above a landed turn with `--thread-inset-top`.
- [Thread] [Breaking] Rename `--thread-overlay-bottom-height` to `--thread-inset-bottom`, which now includes `--thread-composer-gap`. Pad `Thread.Content` with `pb-(--thread-inset-bottom)` and set `--thread-composer-gap` on `Thread.Root` for the room above the composer.
- [Thread] [Breaking] Remove `--thread-turn-area`. Read `--thread-turn-min-height` instead.
- [Thread] [Breaking] `Thread.Viewport` is a size container, so it needs a definite height. Give it `h-full` inside a sized `Thread.Root` rather than only a `max-height`.
- [Thread] [Breaking] `--thread-inset-bottom` and `--thread-turn-min-height` assume the composer overlays the viewport. If your composer sat in flow below a `flex-1` viewport, give `Thread.Composer` `absolute inset-x-0 bottom-0`, pad `Thread.Content` with `pb-(--thread-inset-bottom)`, and render `Message.Turn`s or pass `autoScroll="bottom"`.
- [Thread] Move `--thread-turn-min-height` from `Thread.Content` to `Thread.Root`. It is the viewport's height (`100cqh`) minus the top inset and the bottom inset in `follow` and `jump`, and `0px` in `bottom` and `off`, so `[&>*:last-child]:min-h-(--thread-turn-min-height)` can stay on `Thread.Content` in every mode.
- [Thread] New `--thread-inset-top` for the space above a landed turn and `--thread-composer-gap` for the room between the last line and the composer. Set both on `Thread.Root`.
- [Thread] New `--thread-composer-height` and `--thread-composer-width`, the `Thread.Composer` slot's size.
- [Thread] Fix a `Thread.Composer` that mounts late or remounts going unmeasured. Its variables are removed when it unmounts.
- [Message] `groupTurns` accepts any records with an `id` and a `role`.

### Patch Changes

- [Composer] Fix sent attachments being released before `onSubmit` could read them, which left their `blob:` URLs dead. They are now released once `onSubmit` settles.

## 0.7.0

### Minor Changes

- [Breaking] Renamed from `@intentface/chat`. Swap the dependency for `@intentface/ui` and replace `@intentface/chat/` with `@intentface/ui/` in imports; the rename changes nothing else.

## 0.6.0

### Minor Changes

- New `@intentface/chat/generative` entry, experimental: typed helpers that check a model's UI tool call against a catalog (`defineCatalog`, `tree.schema`, `tree.validate`), read it while it streams (`useTree`, `tree.read`), resolve its data bindings (`bindings.resolve`) and write it as Markdown (`markdown.tree`).

## 0.5.3

### Patch Changes

- [Composer] Fix `Composer.Root` losing its state under StrictMode or a hidden `<Activity>`, which drew the placeholder over a controlled `value`.
- [Composer] Fix an embedded composer scrolling the page around it on `clear()`, `setText()` and ask-user step changes.
- [Composer] Fix a trailing empty line in an overflowing composer not scrolling into view.
- [AskUser] Fix moving focus between options scrolling the page around an embedded question.
- [Composer] Add focus options to the controller's `focus()`, such as `{ preventScroll: true }`.
- Remove the `nanoid` dependency.
- [Attachments] Use the file's blob URL as the attachment id.
- [Composer] Fix a hydration mismatch when `Composer.Popover` or an overlay `Composer.Panel` is server-rendered.
- [AskUser] Fix `AskUser.Options` and `AskUser.Option` writing to refs during render.
- [Composer] Fix `Composer.Command` writing to a ref during render.
- [AskUser] Improve re-renders: `AskUser.Root`, `AskUser.Options` and `AskUser.Option` memoize their context values.
- [Reasoning] [Steps] Improve re-renders: their collapsible context is memoized.
- [Tabs] Improve re-renders: the anchored surface memoizes its context value.

## 0.5.2

### Patch Changes

- Add JSDoc to every part of `Attachments`, `Chip`, `Message`, `Reasoning` and `Steps`, so editors show the same reference as the docs.
- Refresh the README to match the rewritten docs.

## 0.5.1

### Patch Changes

- [Thread] Fix losing the bottom while the container is resized.

## 0.5.0

### Minor Changes

- [Tabs] Fix `dismissOnEscape` closing the panel on an Escape another handler already prevented.
- [Composer] Fix an Escape in one composer stopping generation in another.
- [Composer] [Breaking] Escape stops generation only from inside `Composer.Root`. To stop on any Escape, handle it on your chat container, such as `Thread.Root`.

## 0.4.0

### Minor Changes

- [Nav] New `Nav.Toggle`: a caret inside `Nav.Trigger`, so a branch row can also be a page.
- [Nav] Add `aria-current="page"` to active `Nav.Item` and `Nav.Trigger` rows.
- [Nav] Fix a disabled `Nav.Trigger` rendered as a link still navigating.
- [Nav] Fix Space not following a link row.
- [Tabs] New `openOnHover`, `openDelay` and `closeDelay` on `Tabs.Trigger`.
- [Tabs] Add `eventDetails` to `onValueChange` and `onItemsChange`, with `reason` and `cancel()`, so a close can be cancelled.
- [Tabs] Fix Escape from a floating `Tabs.Popup` dropping focus instead of returning it to its tab.
- [Breaking] `event.preventBaseUIHandler()` is now `event.preventPrimitiveHandler()`, and `event.baseUIHandlerPrevented` is now `event.primitiveHandlerPrevented`.

## 0.3.0

### Minor Changes

- [Shell] New primitive: a collapsible, resizable sidebar with hover-peek.
- [Nav] New primitive: a nav tree with roving focus, typeahead and a guide ladder.
- [Tabs] New primitive: closable tabs whose panel renders in the layout or anchored to its tab.
- [Composer] Fix a closing `Composer.Panel` staying mounted when there was nothing to animate.
- Fix anchored surfaces animating in from before they were placed, and add `--anchor-available-width`.

## 0.2.1

### Patch Changes

- [Thread] Fix visibly scrolling to the bottom while the container animates open.
- [Thread] Fix losing a few pixels of scroll position when the composer changes height.

## 0.2.0

### Minor Changes

- [Steps] [Reasoning] Fix the panel clipping content that grows after it opens.
- [Steps] [Reasoning] [Breaking] The panel height variable `--collapsible-panel-height` is now `--panel-height`.
- [Thread] [Breaking] `Thread.Root` no longer takes `dockSelector`. Put the composer in `Thread.Composer` and it is measured automatically.

### Patch Changes

- [Composer] Fix `Composer.Textarea` gaining phantom newlines during rapid editing.
- Fix the npm registry listing `exports` paths the package doesn't ship. Installs were unaffected.
- Point `homepage` and the README links at https://ui.intentface.com.

## 0.1.2

### Patch Changes

- Fix the package failing to load during server-side rendering.

## 0.1.1

### Patch Changes

- Fix a regex in `parseChipSegments` that could hang the browser on long messages.
- [Composer] Fix a regex that could freeze the editor on large pasted text.

## 0.1.0

### Minor Changes

- Initial release: headless chat primitives for React. `Composer`, `Thread`, `Message`, `Steps`, `Reasoning`, `Chip`, `Attachments` and `AskUser`, plus the message types and utilities.
