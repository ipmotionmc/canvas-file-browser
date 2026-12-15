import {
  EditorView,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  keymap,
} from '@codemirror/view'
import { EditorState, Compartment, type Extension } from '@codemirror/state'
import {
  syntaxHighlighting,
  defaultHighlightStyle,
  bracketMatching,
  LanguageDescription,
} from '@codemirror/language'
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { defaultKeymap } from '@codemirror/commands'
import { languages } from '@codemirror/language-data'

export const tabTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--night-body,#273549)', backgroundColor: 'var(--night-panel,#fff)' },
  '.cm-content': { paddingTop: '12px' },
  '.cm-gutters': {
    backgroundColor: 'var(--night-surface,#f8f9fa)',
    color: 'var(--night-muted,#8a95a7)',
    borderRight: '1px solid var(--edge)',
  },
  '.cm-scroller': { fontFamily: 'var(--font-mono, var(--mono, monospace))', lineHeight: '1.65' },
})

/** Shared by live workspace tabs and frozen replay versions. No filesystem dependency. */
export function readOnlyEditor(
  parent: HTMLElement,
  name: string,
  doc: string,
  close: () => void,
  style: Extension = tabTheme
) {
  const lang = new Compartment()
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        bracketMatching(),
        highlightSelectionMatches(),
        search({ top: true }),
        keymap.of([
          ...searchKeymap,
          {
            key: 'Escape',
            run: () => {
              close()
              return true
            },
          },
          ...defaultKeymap,
        ]),
        EditorState.readOnly.of(true),
        style,
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        lang.of([]),
      ],
    }),
  })
  const filename = name.replace(/\.[cm]js$/i, '.js').replace(/\.[cm]ts$/i, '.ts')
  LanguageDescription.matchFilename(languages, filename)
    ?.load()
    .then((support) => {
      if (view.dom.parentNode === parent) view.dispatch({ effects: lang.reconfigure(support) })
    })
    .catch(() => {})
  return view
}
