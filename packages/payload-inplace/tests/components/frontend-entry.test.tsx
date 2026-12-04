import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { FrontendEntry } from "../../src/frontend/FrontendEntry";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

const target = { collection: "pages", id: 12, root: "layout" };

afterEach(() => {
  vi.unstubAllGlobals();
  replace.mockReset();
});

it.each([true, false])(
  "keeps server-rendered controls disabled before hydration (signed in: %s)",
  (signedIn) => {
    const markup = renderToStaticMarkup(
      <FrontendEntry signedIn={signedIn} target={target} />,
    );
    const tree = new DOMParser().parseFromString(markup, "text/html");
    expect(tree.querySelector("form")?.method).toBe("post");
    expect(tree.querySelector("button")?.disabled).toBe(true);
    for (const input of tree.querySelectorAll("input")) {
      expect(input.disabled).toBe(true);
    }
  },
);

it("uses the authorized activation endpoint on the hydrated form", async () => {
  const request = vi
    .fn()
    .mockResolvedValue(
      Response.json({ context: { pagePath: "/private-draft" } }),
    );
  vi.stubGlobal("fetch", request);
  render(<FrontendEntry signedIn target={target} />);
  const submit = screen.getByRole<HTMLButtonElement>("button", {
    name: "Start editing",
  });
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  expect(request).toHaveBeenCalledWith(
    "/api/visual-editor/activate",
    expect.objectContaining({ method: "POST", body: JSON.stringify(target) }),
  );
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/private-draft"));
});
