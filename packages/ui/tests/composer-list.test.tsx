import { describe, expect, spyOn, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, type ReactNode, StrictMode, useState } from "react";
import {
  Composer,
  type ComposerListKeyDownDetails,
  useComposerController,
  useComposerLists,
} from "../src/composer";
import { expectNoAxeViolations } from "./a11y/axe";

const COMMANDS = [
  { value: "clear", label: "Clear", keywords: "reset" },
  { value: "close", label: "Close" },
  { value: "summarize", label: "Summarize" },
];
const PEOPLE = [
  { value: "ada", label: "Ada" },
  { value: "alan", label: "Alan" },
];

const editor = () => screen.getByRole("textbox", { name: "Message" });
// Invisible ones count, since a positioned surface shows once its first placement lands. Those
// of a closing list don't.
const options = () =>
  screen.queryAllByRole("option", { hidden: true }).filter((option) => !option.closest("[inert]"));
const optionNames = () => options().map((option) => option.textContent);
const getOption = (name: string) => {
  const option = options().find(({ textContent }) => textContent === name);
  if (!option) throw new Error(`no option ${name}`);
  return option;
};
const highlighted = () => document.querySelector("[data-highlighted]")?.textContent ?? null;
const press = (key: string, element: Element = editor()) => {
  let prevented = false;
  act(() => {
    prevented = !fireEvent.keyDown(element, { key });
  });
  return prevented;
};

const type = (text: string) => {
  act(() => editor().focus());
  act(() => {
    const element = editor();
    element.textContent = text;
    document.getSelection()?.setBaseAndExtent(element, 1, element, 1);
    fireEvent.input(element, { inputType: "insertText" });
  });
};

const settle = (ms = 0) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

type CommandsProps = {
  onChoose?: (value: string, reason: string, text: string) => void;
  onActiveChange?: ComponentProps<typeof Composer.List>["onActiveChange"];
  disabledValue?: string;
};

const CommandLists = ({ onChoose, onActiveChange, disabledValue }: CommandsProps) => {
  const controller = useComposerController();
  const lists = useComposerLists({
    commands: { prefix: "/", rule: "doc-start", items: COMMANDS },
    mentions: { prefix: "@", rule: "word-boundary", items: PEOPLE, suggestion: false },
  });
  return (
    <Composer.Popover>
      <Composer.List name="commands" active={lists.commands.active} onActiveChange={onActiveChange}>
        <Composer.Items>
          {lists.commands.items.map((item) => (
            <Composer.Item
              key={item.value}
              value={item.value}
              disabled={item.value === disabledValue}
              onClick={(_event, { reason }) => onChoose?.(item.value, reason, controller.getText())}
            >
              {item.label}
            </Composer.Item>
          ))}
        </Composer.Items>
        <Composer.Empty>No results</Composer.Empty>
      </Composer.List>
      <Composer.List name="mentions" active={lists.mentions.active}>
        <Composer.Items>
          {lists.mentions.items.map((person) => (
            <Composer.Item
              key={person.value}
              value={person.value}
              onClick={() => lists.mentions.insertChip(person)}
            >
              {person.label}
            </Composer.Item>
          ))}
        </Composer.Items>
      </Composer.List>
    </Composer.Popover>
  );
};

const Chat = ({
  children,
  textarea,
  ...props
}: Partial<ComponentProps<typeof Composer.Root>> & {
  textarea?: ComponentProps<typeof Composer.Textarea>;
}) => (
  <Composer.Root onSubmit={() => {}} {...props}>
    {children}
    <Composer.Textarea aria-label="Message" {...textarea} />
  </Composer.Root>
);

