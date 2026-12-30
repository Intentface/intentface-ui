import { describe, expect, test } from "bun:test";
import { act, render, screen } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { Composer } from "../src/composer";

const Surface = {
  Panel: (props: { children: React.ReactNode }) => <Composer.Panel {...props} />,
  "in-flow Panel": (props: { children: React.ReactNode }) => (
    <Composer.Panel anchor={false} {...props} />
  ),
  Popover: (props: { children: React.ReactNode }) => <Composer.Popover {...props} />,
};

type SurfaceName = keyof typeof Surface;

const NAMES = Object.keys(Surface) as SurfaceName[];

const App = ({
  surface,
  active,
  label = "Fly",
  children,
}: {
  surface: SurfaceName;
  active: boolean;
  label?: string;
  children?: React.ReactNode;
}) => {
  const Wrapper = Surface[surface];
  return (
    <Composer.Root onSubmit={() => {}}>
      <Wrapper>
        <Composer.List active={active}>
          <Composer.Items aria-label="Hosts">
            <Composer.Item value="fly">{label}</Composer.Item>
          </Composer.Items>
        </Composer.List>
        {children}
      </Wrapper>
      <Composer.Container>
        <Composer.Textarea aria-label="Message" />
      </Composer.Container>
    </Composer.Root>
  );
};

const getSurface = () => {
  const element = document.querySelector<HTMLElement>(
    "[data-composer-panel], [data-composer-popover]",
  );
  if (!element) throw new Error("no surface");
  return element;
};

const flushFrames = (count = 6) =>
  act(async () => {
    for (let frame = 0; frame < count; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  });

describe.each(NAMES)("%s with a Composer.List", (surface) => {
  test("is hidden while the list is inactive", () => {
    render(<App surface={surface} active={false} />);
    expect(getSurface().hidden).toBe(true);
    expect(getSurface().style.display).toBe("none");
    expect(getSurface().hasAttribute("data-closed")).toBe(true);
    expect(screen.queryByText("Fly")).toBeNull();
  });

  test("opens when the list becomes active", async () => {
    const { rerender } = render(<App surface={surface} active={false} />);
    rerender(<App surface={surface} active />);

    expect(getSurface().hidden).toBe(false);
    expect(getSurface().hasAttribute("data-open")).toBe(true);
    expect(getSurface().hasAttribute("data-starting-style")).toBe(true);
    // A positioned surface is invisible until its first placement lands.
    await flushFrames();
    expect(screen.getByRole("option", { name: "Fly" })).toBeTruthy();
    expect(getSurface().hasAttribute("data-starting-style")).toBe(false);
  });

  test("does not animate in a list that is active from the start", () => {
    render(<App surface={surface} active />);
    expect(getSurface().hidden).toBe(false);
    expect(getSurface().hasAttribute("data-starting-style")).toBe(false);
  });

  test("keeps the list's last content, in the same elements, until it has closed", async () => {
    const { rerender } = render(<App surface={surface} active />);
    const option = screen.getByText("Fly");
    rerender(<App surface={surface} active={false} label="Cleared" />);

    expect(getSurface().hidden).toBe(false);
    expect(getSurface().hasAttribute("data-closed")).toBe(true);
    expect(screen.getByText("Fly")).toBe(option);
    expect(document.querySelector("[data-composer-list]")?.hasAttribute("inert")).toBe(true);

    await flushFrames();
    expect(getSurface().hidden).toBe(true);
    expect(screen.queryByText("Fly")).toBeNull();
  });

  test("closes when the app removes an active list", async () => {
    const Gated = ({ shown }: { shown: boolean }) => {
      const Wrapper = Surface[surface];
      return (
        <Composer.Root onSubmit={() => {}}>
          <Wrapper>
            {shown && (
              <Composer.List>
                <Composer.Items aria-label="Hosts">
                  <Composer.Item value="fly">Fly</Composer.Item>
                </Composer.Items>
              </Composer.List>
            )}
          </Wrapper>
        </Composer.Root>
      );
    };
    const { rerender } = render(<Gated shown />);
    rerender(<Gated shown={false} />);
    expect(screen.getByText("Fly")).toBeTruthy();
    await flushFrames();
    expect(screen.queryByText("Fly")).toBeNull();
  });

  test.each([true, false])("hydrates without a mismatch, active %p", async (active) => {
    const app = <App surface={surface} active={active} />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(app);
    document.body.append(container);
    expect(container.querySelector("[data-composer-panel]:not([hidden])")).toBeNull();

    const errors: unknown[] = [];
    let root: Root | undefined;
    const opened: boolean[] = [];
    const observer = new MutationObserver(() => {
      const element = document.querySelector("[data-composer-panel], [data-composer-popover]");
      if (element) opened.push(element.hasAttribute("data-open"));
    });
    observer.observe(document.body, { attributes: true, childList: true, subtree: true });
    await act(async () => {
      root = hydrateRoot(container, app, { onRecoverableError: (error) => errors.push(error) });
    });

    expect(errors).toEqual([]);
    expect(getSurface().hidden).toBe(!active);
    expect(opened.at(-1)).toBe(active);
    if (!active) expect(opened).not.toContain(true);
    observer.disconnect();
    act(() => root?.unmount());
    container.remove();
  });

  test("stays open for other content next to an active list, and content alone opens it", () => {
    const Wrapper = Surface[surface];
    render(
      <Composer.Root onSubmit={() => {}}>
        <Wrapper>
          <p>Steps</p>
        </Wrapper>
      </Composer.Root>,
    );
    expect(getSurface().hidden).toBe(false);
  });

  test("keeps removed content only until it has closed", async () => {
    const Wrapper = Surface[surface];
    const Gated = ({ shown }: { shown: boolean }) => (
      <Composer.Root onSubmit={() => {}}>
        <Wrapper>{shown && <p>Steps</p>}</Wrapper>
      </Composer.Root>
    );
    const { rerender } = render(<Gated shown />);
    rerender(<Gated shown={false} />);
    expect(screen.getByText("Steps")).toBeTruthy();
    await flushFrames();
    expect(screen.queryByText("Steps")).toBeNull();
  });
});

describe("two lists in one Panel", () => {
  const Two = ({ current }: { current: "a" | "b" | null }) => (
    <Composer.Root onSubmit={() => {}}>
      <Composer.Panel>
        <Composer.List active={current === "a"}>first</Composer.List>
        <Composer.List active={current === "b"}>second</Composer.List>
      </Composer.Panel>
    </Composer.Root>
  );

  test("swaps them without closing, and closes with the last one", async () => {
    const { rerender } = render(<Two current="a" />);
    rerender(<Two current="b" />);
    expect(getSurface().textContent).toBe("second");
    expect(getSurface().hasAttribute("data-open")).toBe(true);
    rerender(<Two current={null} />);
    expect(getSurface().textContent).toBe("second");
    await flushFrames();
    expect(getSurface().textContent).toBe("");
  });
});
