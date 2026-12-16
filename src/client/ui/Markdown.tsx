/**
 * Markdown rendering for help pages and skill previews.
 *
 * `markdown-it` runs with raw HTML disabled so skill files authored on disk
 * cannot inject markup into the Harness UI. Headings get deterministic,
 * instance-scoped ids so the table of contents can jump to them without
 * colliding with other mounted panels.
 */
import React from 'react'
import MarkdownIt, { type Token } from 'markdown-it'

/** One heading in the document outline. */
export interface MarkdownHeading {
  id: string
  text: string
  level: number
}

/** Rendered document plus its heading outline. */
export interface RenderedMarkdown {
  html: string
  headings: MarkdownHeading[]
}

const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false,
  typographer: false,
})

const defaultLinkOpen =
  markdown.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))

// External links open in a new tab; in-page links stay in place.
markdown.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  if (token === undefined) return defaultLinkOpen(tokens, idx, options, env, self)
  const href = String(token.attrGet('href') ?? '')
  if (/^(https?:)?\/\//i.test(href) || /^mailto:/i.test(href)) {
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
  }
  return defaultLinkOpen(tokens, idx, options, env, self)
}

// Tables scroll horizontally inside their own wrapper on narrow screens
// instead of crushing columns or widening the whole panel.
markdown.renderer.rules.table_open = () => '<div class="tm-mdTableWrap"><table>\n'
markdown.renderer.rules.table_close = () => '</table></div>\n'

/** Plain text carried by an inline heading token. */
function inlineText(token: Token | undefined): string {
  if (token === undefined || token.type !== 'inline') return ''
  if (token.children === null) return token.content.trim()
  const parts: string[] = []
  for (const child of token.children) {
    if (child.type === 'text' || child.type === 'code_inline' || child.type === 'image') parts.push(child.content)
    else if (child.type === 'softbreak' || child.type === 'hardbreak') parts.push(' ')
  }
  return parts.join('').trim()
}

/** Build a URL-safe, unicode-preserving anchor from heading text. */
function slugOf(text: string): string {
  const slug = text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return slug === '' ? 'section' : slug
}

/** Drop a leading YAML frontmatter block so it does not parse as a setext heading. */
function stripFrontmatter(source: string): string {
  const match = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(source)
  return match === null ? source : source.slice(match[0].length)
}

/** Parse and render Markdown, assigning unique heading ids under `prefix`. */
export function renderMarkdown(source: string, prefix: string): RenderedMarkdown {
  const tokens = markdown.parse(stripFrontmatter(source), {})
  const headings: MarkdownHeading[] = []
  const used = new Map<string, number>()
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token?.type !== 'heading_open') continue
    const text = inlineText(tokens[index + 1]) || `Section ${String(headings.length + 1)}`
    const base = slugOf(text)
    const count = used.get(base) ?? 0
    used.set(base, count + 1)
    const id = `${prefix}-${base}${count === 0 ? '' : `-${String(count + 1)}`}`
    token.attrSet('id', id)
    const level = Number.parseInt(token.tag.slice(1), 10)
    const safeLevel = Number.isNaN(level) ? 1 : level
    if (safeLevel <= 4) headings.push({ id, text, level: safeLevel })
  }
  return { html: markdown.renderer.render(tokens, markdown.options, {}), headings }
}

/** Props for the shared Markdown view. */
export interface MarkdownViewProps {
  source: string
  /** Localized label for the outline nav. */
  tocLabel: string
  /** `side` renders an outline when the document has headings; `none` skips it. */
  toc?: 'side' | 'none'
  className?: string
}

/**
 * Render one Markdown document and its heading navigation. The outline is a
 * sticky sidebar on wide surfaces and a horizontal chip strip on narrow ones.
 */
export function MarkdownView({ source, tocLabel, toc = 'side', className }: MarkdownViewProps): React.JSX.Element {
  const rawId = React.useId()
  const prefix = `md-${rawId.replace(/[^a-zA-Z0-9_-]/g, '-')}`
  const rendered = React.useMemo(() => renderMarkdown(source, prefix), [source, prefix])
  const rootRef = React.useRef<HTMLDivElement>(null)

  const jump = (id: string): void => {
    const target = document.getElementById(id)
    if (target === null) return
    const reduce =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }

  const showToc = toc === 'side' && rendered.headings.length > 0
  return (
    <div
      ref={rootRef}
      className={['tm-mdLayout', showToc ? 'tm-mdLayout--toc' : '', className].filter(Boolean).join(' ')}
    >
      {showToc ? (
        <nav className="tm-mdToc" aria-label={tocLabel}>
          <p className="tm-mdTocTitle">{tocLabel}</p>
          <div className="tm-mdTocList">
            {rendered.headings.map((heading) => (
              <button
                key={heading.id}
                type="button"
                className="tm-mdTocItem"
                data-level={heading.level}
                title={heading.text}
                onClick={() => jump(heading.id)}
              >
                {heading.text}
              </button>
            ))}
          </div>
        </nav>
      ) : null}
      <article className="tm-markdown" dangerouslySetInnerHTML={{ __html: rendered.html }} />
    </div>
  )
}
