import { describe, expect, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import {
  Composer,
  type ComposerListInitialFocus,
  type ComposerListKeyDownDetails,
  type ComposerListValue,
  type ComposerStore,
  type ComposerSubmitData,
  useComposerLists,
} from "../src/composer";

// A question built on Composer.List, as a consumer would: Enter and Space pick and move on,
// a click only picks.

const QUESTIONS = [
  { id: "database", options: ["PostgreSQL", "SQLite"] },
  { id: "host", options: ["Vercel", "Fly"] },
];

type Answer = { value?: ComposerListValue; text?: string } | "skipped";

type Log = {
  answers: Answer[];
  submits: ComposerSubmitData[];
  values: [ComposerListValue, string][];
  highlights: [string | null, string][];
  keys: ComposerListKeyDownDetails[];
};

const createLog = (): Log => ({ answers: [], submits: [], values: [], highlights: [], keys: [] });

const COMMANDS = [{ value: "clear", label: "Clear" }];

const Lists = ({
  log,
  isAsking,
  multiple,
  initialFocus,
  cancelsPicks,
}: {
  log: Log;
  isAsking: boolean;
  multiple: boolean;
  initialFocus?: ComposerListInitialFocus;
  cancelsPicks: boolean;
}) => {
  const [step, setStep] = useState(0);
  const [picks, setPicks] = useState<Record<string, ComposerListValue>>({});
  const question = isAsking ? QUESTIONS[step] : undefined;
  const picked = picks[question?.id ?? ""] ?? (multiple ? [] : null);
  const lists = useComposerLists({
    commands: { prefix: "/", rule: "doc-start", items: COMMANDS },
    question: { active: question !== undefined },
  });
  const answer = (next: Answer) => {
    log.answers.push(next);
    setStep((previous) => previous + 1);
  };

  return (
    <Composer.Panel anchor={false}>
      <Composer.List name="commands" active={lists.commands.active}>
        <Composer.Items>
          {lists.commands.items.map((item) => (
            <Composer.Item key={item.value} value={item.value}>
              {item.label}
            </Composer.Item>
          ))}
        </Composer.Items>
      </Composer.List>
      <Composer.List
        key={question?.id ?? "closed"}
        name="question"
        active={lists.question.active}
        multiple={multiple}
        value={picked}
        initialFocus={initialFocus}
        onValueChange={(value, details) => {
          log.values.push([value, details.reason]);
          if (cancelsPicks) details.cancel();
          else setPicks((previous) => ({ ...previous, [question?.id ?? ""]: value }));
        }}
        onActiveChange={(active) => {
          if (!active) answer("skipped");
        }}
        onItemHighlighted={(value, { reason }) => log.highlights.push([value, reason])}
        onKeyDown={(event, details) => {
          log.keys.push(details);
          if (event.key === "x") event.preventPrimitiveHandler();
        }}
      >
        <Composer.Label>{question?.id}</Composer.Label>
        <Composer.Items>
          {question?.options.map((option) => (
            <Composer.Item
              key={option}
              value={option}
              onClick={(_event, { reason }) => {
                if (reason === "keyboard" && !multiple) answer({ value: option });
              }}
            >
              {option}
            </Composer.Item>
          ))}
        </Composer.Items>
        <button type="button" onClick={() => answer("skipped")}>
          Skip
        </button>
      </Composer.List>
    </Composer.Panel>
  );
};

const Page = ({
  log,
  isAsking = true,
  multiple = false,
  initialFocus,
  cancelsPicks = false,
  store,
  ...rootProps
}: {
  log: Log;
  isAsking?: boolean;
  multiple?: boolean;
  initialFocus?: ComposerListInitialFocus;
  cancelsPicks?: boolean;
  store?: ComposerStore;
} & Pick<
  React.ComponentProps<typeof Composer.Root>,
  "value" | "onValueChange" | "isSubmitting"
>) => (
  <>
    <input aria-label="Event name" />
    <div role="dialog" aria-label="Popup" tabIndex={-1}>
      <Composer.Root {...rootProps} store={store} onSubmit={(data) => void log.submits.push(data)}>
        <Composer.Textarea aria-label="Message" />
        <Lists
          log={log}
          isAsking={isAsking}
          multiple={multiple}
          initialFocus={initialFocus}
          cancelsPicks={cancelsPicks}
        />
        <button type="button">Attach</button>
        <Composer.Submit disabled={false} />
        <input aria-label="Note" />
      </Composer.Root>
    </div>
  </>
);

const editor = () => screen.getByRole("textbox", { name: "Message" });
const option = (name: string) => screen.getByRole("option", { name });
const focusName = () =>
  document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

const press = (element: Element, key: string) => {
  let prevented = false;
  act(() => {
    prevented = !fireEvent.keyDown(element, { key });
  });
  return prevented;
};

const type = (text: string) =>
  act(() => {
    const element = editor();
    element.textContent = text;
    document.getSelection()?.setBaseAndExtent(element, 1, element, 1);
    fireEvent.input(element, { inputType: "insertText" });
  });

const withStore = () => {
  const store = Composer.createStore();
  return { store, setText: (text: string) => act(() => store.controller.setText(text)) };
};

describe("a key while a question is open", () => {
  const ORIGINS = {
    "the editor": editor,
    "an option": () => option("PostgreSQL"),
    "a button in the composer": () => screen.getByRole("button", { name: "Attach" }),
    "a button in the list": () => screen.getByRole("button", { name: "Skip" }),
    "the page": () => document.body,
    "a container around the composer": () => screen.getByRole("dialog", { name: "Popup" }),
    "another field in the composer": () => screen.getByRole("textbox", { name: "Note" }),
  };
  const OUTCOMES = {
    "is left alone": { prevented: false, answers: [], focus: "PostgreSQL" },
    skips: { prevented: true, answers: ["skipped"], focus: "Vercel" },
    chooses: { prevented: true, answers: [{ value: "PostgreSQL" }], focus: "Vercel" },
    moves: { prevented: true, answers: [], focus: "SQLite" },
    "types the answer": { prevented: true, answers: [], focus: "Message", text: "a" },
    sends: { prevented: true, answers: [], sent: 1 },
  };
  type Outcome = keyof typeof OUTCOMES;
  const TABLE: Record<string, Outcome[]> = {
    Escape: ["skips", "skips", "skips", "skips", "skips", "is left alone", "is left alone"],
    ArrowDown: ["moves", "moves", "moves", "moves", "moves", "moves", "is left alone"],
    Enter: [
      "sends",
      "chooses",
      "is left alone",
      "is left alone",
      "chooses",
      "chooses",
      "is left alone",
    ],
    " ": [
      "is left alone",
      "chooses",
      "is left alone",
      "is left alone",
      "chooses",
      "chooses",
      "is left alone",
    ],
    a: [
      "is left alone",
      "types the answer",
      "types the answer",
      "types the answer",
      "types the answer",
      "types the answer",
      "is left alone",
    ],
  };
  const NAMES = Object.keys(ORIGINS) as (keyof typeof ORIGINS)[];
  const CASES = Object.entries(TABLE).flatMap(([key, outcomes]) =>
    NAMES.map((origin, index) => [key, origin, outcomes[index] as Outcome] as const),
  );

  test.each(CASES)("%p on %s %s", (key, origin, outcome) => {
    const log = createLog();
    const { store } = withStore();
    render(<Page log={log} store={store} />);

    const prevented = press(ORIGINS[origin](), key);

    expect({
      prevented,
      answers: log.answers,
      focus: focusName(),
      text: store.controller.getText(),
      sent: log.submits.length,
    }).toMatchObject(OUTCOMES[outcome]);
  });

  test("tells onKeyDown where it was pressed, once", () => {
    const log = createLog();
    render(<Page log={log} />);
    const origins = NAMES.map((name) => {
      log.keys = [];
      press(ORIGINS[name](), "Shift");
      return log.keys.map(({ origin }) => origin);
    });
    expect(origins).toEqual([["editor"], ["list"], ["part"], ["list"], ["page"], ["page"], []]);
  });

  test("preventPrimitiveHandler() skips the default, on the page too", () => {
    const { store } = withStore();
    render(<Page log={createLog()} store={store} />);
    press(option("PostgreSQL"), "x");
    press(document.body, "x");
    expect(store.controller.getText()).toBe("");
  });

  test("arrows past either end return to the editor", () => {
    render(<Page log={createLog()} />);
    press(option("PostgreSQL"), "ArrowUp");
    expect(focusName()).toBe("Message");
    press(editor(), "ArrowUp");
    expect(focusName()).toBe("SQLite");
    press(option("SQLite"), "ArrowDown");
    expect(focusName()).toBe("Message");
  });
});

describe("picking", () => {
  test("a click picks without moving on, and reports why", () => {
    const log = createLog();
    render(<Page log={log} />);
    fireEvent.click(option("SQLite"));
    expect(log.values).toEqual([["SQLite", "item-press"]]);
    expect(log.answers).toEqual([]);
    expect(option("SQLite").getAttribute("aria-selected")).toBe("true");
    expect(option("SQLite").hasAttribute("data-selected")).toBe(true);
  });

  test("cancel() keeps the pick from landing", () => {
    render(<Page log={createLog()} cancelsPicks />);
    fireEvent.click(option("SQLite"));
    expect(option("SQLite").getAttribute("aria-selected")).toBe("false");
  });

  test("multiple adds and removes, with the keyboard too", () => {
    const log = createLog();
    render(<Page log={log} multiple />);
    press(option("PostgreSQL"), " ");
    fireEvent.click(option("SQLite"));
    press(option("PostgreSQL"), "Enter");
    expect(log.values.map(([value]) => value)).toEqual([
      ["PostgreSQL"],
      ["PostgreSQL", "SQLite"],
      ["SQLite"],
    ]);
    expect(screen.getByRole("listbox").getAttribute("aria-multiselectable")).toBe("true");
  });

  test("typing clears a single choice, and setting the text does not", () => {
    const log = createLog();
    const { store, setText } = withStore();
    render(<Page log={log} store={store} />);
    fireEvent.click(option("SQLite"));
    setText("set by the app");
    expect(log.values).toEqual([["SQLite", "item-press"]]);
    act(() => editor().focus());
    type("typed");
    expect(log.values.at(-1)).toEqual([null, "input-change"]);
  });

  test("typing keeps the picks of a multiple list", () => {
    const log = createLog();
    render(<Page log={log} multiple />);
    fireEvent.click(option("SQLite"));
    act(() => editor().focus());
    type("typed");
    expect(log.values).toHaveLength(1);
  });

  test("the highlight reports whether the keyboard or the pointer moved it", () => {
    const log = createLog();
    render(<Page log={log} />);
    log.highlights = [];
    press(option("PostgreSQL"), "ArrowDown");
    fireEvent.mouseMove(option("PostgreSQL"));
    expect(log.highlights).toEqual([
      ["SQLite", "keyboard"],
      ["PostgreSQL", "pointer"],
    ]);
  });
});

describe("submitting an answer", () => {
  test.each(["Enter", "Send"])("%s sends the picks and the text through onSubmit", (how) => {
    const log = createLog();
    render(<Page log={log} multiple isSubmitting />);
    fireEvent.click(option("SQLite"));
    act(() => editor().focus());
    type("and a cache");
    if (how === "Enter") press(editor(), "Enter");
    else fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(log.submits).toEqual([
      { kind: "list", list: "question", value: ["SQLite"], text: "and a cache", files: [] },
    ]);
    expect(editor().textContent).toBe("");
  });

  test("runs with nothing picked or typed", () => {
    const log = createLog();
    render(<Page log={log} />);
    press(editor(), "Enter");
    expect(log.submits).toEqual([
      { kind: "list", list: "question", value: null, text: "", files: [] },
    ]);
  });
});

describe("the unsent message", () => {
  test("is put aside for the question and comes back after it", () => {
    const log = createLog();
    const { store, setText } = withStore();
    const { rerender } = render(<Page log={log} store={store} isAsking={false} />);
    setText("Half a mess");
    act(() => store.controller.insertChip({ prefix: "@", value: "ada", label: "Ada" }));
    const message = store.controller.serialize().text;

    rerender(<Page log={log} store={store} />);
    expect(store.controller.serialize().text).toBe("");
    press(editor(), "Enter");
    expect(log.submits).toMatchObject([{ text: "" }]);

    rerender(<Page log={log} store={store} isAsking={false} />);
    expect(store.controller.serialize().text).toBe(message);
  });

  test("the app keeps both texts when it controls the value", () => {
    const log = createLog();
    const reports: (string | null)[] = [];
    const Controlled = ({ isAsking }: { isAsking: boolean }) => {
      const [texts, setTexts] = useState<
        Record<string, React.ComponentProps<typeof Composer.Root>["value"]>
      >({ message: null, question: null });
      return (
        <Page
          log={log}
          isAsking={isAsking}
          value={texts[isAsking ? "question" : "message"]}
          onValueChange={(snapshot, { list }) => {
            reports.push(list);
            setTexts((previous) => ({ ...previous, [list ?? "message"]: snapshot }));
          }}
        />
      );
    };
    const { rerender } = render(<Controlled isAsking={false} />);
    act(() => editor().focus());
    type("message");
    rerender(<Controlled isAsking />);
    expect(editor().textContent).toBe("");
    type("answer");
    expect(reports.at(-1)).toBe("question");
    rerender(<Controlled isAsking={false} />);
    expect(editor().textContent).toBe("message");
    rerender(<Controlled isAsking />);
    expect(editor().textContent).toBe("answer");
  });

  test("an emptied editor reports null, and null empties it", () => {
    const reports: unknown[] = [];
    const { rerender } = render(
      <Page log={createLog()} isAsking={false} onValueChange={(value) => reports.push(value)} />,
    );
    act(() => editor().focus());
    type("a");
    fireEvent.keyDown(editor(), { key: "a", metaKey: true });
    act(() => {
      editor().textContent = "";
      fireEvent.input(editor(), { inputType: "deleteContentBackward" });
    });
    expect(reports.at(-1)).toBeNull();
    const snapshot = reports[0] as React.ComponentProps<typeof Composer.Root>["value"];
    rerender(<div />);
    const second = render(<Page log={createLog()} isAsking={false} value={snapshot} />);
    expect(editor().textContent).toBe("a");
    second.rerender(<Page log={createLog()} isAsking={false} value={null} />);
    expect(editor().textContent).toBe("");
  });

  test("an answer is cleared by a skip and by a single choice", () => {
    const log = createLog();
    render(<Page log={log} />);
    act(() => editor().focus());
    type("half an answer");
    fireEvent.click(option("SQLite"));
    expect(editor().textContent).toBe("");
    type("more");
    press(editor(), "Escape");
    expect(log.answers).toEqual(["skipped"]);
    expect(editor().textContent).toBe("");
  });

  test("commands opening over a question leave it answering", () => {
    const log = createLog();
    const owners: (string | null)[] = [];
    render(<Page log={log} onValueChange={(_snapshot, { list }) => owners.push(list)} />);
    act(() => editor().focus());
    type("/");
    expect(screen.queryByRole("option", { name: "SQLite" })).toBeNull();
    press(editor(), "Enter");
    expect(new Set(owners)).toEqual(new Set(["question"]));
    expect(option("SQLite")).toBeTruthy();
    expect(focusName()).toBe("Message");
    expect(log.submits).toEqual([]);
  });

  test("a composition in progress finishes in the message first", () => {
    const log = createLog();
    const { store } = withStore();
    const { rerender } = render(<Page log={log} store={store} isAsking={false} />);
    act(() => editor().focus());
    act(() => {
      fireEvent.compositionStart(editor());
      editor().textContent = "にほ";
    });
    rerender(<Page log={log} store={store} />);
    expect(editor().textContent).toBe("にほ");
    act(() => void fireEvent.compositionEnd(editor()));
    expect(editor().textContent).toBe("");
    rerender(<Page log={log} store={store} isAsking={false} />);
    expect(store.controller.getText()).toBe("にほ");
  });
});

describe("focus when a question opens", () => {
  const openAfter = (focusFirst: () => void, initialFocus?: ComposerListInitialFocus) => {
    const log = createLog();
    const { rerender } = render(<Page log={log} isAsking={false} initialFocus={initialFocus} />);
    act(focusFirst);
    rerender(<Page log={log} initialFocus={initialFocus} />);
    return { log, close: () => rerender(<Page log={log} isAsking={false} />) };
  };
  const outside = () => screen.getByRole("textbox", { name: "Event name" }).focus();
  const inEditor = () => editor().focus();
  const nowhere = () => (document.activeElement as HTMLElement | null)?.blur();
  const attach = () => screen.getByRole("button", { name: "Attach" });

  test.each([
    ["stays in a field outside", outside, undefined, "Event name"],
    ["stays in the editor", inEditor, undefined, "Message"],
    ["moves to the first option from nowhere", nowhere, undefined, "PostgreSQL"],
    [
      "moves to the first option from the composer",
      () => attach().focus(),
      undefined,
      "PostgreSQL",
    ],
    ["initialFocus true overrides the editor", inEditor, true, "PostgreSQL"],
    ["initialFocus true does not override a field outside", outside, true, "Event name"],
    ["initialFocus false leaves it", () => attach().focus(), false, "Attach"],
    ["initialFocus takes a function", nowhere, () => attach(), "Attach"],
  ] as const)("%s", (_name, focusFirst, initialFocus, expected) => {
    openAfter(focusFirst, initialFocus);
    expect(focusName()).toBe(expected);
  });

  test("goes to the next question's first option, then to the editor after the last", () => {
    render(<Page log={createLog()} />);
    press(option("PostgreSQL"), "ArrowDown");
    press(option("SQLite"), "Enter");
    expect(focusName()).toBe("Vercel");
    press(option("Vercel"), "Enter");
    expect(focusName()).toBe("Message");
  });

  test("does not leave a field outside when the question closes", () => {
    const { close } = openAfter(outside);
    close();
    expect(focusName()).toBe("Event name");
  });
});
