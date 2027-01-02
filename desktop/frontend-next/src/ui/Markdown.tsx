import { createElement, isValidElement, memo, useEffect, useMemo, useRef, useState, type JSX, type ReactNode, type MouseEvent, type KeyboardEvent } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import { t } from "../i18n";
import { CodeBlock } from "./CodeBlock";
import { MermaidDiagram } from "./MermaidDiagram";
import { SvgDiagram } from "./SvgDiagram";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { remarkCodeSpanLink, remarkTrimAutolink } from "./autolink";
import { OUTSIDE_IMAGE, remarkFileLinks, remarkLocalImages } from "./filelinks";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { useRevealed } from "./reveal";

// Model output is untrusted markup, so raw HTML is parsed and then cut back to
// an allowlist. These four tags carry meaning no markdown syntax expresses;
// nothing that can navigate, load, or script survives the filter. Subscript and
// superscript ride here rather than on a shorthand plugin: Pandoc's ~2~ collides
// with GFM's ~~strikethrough~~, and one mechanism beats two that fight.
const schema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "mark", "sub", "sup", "kbd"],
  attributes: {
    ...defaultSchema.attributes,
    // KaTeX marks its output with classes; sanitizing runs before it, so the
    // math wrappers remark-math emits have to survive to be rendered.
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "className"],
  },
};

// A single tilde is how "500~1000" writes a range; read as strikethrough, two
// ranges on one line strike out everything between them. Only ~~ strikes.
const BASE_REMARK = [[remarkGfm, { singleTilde: false }], remarkMath, remarkTrimAutolink, remarkCodeSpanLink];
// Order is load-bearing: raw parses HTML into nodes, sanitize prunes them, and
// katex renders afterwards so its generated markup is not pruned in turn.
const BASE_REHYPE = [rehypeRaw, [rehypeSanitize, schema]];

// KaTeX and its fonts are about half the bundle, and most coding sessions never
// produce a formula, so it is fetched the first time one appears. No lookbehind
// — older WebKit treats it as a syntax error and takes the whole page down.
const MATH = /\$\$[\s\S]+?\$\$|\$[^\n$]+\$/;
const EMOJI = /:[a-zA-Z0-9_+-]+:/;
// Only a fence that named its language. rehype-highlight's own detection stays
// off: guessing a grammar paints prose as code.
const FENCED = /^```[a-zA-Z]/m;

// Models reach for LaTeX's own delimiters as readily as for dollars, and
// remark-math reads only dollars. Rewriting them keeps one parser instead of
// two. Code is split out first: a \[ inside a fence is text, not an equation.
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/g;
// remark-math reads a $$…$$ that shares its line as inline math, and KaTeX
// refuses \tag outside display mode, so a formula that owns its line becomes a block.
const ALONE = /^[ \t]*\$\$([^$\n]+)\$\$[ \t]*$/gm;

function normalizeMath(md: string) {
  if (!md.includes("\\[") && !md.includes("\\(") && !md.includes("$$")) return md;
  return md
    .split(CODE)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => `\n\n$$\n${m.trim()}\n$$\n\n`)
            .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => `$${m}$`)
            .replace(ALONE, (_, m) => `$$\n${m.trim()}\n$$`),
    )
    .join("");
}

type Plugin = unknown;
type Slot = { plugin: Plugin | null; loading: Promise<void> | null; load: () => Promise<Plugin> };

const KATEX: Slot = {
  plugin: null,
  loading: null,
  // Red source text beats an exception: the message stays readable and the
  // render cannot take the window down with it.
  load: () =>
    Promise.all([import("rehype-katex"), import("katex/dist/katex.min.css")]).then(
      ([mod]) => [mod.default, { throwOnError: false }] as Plugin,
    ),
};
/** Classes, not inline colours: a highlighter writing its own hex values would
 *  leave the token system and stop following the theme. */
const HLJS: Slot = { plugin: null, loading: null, load: () => import("rehype-highlight").then((m) => m.default) };
const EMOJIS: Slot = { plugin: null, loading: null, load: () => import("remark-gemoji").then((m) => m.default) };

/** Fetched the first time the text calls for one. Every read of a slot goes
 *  through a thunk because a plugin is a function: useState takes one as a lazy
 *  initializer, and what it would store is the attacher's transformer — which
 *  unified then calls as an attacher, handing it no tree at all. */
function usePlugin(needed: boolean, slot: Slot): Plugin | null {
  const [plugin, setPlugin] = useState<Plugin | null>(() => slot.plugin);
  useEffect(() => {
    if (!needed || slot.plugin) return;
    let alive = true;
    // A failed chunk leaves the source text, which still reads.
    slot.loading ??= slot.load().then((p) => {
      slot.plugin = p;
    });
    void slot.loading.then(() => alive && setPlugin(() => slot.plugin)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [needed, slot]);
  return plugin;
}

// Streaming text arrives mid-token, so an unterminated fence would flip the
// whole tail into a code block for as long as it stays open. Close it for the
// render only; the source string is untouched.
function balanceFences(md: string) {
  if (!md.includes("```")) return md;
  const fences = md.match(/^```/gm)?.length ?? 0;
  return fences % 2 === 0 ? md : md + "\n```";
}

