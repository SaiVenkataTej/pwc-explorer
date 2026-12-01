import { describe, expect, it } from 'vitest'
import { toSimpleWords, tokenizeSafeMarkdown, validateExternalHttpsUrl } from './safeMarkdown'

describe('safeMarkdown XSS and protocol defenses', () => {
  it('blocks javascript: and data: links cleanly as plain text', () => {
    const tokens = tokenizeSafeMarkdown(
      'See [evil](javascript:alert(1)) and [xss](data:text/html,<script>alert(1)</script>) and [http](http://insecure.example.com)',
    )
    expect(tokens.every((t) => t.type !== 'external')).toBe(true)
    expect(tokens.map((t) => ('text' in t ? t.text : t.label)).join('')).toContain('evil')
  })

  it('allows validated internal /methods/ and /tasks/ routes only with safe slugs', () => {
    const tokens = tokenizeSafeMarkdown(
      'Uses [Adam](/methods/adam) for [ASR](/tasks/automatic-speech-recognition) and rejects [bad](/methods/../../etc/passwd).',
    )
    expect(tokens.some((t) => t.type === 'method' && t.slug === 'adam')).toBe(true)
    expect(
      tokens.some((t) => t.type === 'task' && t.slug === 'automatic-speech-recognition'),
    ).toBe(true)
    expect(tokens.some((t) => t.type === 'method' && t.slug.includes('..'))).toBe(false)
  })

  it('allows relative /paper/ paths and strict https URLs without credentials', () => {
    expect(validateExternalHttpsUrl('/paper/2304.14365')).toBe(
      'https://paperswithcode.co/paper/2304.14365',
    )
    expect(validateExternalHttpsUrl('https://user:pass@evil.example/')).toBeNull()
    expect(validateExternalHttpsUrl('https://arxiv.org/abs/1706.03762')).toBe(
      'https://arxiv.org/abs/1706.03762',
    )
  })

  it('produces clean plain-English summaries without raw markdown or mid-word cuts', () => {
    const raw =
      'A **1 x 1 Convolution** is a [convolution](/methods/convolution) for reducing channels. It maps pixels smoothly without extra spatial cost and also connects to [MLP](/methods/mlp'
    const simple = toSimpleWords(raw)
    expect(simple).not.toContain('**')
    expect(simple).not.toContain('/methods/')
    expect(simple).toBe('A 1 x 1 Convolution is a convolution for reducing channels.')
  })
})
