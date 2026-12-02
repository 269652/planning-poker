import { describe, it, expect } from "vitest";
import {
  type DomLike, domToBlocks, jiraToMarkdown, looksLikeMarkdown, markdownToJira, parseJira, parseMd, toHtml, toJira, toMd,
} from "@/ui/richText";

describe("Markdown → Jira wiki markup", () => {
  it("converts inline formatting and links", () => {
    expect(markdownToJira("**bold**, *italic*, _also_, ~~gone~~, `code` and [docs](https://x.example/a?b=1)"))
      .toBe("*bold*, _italic_, _also_, -gone-, {{code}} and [docs|https://x.example/a?b=1]");
    expect(markdownToJira("<https://x.example>")).toBe("[https://x.example]");
  });

  it("converts headings, lists (nested and mixed), quotes, code, rules and tables", () => {
    const md = [
      "# Title", "", "## Sub", "",
      "- one", "- two", "  - two.a", "    1. deep", "- three", "",
      "1. first", "2. second", "",
      "> quoted", "",
      "```ts", "const a = 1;", "```", "",
      "---", "",
      "| Key | Value |", "| --- | --- |", "| a | **b** |",
    ].join("\n");
    expect(markdownToJira(md)).toBe([
      "h1. Title", "", "h2. Sub", "",
      "* one", "* two", "** two.a", "**# deep", "* three", "",
      "# first", "# second", "",
      "bq. quoted", "",
      "{code:ts}", "const a = 1;", "{code}", "",
      "----", "",
      "||Key||Value||", "|a|*b*|",
    ].join("\n"));
  });

  it("keeps line breaks: within a paragraph as new lines, within a list item as \\\\", () => {
    expect(markdownToJira("line one\nline two")).toBe("line one\nline two");
    expect(markdownToJira("- a<br>b")).toBe("* a \\\\ b");
  });

  it("a multi-paragraph quote becomes {quote}", () => {
    expect(markdownToJira("> a\n>\n> b")).toBe("{quote}\na\n\nb\n{quote}");
  });

  it("markers hug the text (spaces move outside)", () => {
    expect(toJira([{ t: "p", c: [{ t: "b", c: [{ t: "text", v: "bold " }] }, { t: "text", v: "x" }] }])).toBe("*bold* x");
  });
});

describe("Jira wiki markup → Markdown", () => {
  it("converts Jira's syntax", () => {
    const jira = [
      "h2. Goal", "",
      "*Bold* and _italic_ and -strike- and {{mono}}, see [the docs|https://d.example] or [https://e.example].", "",
      "* a", "** a1", "*# a1-1", "* b", "",
      "# one", "# two", "",
      "bq. A quote", "",
      "{code:language=java|title=X.java}", "int x;", "{code}", "",
      "{noformat}", "raw *text*", "{noformat}", "",
      "||H1||H2||", "|c1|[link|https://l.example]|", "",
      "----",
    ].join("\n");
    expect(jiraToMarkdown(jira)).toBe([
      "## Goal", "",
      "**Bold** and *italic* and ~~strike~~ and `mono`, see [the docs](https://d.example) or [https://e.example](https://e.example).", "",
      "- a", "  - a1", "  1. a1-1", "- b", "",
      "1. one", "2. two", "",
      "> A quote", "",
      "```java", "int x;", "```", "",
      "```", "raw *text*", "```", "",
      "| H1 | H2 |", "| --- | --- |", "| c1 | [link](https://l.example) |", "",
      "---",
    ].join("\n"));
  });

  it("{quote} blocks with several paragraphs", () => {
    expect(jiraToMarkdown("{quote}\nfirst\n\nsecond\n{quote}")).toBe("> first\n>\n> second");
  });

  it("does not take words with hyphens or underscores for formatting", () => {
    expect(jiraToMarkdown("well-known snake_case_name 2024-01-02")).toBe("well-known snake\\_case\\_name 2024-01-02");
    expect(markdownToJira(jiraToMarkdown("well-known snake_case_name 2024-01-02"))).toBe("well-known snake_case_name 2024-01-02");
  });

  it("a table cell may hold a link with a |", () => {
    expect(parseJira("|[a|https://a.example]|b|")).toEqual([{ t: "table", rows: [{ cells: [
      { header: false, c: [{ t: "link", href: "https://a.example", c: [{ t: "text", v: "a" }] }] },
      { header: false, c: [{ t: "text", v: "b" }] },
    ] }] }]);
  });
});