// A blank line ends a block, but not every one of them is safe to cut at: a
// list, a quote and an indented continuation all carry across one, so slicing
// there would render two lists where the author wrote one.
const CONTINUES = /^(\s|[-*+] |\d+[.)] |>)/;

export interface CutCursor {
  text: string;
  scanned: number;
  cuts: number[];
  cand: number;
  open: boolean;
}

// Nothing before a safe blank line can change as more text arrives, so each
// span between two of them is parsed once and then held. Scanning only the
// newly completed lines past the last newline keeps streaming O(delta) per frame.
export function advanceCuts(md: string, cur: CutCursor): number[] {
  if (!md.startsWith(cur.text)) {
    cur.text = "";
    cur.scanned = 0;
    cur.cuts = [];
    cur.cand = -1;
    cur.open = false;
  }
  let pos = cur.scanned;
  let nl = md.indexOf("\n", pos);
  while (nl !== -1) {
    const line = md.slice(pos, nl);
    const next = nl + 1;
    const fence = line.startsWith("```");
    if (!cur.open) {
      if (line.trim() === "") cur.cand = next;
      else if (cur.cand >= 0) {
        if (fence || !CONTINUES.test(line)) cur.cuts.push(cur.cand);
        cur.cand = -1;
      }
    }
    if (fence) cur.open = !cur.open;
    pos = next;
    nl = md.indexOf("\n", pos);
  }
  cur.scanned = pos;
  cur.text = md.slice(0, pos);
  if (pos < md.length && !cur.open && cur.cand >= 0) {
    const tail = md.slice(pos);
    if (tail.trim() !== "" && (tail.startsWith("```") || !CONTINUES.test(tail))) {
      return [...cur.cuts, cur.cand];
    }
  }
  return cur.cuts;
}

// Fences drawn as pictures rather than listed as code, keyed by lowercased info string.
const DIAGRAMS: Record<string, (props: { source: string; live?: boolean }) => JSX.Element> = { mermaid: MermaidDiagram, svg: SvgDiagram };

