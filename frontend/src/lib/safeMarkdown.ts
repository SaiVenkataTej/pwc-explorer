export type RichToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'method'; label: string; slug: string }
  | { type: 'task'; label: string; slug: string }
  | { type: 'external'; label: string; url: string }

const SLUG_RE = /^[a-zA-Z0-9_-]{1,80}$/
const PAPER_REL_RE = /^\/paper\/[a-zA-Z0-9._-]{1,80}$/
const TOKEN_RE = /\*\*([^*]{1,180})\*\*|\[([^\]]{1,160})\]\(([^)\s]{1,320})\)/g
const MD_LINK_PLAIN_RE = /\[([^\]]+)\]\([^)]+\)/g
const MD_MARKERS_RE = /\*\*|\*|`/g
const BOILERPLATE_RE = /\b(This page focuses on|Use this page|Related tasks include)\b.*$/i

export function validateExternalHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (PAPER_REL_RE.test(trimmed)) {
    return `https://paperswithcode.co${trimmed}`
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

export function toSimpleWords(raw: string | null | undefined, maxChars = 240): string {
  if (!raw) return ''
  let text = raw
    .replace(MD_LINK_PLAIN_RE, '$1')
    .replace(MD_MARKERS_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
  text = text.replace(BOILERPLATE_RE, '').trim()
  if (!text) return ''

  const parts = text.split(/(?<=[.!?])\s+/)
  const complete = parts.filter((p) => p.length > 0 && /[.!?]$/.test(p))
  if (complete.length > 0) {
    let chosen = complete[0]
    if (complete.length > 1 && chosen.length + 1 + complete[1].length <= maxChars) {
      chosen = `${chosen} ${complete[1]}`
    }
    if (chosen.length <= maxChars) return chosen
    const clipped = chosen.slice(0, maxChars).replace(/\s+\S*$/, '')
    return `${clipped}...`
  }

  if (text.length <= maxChars) return text
  const clipped = text.slice(0, maxChars).replace(/\s+\S*$/, '')
  return `${clipped}...`
}

export function tokenizeSafeMarkdown(input: string): RichToken[] {
  if (!input) return []
  const tokens: RichToken[] = []
  let lastIdx = 0

  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(input)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ type: 'text', text: input.slice(lastIdx, match.index) })
    }

    if (match[1] !== undefined) {
      tokens.push({ type: 'bold', text: match[1] })
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const label = match[2]
      const href = match[3]
      if (href.startsWith('/methods/')) {
        const slug = href.slice('/methods/'.length).replace(/\/+$/, '')
        if (SLUG_RE.test(slug)) {
          tokens.push({ type: 'method', label, slug })
        } else {
          tokens.push({ type: 'text', text: label })
        }
      } else if (href.startsWith('/tasks/')) {
        const slug = href.slice('/tasks/'.length).replace(/\/+$/, '')
        if (SLUG_RE.test(slug)) {
          tokens.push({ type: 'task', label, slug })
        } else {
          tokens.push({ type: 'text', text: label })
        }
      } else {
        const safeUrl = validateExternalHttpsUrl(href)
        if (safeUrl) {
          tokens.push({ type: 'external', label, url: safeUrl })
        } else {
          tokens.push({ type: 'text', text: label })
        }
      }
    }
    lastIdx = TOKEN_RE.lastIndex
  }

  if (lastIdx < input.length) {
    tokens.push({ type: 'text', text: input.slice(lastIdx) })
  }
  return tokens
}