describe("round trips keep the content", () => {
  const samples = [
    "h3. Akzeptanzkriterien\n\n# Login mit *SSO*\n# Fehlertext _klar_\n\n||Feld||Wert||\n|Timeout|30s|",
    // Jira things the editor doesn't model pass through unchanged:
    "Siehe [~mroessler] und !screenshot.png|thumbnail! — {color:red}wichtig{color}.",
    "{panel:title=Hinweis}\nText im Panel\n{panel}",
    "Escaped \\*stars\\* stay escaped.",
    "* a \\\\ b\n* c",
  ];
  for (const s of samples) {
    it(`Jira → Markdown → Jira: ${s.split("\n")[0].slice(0, 40)}`, () => {
      expect(markdownToJira(jiraToMarkdown(s))).toBe(s);
    });
  }

  it("Markdown text that only looks like a block stays text", () => {
    const blocks = [{ t: "p" as const, c: [{ t: "text" as const, v: "1. not a list\n- not either\n# nor this" }] }];
    // (a paragraph whose lines start like blocks, e.g. from Jira text)
    const md = toMd([{ t: "p", c: [{ t: "text", v: "1. not a list" }, { t: "br" }, { t: "text", v: "- not either" }, { t: "br" }, { t: "text", v: "# nor this" }] }]);
    expect(md).toBe("1\\. not a list\n\\- not either\n\\# nor this");
    expect(parseMd(md)).toEqual([{ t: "p", c: [
      { t: "text", v: "1. not a list" }, { t: "br" }, { t: "text", v: "- not either" }, { t: "br" }, { t: "text", v: "# nor this" },
    ] }]);
    expect(blocks).toBeTruthy();
  });

  it("literal Markdown characters survive Markdown → blocks → Markdown", () => {
    const md = "a \\*star\\*, a \\_score\\_ and \\[brackets\\]";
    expect(toMd(parseMd(md))).toBe(md);
  });
});

describe("editor HTML", () => {
  it("escapes text and only links http(s)/mailto", () => {
    expect(toHtml(parseMd('<b>x</b> & "y" [bad](javascript:alert(1)) [ok](https://ok.example)')))
      .toBe('<p>&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot; [bad](javascript:alert(1)) <a href="https://ok.example">ok</a></p>');
  });

  it("renders every block kind", () => {
    expect(toHtml(parseJira("h2. T\n\n* a\n** b\n\n{code:js}\nx<1\n{code}\n\n||h|\n|c|\n\n----")))
      .toBe("<h2>T</h2><ul><li>a<ul><li>b</li></ul></li></ul><pre data-lang=\"js\">x&lt;1</pre><table><tbody><tr><th>h</th></tr><tr><td>c</td></tr></tbody></table><hr>");
    expect(toHtml([])).toBe("<p><br></p>");
  });
});

// A tiny stand-in for the DOM (the tests run without a browser).
type Attrs = Record<string, string> & { style?: string };
function el(tag: string, attrs: Attrs | null, ...children: (DomLike | string)[]): DomLike {
  const childNodes = children.map((c) => (typeof c === "string" ? text(c) : c));
  const style: Record<string, string> = {};
  for (const decl of (attrs?.style ?? "").split(";")) {
    const [k, v] = decl.split(":").map((s) => s?.trim());
    if (k && v) style[k.replace(/-(\w)/g, (_, ch: string) => ch.toUpperCase())] = v;
  }
  return {
    nodeType: 1, nodeName: tag.toUpperCase(), childNodes,
    get textContent() { return childNodes.map((c) => c.textContent).join(""); },
    getAttribute: (n: string) => attrs?.[n] ?? null,
    style,
  };
}
const text = (v: string): DomLike => ({ nodeType: 3, nodeName: "#text", textContent: v, childNodes: [] });

describe("editor DOM → blocks", () => {
  it("reads what the editor produces (Chrome: text at the root, <div> lines, trailing <br>)", () => {
    const root = el("div", null,
      "First line ",
      el("div", null, "Second ", el("b", null, "bold"), " and ", el("i", null, "it"), el("br", null)),
      el("div", null, el("br", null)),
      el("h2", null, "Heading"),
      el("ul", null, el("li", null, "a"), el("ul", null, el("li", null, "nested")), el("li", null, el("a", { href: "https://x.example" }, "link"))),
      el("pre", { "data-lang": "sh" }, "echo  hi\n"),
      el("blockquote", null, el("p", null, "q")),
      el("table", null, el("tbody", null, el("tr", null, el("th", null, "H")), el("tr", null, el("td", null, el("p", null, "x"), el("p", null, "y"))))),
    );
    expect(toJira(domToBlocks(root))).toBe([
      "First line", "", "Second *bold* and _it_", "", "h2. Heading", "",
      "* a", "** nested", "* [link|https://x.example]", "",
      "{code:sh}", "echo  hi", "{code}", "", "bq. q", "", "||H||", "|x \\\\ y|",
    ].join("\n"));
  });

  it("pasted HTML: styled spans, Google Docs' wrapper, unsafe links and scripts", () => {
    const root = el("body", null,
      el("b", { style: "font-weight:normal", id: "docs-internal-guid-1" },
        el("p", null, el("span", { style: "font-weight:700" }, "Bold"), " ", el("span", { style: "font-style:italic" }, "it")),
        el("p", null, el("a", { href: "javascript:alert(1)" }, "click"), el("script", null, "alert(1)")),
      ),
    );
    expect(toJira(domToBlocks(root))).toBe("*Bold* _it_\n\nclick");
  });
});

describe("looksLikeMarkdown", () => {
  it("tells Markdown from plain text", () => {
    expect(looksLikeMarkdown("## Heading")).toBe(true);
    expect(looksLikeMarkdown("- item")).toBe(true);
    expect(looksLikeMarkdown("use **this**")).toBe(true);
    expect(looksLikeMarkdown("just a sentence, nothing else.")).toBe(false);
  });
});
