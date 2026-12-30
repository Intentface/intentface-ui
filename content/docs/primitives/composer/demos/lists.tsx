"use client";

import {
  Composer,
  type ComposerSubmitData,
  useComposerController,
  useComposerLists,
} from "@intentface/ui/composer";
import { ArrowUp } from "@keyline-icons/react";
import { useState } from "react";

const HOSTS = [
  { value: "vercel", label: "Vercel" },
  { value: "fly", label: "Fly.io" },
  { value: "own", label: "My own server" },
];

const ITEM =
  "flex cursor-default items-center justify-between rounded-lg px-2.5 py-2 text-sm text-zinc-900 outline-none data-highlighted:bg-zinc-100 dark:text-zinc-100 dark:data-highlighted:bg-white/8";

const describe = (data: ComposerSubmitData) => {
  if (data.kind !== "list") return "Message sent";
  const host = HOSTS.find(({ value }) => value === data.value);
  return `Answer: ${host?.label ?? data.text}`;
};

// Rendered inside Composer.Root, where useComposerLists has to be called.
const Lists = ({
  isAsking,
  picked,
  onPick,
  onAsk,
  onClose,
}: {
  isAsking: boolean;
  picked: string | null;
  onPick: (value: string | null) => void;
  onAsk: () => void;
  onClose: () => void;
}) => {
  const editor = useComposerController();
  const lists = useComposerLists({
    // Listed first, so commands still open while the question is.
    commands: {
      prefix: "/",
      rule: "doc-start",
      items: [
        { value: "ask", label: "Ask the question", run: onAsk },
        { value: "hello", label: "Insert a greeting", run: () => editor.insertText("Hello! ") },
      ],
    },
    question: { active: isAsking, items: HOSTS },
  });

  return (
    // Both lists stay mounted: the panel opens when one of them becomes active.
    <Composer.Panel
      anchor={false}
      className="mb-2 rounded-xl bg-white p-1 shadow-[0_0_0_1px_rgb(0_0_0/0.075),0_1px_2px_rgb(0_0_0/0.06)] transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-zinc-800 dark:shadow-[0_0_0_1px_rgb(255_255_255/0.08)]"
    >
      <Composer.List name="commands" active={lists.commands.active}>
        <Composer.Items>
          {lists.commands.items.map((command) => (
            <Composer.Item
              key={command.value}
              value={command.value}
              onClick={command.run}
              className={ITEM}
            >
              {command.label}
            </Composer.Item>
          ))}
        </Composer.Items>
        <Composer.Empty className="px-2.5 py-2 text-sm text-zinc-500">No results</Composer.Empty>
      </Composer.List>

      <Composer.List
        name="question"
        active={lists.question.active}
        value={picked}
        onValueChange={onPick}
        onActiveChange={onClose}
      >
        <Composer.Label className="px-2.5 py-2 font-medium text-sm text-zinc-900 dark:text-zinc-100">
          Where do you deploy?
        </Composer.Label>
        <Composer.Items>
          {lists.question.items.map((host) => (
            <Composer.Item key={host.value} value={host.value} className={ITEM}>
              {host.label}
              <Composer.ItemIndicator>✓</Composer.ItemIndicator>
            </Composer.Item>
          ))}
        </Composer.Items>
      </Composer.List>
    </Composer.Panel>
  );
};

export const ListsDemo = () => {
  const [isAsking, setIsAsking] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);
  const [status, setStatus] = useState("Pick an option or type your own, then send.");

  const ask = () => {
    setPicked(null);
    setIsAsking(true);
    setStatus("Pick an option or type your own, then send.");
  };

  const handleSubmit = (data: ComposerSubmitData) => {
    // An answer is submitted even when it is empty, so the app decides what that means.
    if (data.kind === "list" && data.value === null && data.text === "") return;
    setIsAsking(false);
    setStatus(describe(data));
  };

  return (
    // Reserve height and bottom-anchor so the panel opening never shifts the page.
    <div className="flex min-h-[320px] w-full max-w-xl flex-col justify-end gap-3">
      <Composer.Root onSubmit={handleSubmit} className="flex w-full flex-col">
        <Lists
          isAsking={isAsking}
          picked={picked}
          onPick={setPicked}
          onAsk={ask}
          onClose={() => {
            setIsAsking(false);
            setStatus("Skipped. Type / to ask again.");
          }}
        />
        <Composer.Container className="rounded-xl bg-white p-1 shadow-[0_0_0_1px_rgb(0_0_0/0.08),0_6px_16px_-6px_rgb(0_0_0/0.1)] dark:bg-zinc-800 dark:shadow-[0_0_0_1px_rgb(255_255_255/0.1)]">
          <Composer.Textarea
            aria-label="Message"
            className="max-h-32 min-h-12 overflow-y-auto px-2.5 pt-2.5 text-sm text-zinc-900 dark:text-zinc-100 [&_[data-composer-editor]:focus]:outline-none"
          >
            <Composer.Placeholder
              placeholder="Type / for commands…"
              className="text-zinc-400 dark:text-zinc-500"
            />
          </Composer.Textarea>
          <Composer.Actions className="flex h-10 items-center justify-end px-1.5">
            {/* A pick leaves the editor empty, which disables Submit by default. */}
            <Composer.Submit
              disabled={picked !== null && isAsking ? false : undefined}
              className="flex size-7 items-center justify-center rounded-full bg-[#0169cc] text-white focus-visible:outline-2 focus-visible:outline-[#0169cc]/60 focus-visible:outline-offset-2 disabled:opacity-40"
            >
              <ArrowUp className="size-[15px]" />
            </Composer.Submit>
          </Composer.Actions>
        </Composer.Container>
      </Composer.Root>
      <p className="h-5 text-center text-[13px] text-zinc-500">{status}</p>
    </div>
  );
};
