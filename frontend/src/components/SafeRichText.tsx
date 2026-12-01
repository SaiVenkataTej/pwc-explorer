import { tokenizeSafeMarkdown } from '../lib/safeMarkdown'
import type { SelectedEntity } from '../types/api'

interface SafeRichTextProps {
  text: string
  onNavigate: (entity: SelectedEntity) => void
}

export function SafeRichText({ text, onNavigate }: SafeRichTextProps) {
  const tokens = tokenizeSafeMarkdown(text)
  if (tokens.length === 0) {
    return <span className="text-[var(--text-muted)] italic">No description available yet.</span>
  }

  return (
    <span className="leading-relaxed text-[var(--text-secondary)]">
      {tokens.map((tok, idx) => {
        switch (tok.type) {
          case 'text':
            return <span key={idx}>{tok.text}</span>
          case 'bold':
            return (
              <strong key={idx} className="font-semibold text-[var(--text-primary)]">
                {tok.text}
              </strong>
            )
          case 'method':
            return (
              <button
                key={idx}
                type="button"
                onClick={() => onNavigate({ kind: 'method', id: tok.slug })}
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--accent-rose) 15%, transparent)',
                  color: 'var(--accent-rose)',
                  borderColor: 'color-mix(in srgb, var(--accent-rose) 35%, transparent)',
                }}
                className="inline-flex items-center rounded border px-1.5 py-0.5 text-xs font-medium transition hover:opacity-80 cursor-pointer"
              >
                {tok.label}
              </button>
            )
          case 'task':
            return (
              <button
                key={idx}
                type="button"
                onClick={() => onNavigate({ kind: 'task', id: tok.slug })}
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--accent-primary) 15%, transparent)',
                  color: 'var(--accent-primary)',
                  borderColor: 'color-mix(in srgb, var(--accent-primary) 35%, transparent)',
                }}
                className="inline-flex items-center rounded border px-1.5 py-0.5 text-xs font-medium transition hover:opacity-80 cursor-pointer"
              >
                {tok.label}
              </button>
            )
          case 'external':
            return (
              <a
                key={idx}
                href={tok.url}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: 'var(--accent-primary)' }}
                className="underline underline-offset-2 hover:opacity-80"
              >
                {tok.label}
              </a>
            )
        }
      })}
    </span>
  )
}