describe("a list opened by a prefix", () => {
  test("filters while typing, and highlights the first match", () => {
    render(<Chat>{<CommandLists />}</Chat>);
    expect(optionNames()).toEqual([]);
    type("/");
    expect(optionNames()).toEqual(["Clear", "Close", "Summarize"]);
    expect(highlighted()).toBe("Clear");
    press("ArrowDown");
    expect(highlighted()).toBe("Close");
    type("/su");
    expect(optionNames()).toEqual(["Summarize"]);
    expect(highlighted()).toBe("Summarize");
    expect(document.activeElement).toBe(editor());
  });

  test("the highlight wraps and skips disabled items", () => {
    render(<Chat>{<CommandLists disabledValue="close" />}</Chat>);
    type("/");
    press("ArrowDown");
    expect(highlighted()).toBe("Summarize");
    press("ArrowDown");
    expect(highlighted()).toBe("Clear");
    press("ArrowUp");
    expect(highlighted()).toBe("Summarize");
  });

  test.each(["Enter", "Tab"])("%s chooses, with the prefix already removed", (key) => {
    const chosen: string[][] = [];
    const submits: unknown[] = [];
    render(
      <Chat onSubmit={(data) => void submits.push(data)}>
        <CommandLists onChoose={(...args) => chosen.push(args)} />
      </Chat>,
    );
    type("/cl");
    press("ArrowDown");
    expect(press(key)).toBe(true);
    expect(chosen).toEqual([["close", "keyboard", ""]]);
    expect(optionNames()).toEqual([]);
    expect(submits).toEqual([]);
  });

  test("a click chooses and leaves the focus in the editor", () => {
    const chosen: string[][] = [];
    render(<Chat>{<CommandLists onChoose={(...args) => chosen.push(args)} />}</Chat>);
    type("/");
    const option = getOption("Close");
    expect(fireEvent.mouseDown(option)).toBe(false);
    fireEvent.click(option);
    expect(chosen).toEqual([["close", "item-press", ""]]);
    type("/");
    expect(document.querySelector("[data-selected]")).toBeNull();
  });

  test("a disabled item ignores clicks", () => {
    const chosen: string[][] = [];
    render(
      <Chat>
        <CommandLists disabledValue="close" onChoose={(...args) => chosen.push(args)} />
      </Chat>,
    );
    type("/");
    fireEvent.click(getOption("Close"));
    expect(chosen).toEqual([]);
  });

  test("Escape closes it and keeps the text, unless the app cancels", () => {
    const reasons: string[] = [];
    let isCancelling = true;
    render(
      <Chat>
        <CommandLists
          onActiveChange={(_active, details) => {
            reasons.push(details.reason);
            if (isCancelling) details.cancel();
          }}
        />
      </Chat>,
    );
    type("/c");
    press("Escape");
    expect(optionNames()).not.toEqual([]);
    isCancelling = false;
    press("Escape");
    expect(reasons).toEqual(["escape-key", "escape-key"]);
    expect(optionNames()).toEqual([]);
    expect(editor().textContent).toBe("/c");
  });

  test("Enter on an empty list closes it", () => {
    render(<Chat>{<CommandLists />}</Chat>);
    type("/zzz");
    expect(screen.getByText("No results")).toBeTruthy();
    press("Enter");
    expect(document.querySelector("[data-composer-popover]")?.hasAttribute("data-closed")).toBe(
      true,
    );
    expect(editor().textContent).toBe("/zzz");
  });

  test("completes the query in the badge, or shows the placeholder", () => {
    const hint = () => document.querySelector("[data-command-hint]")?.textContent ?? null;
    render(<Chat>{<CommandLists />}</Chat>);
    type("/");
    expect(hint()).toBe("Clear");
    press("ArrowDown");
    expect(hint()).toBe("Close");
    type("/su");
    expect(hint()).toBe("mmarize");
    type("@");
    expect(hint()).toBe("Type to filter");
    type("@a");
    expect(hint()).toBeNull();
  });

  test("announces the highlighted item through the editor", () => {
    render(<Chat>{<CommandLists />}</Chat>);
    expect(editor().hasAttribute("aria-controls")).toBe(false);
    type("/");
    press("ArrowDown");
    const option = getOption("Close");
    expect(editor().getAttribute("aria-activedescendant")).toBe(option.id);
    expect(editor().getAttribute("aria-controls")).toBe(
      screen.getByRole("listbox", { hidden: true }).id,
    );
    expect(option.getAttribute("aria-selected")).toBe("true");
    press("Escape");
    expect(editor().hasAttribute("aria-activedescendant")).toBe(false);
  });

  test("works next to the built-in commands", async () => {
    render(
      <Chat commands={{ "#": { kind: "insert", trigger: "word-boundary", items: PEOPLE } }}>
        <CommandLists />
        <Composer.Panel>
          {({ commands }) =>
            commands.active && <Composer.Command prefix="#">built-in</Composer.Command>
          }
        </Composer.Panel>
      </Chat>,
    );
    type("#");
    expect(screen.getByText("built-in")).toBeTruthy();
    expect(optionNames()).toEqual([]);
    type("@");
    await settle(100);
    expect(screen.queryByText("built-in")).toBeNull();
    expect(optionNames()).toEqual(["Ada", "Alan"]);
  });

  test("moving the highlight does not render the component that declares the lists", () => {
    let renders = 0;
    const Declaring = () => {
      const lists = useComposerLists({
        commands: { prefix: "/", rule: "doc-start", items: COMMANDS },
      });
      renders++;
      return (
        <Composer.List name="commands" active={lists.commands.active}>
          <Composer.Items>
            {lists.commands.items.map(({ value, label }) => (
              <Composer.Item key={value} value={value}>
                {label}
              </Composer.Item>
            ))}
          </Composer.Items>
        </Composer.List>
      );
    };
    render(<Chat>{<Declaring />}</Chat>);
    type("/");
    const before = renders;
    press("ArrowDown");
    expect(highlighted()).toBe("Close");
    expect(renders).toBe(before);
  });

  test("works in StrictMode", () => {
    render(
      <StrictMode>
        <Chat>
          <CommandLists />
        </Chat>
      </StrictMode>,
    );
    type("/");
    press("ArrowDown");
    expect(highlighted()).toBe("Close");
  });
});

