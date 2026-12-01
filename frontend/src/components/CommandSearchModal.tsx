import { useEffect, useRef, useState } from 'react'
import { FolderTree, Layers, Search, Sparkles, X } from 'lucide-react'
import { api } from '../lib/api'
import type { SearchResultItem, SelectedEntity } from '../types/api'

interface CommandSearchModalProps {
  open: boolean
  onClose: () => void
  onSelect: (entity: SelectedEntity) => void
}

export function CommandSearchModal({ open, onClose, onSelect }: CommandSearchModalProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResultItem[]>([])
  const [loading, setLoading] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setResults([])
    setActiveIndex(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    if (!trimmed) {
      setResults([])
      setLoading(false)
      return
    }

    const controller = new AbortController()
    setLoading(true)
    const debounce = window.setTimeout(async () => {
      try {
        const res = await api.search(trimmed, controller.signal)
        setResults(res.results)
        setActiveIndex(0)
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setResults([])
        }
      } finally {
        setLoading(false)
      }
    }, 150)

    return () => {
      window.clearTimeout(debounce)
      controller.abort()
    }
  }, [query, open])

  if (!open) return null

  const chooseItem = (item: SearchResultItem) => {
    onSelect({ kind: item.entity_type, id: item.entity_id })
    onClose()
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => (results.length ? (prev + 1) % results.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) =>
        results.length ? (prev - 1 + results.length) % results.length : 0,
      )
    } else if (e.key === 'Enter' && results[activeIndex]) {
      e.preventDefault()
      chooseItem(results[activeIndex])
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Global Research Search"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-20 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border app-surface-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search AI tasks, methods, or research areas (e.g. Transformer, GRPO, 3D Occupancy)..."
            className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {!query.trim() && (
            <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
              Type a keyword to jump across{' '}
              <span className="text-[var(--text-primary)]">Areas</span>,{' '}
              <span style={{ color: 'var(--accent-primary)' }}>Tasks</span>, and{' '}
              <span style={{ color: 'var(--accent-rose)' }}>Methods</span>. Use ↑↓ and Enter to
              select.
            </div>
          )}

          {query.trim() && loading && (
            <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
              Searching index...
            </div>
          )}

          {query.trim() && !loading && results.length === 0 && (
            <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
              No matching tasks, methods, or areas found.
            </div>
          )}

          {results.map((item, idx) => {
            const active = idx === activeIndex
            const Icon =
              item.entity_type === 'area'
                ? Layers
                : item.entity_type === 'task'
                  ? FolderTree
                  : Sparkles
            const badgeColor =
              item.entity_type === 'area'
                ? 'var(--accent-primary)'
                : item.entity_type === 'task'
                  ? 'var(--accent-secondary)'
                  : 'var(--accent-rose)'

            return (
              <button
                key={item.node_id}
                type="button"
                onClick={() => chooseItem(item)}
                onMouseEnter={() => setActiveIndex(idx)}
                style={
                  active
                    ? {
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-strong)',
                      }
                    : { borderColor: 'transparent' }
                }
                className="flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition hover:bg-white/5 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    style={{
                      color: badgeColor,
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-card)',
                    }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-[var(--text-primary)]">
                      {item.label}
                    </div>
                    <div className="truncate text-xs text-[var(--text-muted)]">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono text-xs text-[var(--text-muted)]">
                  {item.paper_count.toLocaleString()} papers
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
