import { Fragment, memo, type ReactNode } from 'react'
import { markdown, tableCells } from './markdown'
import type { SyntaxNode } from '@lezer/common'

type Props = { text: string; plain?: (text: string) => ReactNode; inlineFile?: (label: string) => ReactNode; fileLink?: (label: string, url: string) => ReactNode; image?: (label: string, url: string) => ReactNode }

/** Render an allowlist of syntax as React elements. HTML, embedded images and
 * arbitrary URLs stay inert. Only the host can activate a workspace link or picture. */
export const AgentMarkdown = memo(function AgentMarkdown({ text, plain = t => t, fileLink, inlineFile, image }: Props) {
  const raw = (node: SyntaxNode) => text.slice(node.from, node.to)
  function children(parent: SyntaxNode, inline = false, depth = 0) {
    const pieces: ReactNode[] = []
    let offset = parent.from
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (inline && node.from > offset) pieces.push(plain(text.slice(offset, node.from)))
      pieces.push(<Fragment key={node.from}>{render(node, depth + 1)}</Fragment>)
      offset = node.to
    }
    if (inline && offset < parent.to) pieces.push(plain(text.slice(offset, parent.to)))
    return pieces
  }
  function render(node: SyntaxNode, depth: number): ReactNode {
    if (depth > 40) return raw(node)
    const inline = () => children(node, true, depth)
    const blocks = () => children(node, false, depth)
    switch (node.name) {
      case 'HeaderMark':
      case 'QuoteMark':
      case 'ListMark':
      case 'EmphasisMark':
      case 'StrikethroughMark':
      case 'TableDelimiter':
      case 'CodeMark':
        return null
      case 'Paragraph':
        return <p>{inline()}</p>
      case 'ATXHeading1':
      case 'ATXHeading2':
      case 'SetextHeading1':
        return <h3>{inline()}</h3>
      case 'ATXHeading3':
      case 'ATXHeading4':
      case 'ATXHeading5':
      case 'ATXHeading6':
      case 'SetextHeading2':
        return <h4>{inline()}</h4>
      case 'OrderedList':
        return <ol start={parseInt(raw(node), 10) || 1}>{blocks()}</ol>
      case 'BulletList':
        return <ul>{blocks()}</ul>
      case 'ListItem':
        return <li>{blocks()}</li>
      case 'Blockquote':
        return <blockquote>{blocks()}</blockquote>
      case 'StrongEmphasis':
        return <strong>{inline()}</strong>
      case 'Emphasis':
        return <em>{inline()}</em>
      case 'Strikethrough':
        return <del>{inline()}</del>
      case 'InlineCode':
        return inlineFile?.(raw(node).replace(/^`+|`+$/g, '')) ?? <code>{inline()}</code>
      case 'Escape':
        return raw(node).slice(1)
      case 'HardBreak':
        return <br />
      case 'HorizontalRule':
        return <hr />
      case 'CodeBlock':
      case 'FencedCode':
        return (
          <pre>
            <code>{node.getChildren('CodeText').map(raw).join('\n')}</code>
          </pre>
        )
      case 'Link':
      case 'Image': {
        const url = node.getChild('URL')
        if (!url) return raw(node)
        const label = raw(node).match(/^!?\[([^\]]+)\]/)?.[1] ?? raw(url)
        return (node.name === 'Image' && image?.(label, raw(url))) || (fileLink?.(label, raw(url)) ?? label)
      }
      case 'Table': {
        const head = node.getChild('TableHeader')
        return (
          <div className="agent-md-table" tabIndex={0}>
            <table>
              {head && <thead>{render(head, depth + 1)}</thead>}
              <tbody>
                {node.getChildren('TableRow').map((row) => (
                  <Fragment key={row.from}>{render(row, depth + 1)}</Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )
      }
      case 'TableHeader':
      case 'TableRow': {
        const Cell = node.name === 'TableHeader' ? 'th' : 'td'
        return (
          <tr>
            {tableCells(node).map((c, index) => (
              <Cell key={index}>{c && children(c, true, depth + 1)}</Cell>
            ))}
          </tr>
        )
      }
      default:
        return raw(node)
    }
  }
  return <div className="agent-message-text agent-md">{children(markdown.parse(text).topNode)}</div>
})