describe("insertChip", () => {
  test("puts the chip in place of the prefix", () => {
    const store = Composer.createStore();
    render(<Chat store={store}>{<CommandLists />}</Chat>);
    type("Hi @al");
    press("Enter");
    expect(store.controller.serialize().text).toBe("Hi [Alan](chip:@:alan) ");
    expect(optionNames()).toEqual([]);
  });

  test("leaves the typed text when the chip does not fit", () => {
    const store = Composer.createStore();
    render(
      <Chat store={store} textarea={{ maxLength: 4 }}>
        <CommandLists />
      </Chat>,
    );
    type("abc @al");
    press("Enter");
    expect(store.controller.serialize().text).toBe("abc @al");
    expect(optionNames()).toEqual([]);
  });
});

describe("async items", () => {
  test("load when the list opens and when the query changes, and only the last ones count", async () => {
    const requests: { query: string; signal: AbortSignal; resolve: (items: string[]) => void }[] =
      [];
    const states: { loading: boolean; items: string[] }[] = [];
    const Files = () => {
      const [, rerender] = useState(0);
      const { files } = useComposerLists({
        files: {
          prefix: "@",
          rule: "word-boundary",
          items: (query: string, { signal }: { signal: AbortSignal }) =>
            new Promise<{ value: string; label: string }[]>((resolve) => {
              requests.push({
                query,
                signal,
                resolve: (items) => resolve(items.map((value) => ({ value, label: value }))),
              });
            }),
        },
      });
      states.push({ loading: files.loading, items: files.items.map(({ value }) => value) });
      return (
        <>
          <button type="button" onClick={() => rerender((count) => count + 1)}>
            Rerender
          </button>
          <Composer.List name="files" active={files.active}>
            <Composer.Items>
              {files.items.map((file) => (
                <Composer.Item key={file.value} value={file.value}>
                  {file.value}
                </Composer.Item>
              ))}
            </Composer.Items>
            <Composer.Status>{files.loading ? "Loading" : null}</Composer.Status>
            <Composer.Empty>No files</Composer.Empty>
          </Composer.List>
        </>
      );
    };
    render(<Chat>{<Files />}</Chat>);
    expect(requests).toHaveLength(0);

    type("@");
    expect(screen.getByText("Loading")).toBeTruthy();
    expect(screen.queryByText("No files")).toBeNull();
    expect(document.querySelector("[data-composer-list]")?.hasAttribute("data-loading")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Rerender" }));
    expect(requests).toHaveLength(1);

    type("@a");
    expect(requests.map(({ query }) => query)).toEqual(["", "a"]);
    expect(requests[0]?.signal.aborted).toBe(true);
    requests[1]?.resolve(["app.ts", "api.ts"]);
    requests[0]?.resolve(["stale.ts"]);
    await settle();
    expect(optionNames()).toEqual(["app.ts", "api.ts"]);
    expect(highlighted()).toBe("app.ts");

    type("@ap");
    expect(states.at(-1)).toEqual({ loading: true, items: ["app.ts", "api.ts"] });
    requests[2]?.resolve([]);
    await settle();
    expect(screen.getByText("No files")).toBeTruthy();
  });
});

describe("useComposerLists", () => {
  test("warns when an active list is not mounted", async () => {
    const warnings = spyOn(console, "warn").mockImplementation(() => {});
    const Missing = () => {
      useComposerLists({ approval: { active: true } });
      return null;
    };
    render(<Chat>{<Missing />}</Chat>);
    await settle(120);
    expect(warnings.mock.calls.flat().join()).toContain('<Composer.List name="approval">');
    warnings.mockRestore();
  });

  test("does not warn for a list in a portaled Panel", async () => {
    const warnings = spyOn(console, "warn").mockImplementation(() => {});
    const Portaled = () => {
      const lists = useComposerLists({ portaled: { active: true } });
      return (
        <Composer.Panel>
          <Composer.List name="portaled" active={lists.portaled.active}>
            Approve?
          </Composer.List>
        </Composer.Panel>
      );
    };
    render(<Chat>{<Portaled />}</Chat>);
    await settle(120);
    expect(warnings).not.toHaveBeenCalled();
    warnings.mockRestore();
  });

  test("activates the first open entry, and ignores disabled ones", () => {
    let active: string[] = [];
    const Entries = ({ disabled }: { disabled: boolean }) => {
      const lists = useComposerLists({
        approval: { active: true, disabled },
        question: { active: true },
        commands: { prefix: "/", rule: "doc-start", items: COMMANDS },
      });
      active = Object.entries(lists).flatMap(([name, list]) => (list.active ? [name] : []));
      return null;
    };
    const { rerender } = render(<Chat>{<Entries disabled={false} />}</Chat>);
    expect(active).toEqual(["approval"]);
    rerender(<Chat>{<Entries disabled />}</Chat>);
    expect(active).toEqual(["question"]);
    type("/");
    expect(active).toEqual(["question"]);
    expect(document.querySelector("[data-command-badge]")).toBeNull();
  });

  test("closes its lists when the component using it goes away", async () => {
    const submits: { kind: string }[] = [];
    const Question = () => {
      useComposerLists({ question: { active: true } });
      return null;
    };
    const page = (shown: boolean) => (
      <Chat onSubmit={(data) => void submits.push(data)}>
        {shown && <Question />}
        <Composer.ContextWindow>Context</Composer.ContextWindow>
      </Chat>
    );
    const { rerender } = render(page(true));
    expect(screen.getByText("Context").hasAttribute("data-closed")).toBe(true);
    rerender(page(false));
    await settle();
    expect(screen.getByText("Context").hasAttribute("data-open")).toBe(true);
    type("hello");
    press("Enter");
    expect(submits.map(({ kind }) => kind)).toEqual(["message"]);
  });
});

const QUEUE = ["First", "Second", "Third"];

const Queue = ({
  items = QUEUE,
  grid,
  onKeys,
  children,
  ...props
}: ComponentProps<typeof Composer.List> & {
  items?: string[];
  onKeys?: (details: ComposerListKeyDownDetails) => void;
  children?: ReactNode;
}) => (
  <Composer.List grid={grid} onKeyDown={(_event, details) => onKeys?.(details)} {...props}>
    <Composer.Label>Queue</Composer.Label>
    <Composer.Items>
      {items.map((item) => (
        <Composer.Item key={item} value={item}>
          {item}
          <Composer.ItemAction aria-label={`Edit ${item}`} />
          <Composer.ItemAction aria-label={`Remove ${item}`} />
        </Composer.Item>
      ))}
    </Composer.Items>
    {children}
  </Composer.List>
);

const focusName = () =>
  document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

describe("a list outside useComposerLists", () => {
  test("takes no focus, no keys from elsewhere, and no submit", () => {
    const keys: string[] = [];
    const submits: { kind: string }[] = [];
    render(
      <Chat onSubmit={(data) => void submits.push(data)}>
        <Queue onKeys={({ origin }) => keys.push(origin)} />
        <Composer.ContextWindow>Context</Composer.ContextWindow>
      </Chat>,
    );
    expect(document.activeElement).toBe(document.body);
    press("ArrowDown", document.body);
    type("hello");
    press("ArrowDown");
    press("Enter");
    expect(keys).toEqual([]);
    expect(submits.map(({ kind }) => kind)).toEqual(["message"]);
    expect(screen.getByText("Context").hasAttribute("data-open")).toBe(true);
  });

  test("arrows move the focus while it is inside, and stop at the ends", () => {
    render(
      <Chat>
        <Queue />
      </Chat>,
    );
    const [first, , last] = screen.getAllByRole("option");
    expect(first?.tabIndex).toBe(0);
    expect(last?.tabIndex).toBe(-1);
    act(() => first?.focus());
    press("ArrowDown", document.activeElement as Element);
    press("ArrowDown", document.activeElement as Element);
    press("ArrowDown", document.activeElement as Element);
    expect(document.activeElement).toBe(last as HTMLElement);
    expect(press("a", last)).toBe(false);
    act(() => last?.blur());
    expect(document.querySelector("[data-highlighted]")).toBeNull();
    expect(last?.tabIndex).toBe(0);
  });

  test("Escape passes on without an onActiveChange", () => {
    let stops = 0;
    const page = (props: ComponentProps<typeof Queue>) => (
      <Chat>
        <Queue {...props} />
        <Composer.Submit isGenerating onStop={() => stops++} />
      </Chat>
    );
    const { rerender } = render(page({}));
    press("Escape", screen.getAllByRole("option")[0]);
    expect(stops).toBe(1);
    let closes = 0;
    rerender(page({ onActiveChange: () => closes++ }));
    press("Escape", screen.getAllByRole("option")[0]);
    expect([stops, closes]).toEqual([1, 1]);
  });

  test("a removed item hands its focus and highlight to its neighbor", () => {
    const page = (items: string[]) => (
      <Chat>
        <Queue items={items} />
      </Chat>
    );
    const { rerender } = render(page(QUEUE));
    act(() => screen.getAllByRole("option")[1]?.focus());
    rerender(page(["First", "Third"]));
    expect(document.activeElement?.textContent).toBe("Third");
    expect(highlighted()).toBe("Third");
    rerender(page(["First"]));
    expect(document.activeElement?.textContent).toBe("First");
  });

  test("follows the display order after a reorder", () => {
    const page = (items: string[]) => (
      <Chat>
        <Queue items={items} />
      </Chat>
    );
    const { rerender } = render(page(QUEUE));
    act(() => screen.getAllByRole("option")[0]?.focus());
    rerender(page(["Third", "First", "Second"]));
    press("ArrowUp", document.activeElement as Element);
    expect(document.activeElement?.textContent).toBe("Third");
  });

  test("a control in an item acts for itself", () => {
    const picks: unknown[] = [];
    render(
      <Chat>
        <Queue onValueChange={(value) => picks.push(value)} />
      </Chat>,
    );
    const edit = screen.getByRole("button", { name: "Edit Second" });
    fireEvent.click(edit);
    expect(press("Enter", edit)).toBe(false);
    expect(picks).toEqual([]);
    fireEvent.click(screen.getAllByRole("option")[1] as Element);
    expect(picks).toEqual(["Second"]);
  });

  test("an item rendered as a button reports the keyboard", () => {
    const reasons: string[] = [];
    render(
      <Chat>
        <Composer.List>
          <Composer.Items aria-label="Actions">
            <Composer.Item
              value="run"
              // biome-ignore lint/a11y/useButtonType: only its element matters here.
              render={<button />}
              onClick={(_event, { reason }) => reasons.push(reason)}
            >
              Run
            </Composer.Item>
          </Composer.Items>
        </Composer.List>
      </Chat>,
    );
    act(() => getOption("Run").focus());
    expect(press("Enter", getOption("Run"))).toBe(true);
    expect(reasons).toEqual(["keyboard"]);
  });

  test("keeps a pick of its own from defaultValue", () => {
    render(
      <Chat>
        <Queue defaultValue="First" />
      </Chat>,
    );
    fireEvent.click(screen.getAllByRole("option")[2] as Element);
    expect(document.querySelector("[data-selected]")?.textContent).toBe("Third");
  });
});

describe("grid", () => {
  test("Left and Right reach the controls in a row", () => {
    render(
      <Chat>
        <Queue grid />
      </Chat>,
    );
    act(() => screen.getAllByRole("row")[0]?.focus());
    const steps = ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "ArrowDown"].map(
      (key) => {
        press(key, document.activeElement as Element);
        return focusName();
      },
    );
    expect(steps).toEqual(["Edit First", "Remove First", "Remove First", "Edit First", "Second"]);
  });

  test("a field in a row keeps its keys", () => {
    render(
      <Chat>
        <Composer.List grid>
          <Composer.Items aria-label="Answers">
            <Composer.Item value="other">
              <input aria-label="Other" />
            </Composer.Item>
          </Composer.Items>
        </Composer.List>
      </Chat>,
    );
    for (const key of ["Enter", " ", "ArrowLeft", "ArrowDown", "Escape", "a"]) {
      expect(press(key, screen.getByRole("textbox", { name: "Other" }))).toBe(false);
    }
  });
});