// The fence's own info string, as rehype leaves it on the <code>. Absent for an
// indented block, which is why the tag is conditional rather than defaulted to
// a guess at the language.
function langOf(node: ReactNode): string {
  if (!isValidElement(node)) return "";
  const cn = (node.props as { className?: string }).className ?? "";
  return /language-([\w.+#-]+)/.exec(cn)?.[1] ?? "";
}

// What gets copied is the source, so it is read back off the rendered tree
// rather than off the block's markdown — by here the fence markers and the
// info string are gone, and a balanced tail fence was never typed at all.
function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

/** File navigation for a workspace document or a conversation. */
export interface LocalRefs {
  file?(ref: import("../port/workspace").FileRef): () => void;
  /** An action for href, or null when it is not a file in the workspace. */
  link(href: string): (() => void) | null;
  /** Where to load src from, or null to leave it as written. */
  image(src: string): string | null;
  path?(href: string): string | null;
  /** What a bare path in text may become a link to: the workspace's own file or one in a granted folder. */
  linkable?(href: string): string | null;
  /** The same for a local picture in a folder the user granted, spelled as GRANTED/<n>/<path>. */
  granted?(src: string): string | null;
  title?(href: string): string;
  menu?(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, href: string): void;
}

// Each block takes its direction from its own first strong character, so a
// Persian or Arabic paragraph reads right to left beside an English one. Code
// keeps the document's direction: pre is not in this list.
function directed<T extends "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "ul" | "ol" | "blockquote" | "td" | "th">(tag: T) {
  return function Directed({ node: _node, ...props }: JSX.IntrinsicElements[T] & ExtraProps) {
    return createElement(tag, { ...props, dir: "auto" });
  };
}

const DIRECTED: Components = {
  p: directed("p"),
  h1: directed("h1"),
  h2: directed("h2"),
  h3: directed("h3"),
  h4: directed("h4"),
  h5: directed("h5"),
  h6: directed("h6"),
  ul: directed("ul"),
  ol: directed("ol"),
  blockquote: directed("blockquote"),
  td: directed("td"),
  th: directed("th"),
};

// live is the tail of a message still arriving; tail alone is only the last
// block, which a settled message has too.
const Block = memo(function Block({ src, math, emoji, code, tail, live, local, images }: { src: string; math: Plugin | null; emoji: Plugin | null; code: Plugin | null; tail?: boolean; live?: boolean; local?: LocalRefs; images: boolean }) {
  // Inside the memo, so a settled block normalises once instead of per chunk.
  const body = normalizeMath(tail ? balanceFences(src) : src);
  // A new component identity remounts what it rendered, so a plugin arriving late must not
  // replace these: a diagram would lose its zoom, its Preview/Source choice and its viewer.
  const components = useMemo<Components>(() => ({
        ...DIRECTED,
        // Every link here comes from model output; a webview navigating away
        // would replace the app with the page.
        a: ({ children, href }) => {
          const open = local && href ? local.link(href) : null;
          if (open) {
            return (
              <a
                href={href}
                title={local?.title?.(href!)}
                data-action-click="workbench.file" data-target={local?.path?.(href!) ?? href}
                data-action-contextmenu={local?.menu ? "workbench.menu" : undefined}
                data-action-keydown={local?.menu ? "workbench.menu" : undefined}
                onContextMenu={(e) => local?.menu?.(e, href!)}
                onKeyDown={(e) => {
                  if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
                  local?.menu?.(e, href!);
                }}
                onClick={(e) => {
                  e.preventDefault();
                  open();
                }}
              >
                {children}
              </a>
            );
          }
          // An anchor alone points into a document this view does not number
          // headings for; followed as a link it would reload the window.
          if (local && href?.startsWith("#")) return <a>{children}</a>;
          return (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          );
        },
        img: ({ src, alt, title }) => {
          const at = local && typeof src === "string" ? local.image(src) : null;
          if (images && src === OUTSIDE_IMAGE) {
            return <span className="md-noimg md-outside-image" title={t("chat.this_picture_is_outside_the")}>{alt}</span>;
          }
          if (images && !at && typeof src !== "string") return <span className="md-noimg">{alt}</span>;
          return images ? (
            <img src={at || (src as string | undefined)} alt={alt} title={title} />
          ) : (
            <span className="md-noimg">{alt}</span>
          );
        },
        pre: ({ children }) => {
          const lang = langOf(children);
          const Diagram = DIAGRAMS[lang.toLowerCase()];
          return Diagram ? (
            <Diagram source={textOf(children)} live={live} />
          ) : (
            <CodeBlock lang={lang} source={textOf(children)} live={live}>{children}</CodeBlock>
          );
        },
        table: ({ children }) => (
          <div className="md-tw">
            <table>{children}</table>
          </div>
        ),
  }), [local, images, live]);
  return (
    <ReactMarkdown
      remarkPlugins={([...BASE_REMARK, [remarkFileLinks, local?.linkable ?? local?.path], [remarkLocalImages, local?.path, local?.granted], ...(emoji ? [emoji] : [])]) as never}
      rehypePlugins={([...BASE_REHYPE, math, code].filter(Boolean)) as never}
      components={components}
    >
      {body}
    </ReactMarkdown>
  );
});

/** images=false is for text nobody in the conversation wrote: a picture
 *  address in it is a request the reader never chose to make. */
export function Markdown({ text, streaming, local, images = true }: { text: string; streaming?: boolean; local?: LocalRefs; images?: boolean }) {
  const shown = useRevealed(text, streaming);
  const math = usePlugin(Boolean(KATEX.plugin) || MATH.test(text), KATEX);
  const emoji = usePlugin(Boolean(EMOJIS.plugin) || EMOJI.test(text), EMOJIS);
  const code = usePlugin(Boolean(HLJS.plugin) || FENCED.test(text), HLJS);
  const cutCursor = useRef<CutCursor>({ text: "", scanned: 0, cuts: [], cand: -1, open: false });
  // Only a streamed message is split. Once it settles it parses whole again, so
  // nothing left in the transcript stands as a pile of separate documents.
  const cuts = streaming ? advanceCuts(shown, cutCursor.current) : [];
  const parts: string[] = [];
  let at = 0;
  for (const c of cuts) {
    parts.push(shown.slice(at, c));
    at = c;
  }
  return (
    // Same rule the answer's own copy follows: while it is still arriving,
    // handing a listing over would hand over something that was never said.
    <div className="md" data-live={streaming ? "" : undefined}>
      {parts.map((p, i) => (
        <Block key={i} src={p} math={math} emoji={emoji} code={code} local={local} images={images} />
      ))}
      <Block src={shown.slice(at)} math={math} emoji={emoji} code={streaming ? null : code} local={local} images={images} tail live={streaming} />
      {streaming && <span className="caret" />}
    </div>
  );
}
