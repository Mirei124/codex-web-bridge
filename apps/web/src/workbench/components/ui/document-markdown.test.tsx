import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { createRef } from "react";
import { DocumentMarkdown } from "./document-markdown";
import { MarkdownContent } from "../markdown-content";
import { Textarea } from "./textarea";

afterEach(cleanup);

it("preserves the safe parser, document focus target and keyboard-scrollable blocks", () => {
  const lines = [
    "# Heading",
    "",
    "Inline `code` [external](https://example.test) <script>alert(1)</script>",
    "",
    "- first",
    "- second",
    "",
    "```text",
    "match in the code",
    "```",
    "",
    "| Platform | Result |",
    "| --- | --- |",
    "| Linux | Passed |",
  ];
  const ref = createRef<HTMLDivElement>();
  render(
    <DocumentMarkdown
      ref={ref}
      role="region"
      aria-label="Document"
      text={lines.join("\n")}
      headingOffset={1}
      selectedLine={lines.indexOf("match in the code")}
    />,
  );
  const document = screen.getByRole("region", { name: "Document" });
  expect(ref.current).toBe(document);
  expect(document).toHaveAttribute("data-slot", "document-markdown");
  expect(within(document).getByRole("heading", { level: 2, name: "Heading" })).toBeVisible();
  expect(within(document).getAllByRole("listitem")).toHaveLength(2);
  expect(document.querySelector("p code")).toHaveTextContent("code");
  expect(within(document).queryByRole("link")).not.toBeInTheDocument();
  expect(document.querySelector("script")).toBeNull();
  const code = document.querySelector("pre")!;
  expect(code).toHaveTextContent("match in the code");
  expect(code).toHaveAttribute("tabindex", "0");
  expect(code).toHaveAttribute("data-markdown-target");
  code.focus();
  expect(code).toHaveFocus();
  const table = within(document).getByRole("table");
  expect(table.parentElement).toHaveAttribute("tabindex", "0");
});

it("does not change ordinary Markdown or the default Textarea", () => {
  render(
    <>
      <MarkdownContent text={"```\nordinary\n```"} />
      <Textarea aria-label="ordinary input" />
      <Textarea aria-label="document input" variant="mono" />
    </>,
  );
  expect(screen.getByText("ordinary").closest("pre")).not.toHaveAttribute("tabindex");
  expect(screen.getByLabelText("ordinary input")).not.toHaveAttribute("data-variant", "mono");
  expect(screen.getByLabelText("ordinary input")).not.toHaveClass("font-mono");
  expect(screen.getByLabelText("ordinary input")).not.toHaveClass("font-mono!");
  expect(screen.getByLabelText("document input")).toHaveAttribute("data-variant", "mono");
  expect(screen.getByLabelText("document input")).toHaveClass("font-mono");
  expect(screen.getByLabelText("document input")).not.toHaveClass("font-mono!");
});