describe("accessibility", () => {
  const Grouped = ({ grid }: { grid: boolean }) => (
    <Composer.List grid={grid} multiple defaultValue={["fly"]}>
      <Composer.Label>Hosts</Composer.Label>
      <Composer.Items>
        <Composer.Group>
          <Composer.GroupLabel>Edge</Composer.GroupLabel>
          <Composer.Item value="fly">
            <Composer.ItemIndicator>✓</Composer.ItemIndicator>
            Fly
          </Composer.Item>
          <Composer.Item value="vercel" disabled>
            <Composer.ItemIndicator keepMounted>✓</Composer.ItemIndicator>
            Vercel
          </Composer.Item>
        </Composer.Group>
      </Composer.Items>
      <Composer.Status>2 hosts</Composer.Status>
    </Composer.List>
  );

  test.each([false, true])("labels, groups and states, grid %p", async (grid) => {
    const { container } = render(
      <Chat>
        <Grouped grid={grid} />
      </Chat>,
    );
    expect(screen.getByRole(grid ? "grid" : "listbox", { name: "Hosts" })).toBeTruthy();
    expect(screen.getByRole(grid ? "rowgroup" : "group", { name: "Edge" })).toBeTruthy();
    const items = screen.getAllByRole(grid ? "row" : "option");
    expect(items.map((item) => item.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    expect(items[1]?.getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelectorAll("[data-composer-item-indicator]")).toHaveLength(2);
    expect(document.querySelectorAll("[data-composer-item-indicator][data-selected]")).toHaveLength(
      1,
    );
    await expectNoAxeViolations(container);
  });

  test("an open command list", async () => {
    render(<Chat>{<CommandLists />}</Chat>);
    type("/");
    await settle(20);
    await expectNoAxeViolations(document.body);
  });
});
