import { GFM, parser } from '@lezer/markdown'
import type { SyntaxNode } from '@lezer/common'

export const markdown = parser.configure(GFM)

// Lezer only emits TableCell for non-empty values. Keep the gaps, including
// empty first/last fields, without splitting escaped pipes inside a cell.
export function tableCells(row: SyntaxNode): (SyntaxNode | null)[] {
  const cells: (SyntaxNode | null)[] = []
  let value: SyntaxNode | null = null
  for (let node = row.firstChild; node; node = node.nextSibling) {
    if (node.name === 'TableCell') value = node
    if (node.name === 'TableDelimiter' && node.from !== row.from) {
      cells.push(value)
      value = null
    }
  }
  if (value) cells.push(value)
  return cells
}

export function answerPreview(text?: string) {
  if (!text) return
  return text
    .slice(0, 320)
    .replace(/^\s*(?:#{1,6}|[-*+>])\s+/gm, '')
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*|__|~~|`+/g, '')
    .replace(/(?:^|\n)\s*\|?[:| -]+\|\s*(?=\n|$)/g, ' ')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/\s+/g, ' ')
    .replace(/^\s*·\s*|\s*·\s*$/g, '')
    .trim()
}
