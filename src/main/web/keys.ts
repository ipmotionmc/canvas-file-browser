const NAMED: Record<string, [code: number, key: string, text?: string]> = {
  enter: [13, 'Enter', '\r'], return: [13, 'Enter', '\r'], tab: [9, 'Tab'], escape: [27, 'Escape'], esc: [27, 'Escape'], space: [32, ' ', ' '],
  backspace: [8, 'Backspace'], delete: [46, 'Delete'], arrowup: [38, 'ArrowUp'], arrowdown: [40, 'ArrowDown'], arrowleft: [37, 'ArrowLeft'], arrowright: [39, 'ArrowRight'],
  up: [38, 'ArrowUp'], down: [40, 'ArrowDown'], left: [37, 'ArrowLeft'], right: [39, 'ArrowRight'],
  home: [36, 'Home'], end: [35, 'End'], pageup: [33, 'PageUp'], pagedown: [34, 'PageDown'],
}
const MODIFIERS: Record<string, number> = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, shift: 8 }
// macOS turns these into editing commands before the page sees them, so they must be named.
const COMMANDS: Record<string, string> = { a: 'selectAll', c: 'copy', x: 'cut', v: 'paste', z: 'undo' }

/** "Enter", "Shift+Tab" or "Mod+A" as one DevTools key event. Mod is ⌘ on a Mac and Ctrl elsewhere. */
export function keyEvent(keys: string, mac: boolean) {
  const parts = keys === '+' ? ['+'] : keys.split('+').map(part => part.trim())
  const last = parts.pop() ?? ''
  let modifiers = 0
  for (const part of parts) {
    const flag = part.toLowerCase() === 'mod' ? (mac ? 4 : 2) : MODIFIERS[part.toLowerCase()]
    if (!flag) throw Error('不认识的按键 ' + JSON.stringify(keys))
    modifiers |= flag
  }
  const command = modifiers & 6
  const named = NAMED[last.toLowerCase()]
  if (named) return { modifiers, windowsVirtualKeyCode: named[0], key: named[1], code: named[1] === ' ' ? 'Space' : named[1], text: command ? undefined : named[2] }
  const f = /^f(\d{1,2})$/i.exec(last)
  if (f && Number(f[1]) >= 1 && Number(f[1]) <= 12) return { modifiers, windowsVirtualKeyCode: 111 + Number(f[1]), key: 'F' + f[1], code: 'F' + f[1], text: undefined }
  if (Array.from(last).length !== 1) throw Error('不认识的按键 ' + JSON.stringify(keys))
  const letter = /[a-z]/i.test(last), key = letter ? (modifiers & 8 ? last.toUpperCase() : last.toLowerCase()) : last
  const editing = mac && modifiers === 4 ? COMMANDS[last.toLowerCase()] : undefined
  return {
    modifiers, key, windowsVirtualKeyCode: /[a-z0-9]/i.test(last) ? last.toUpperCase().charCodeAt(0) : 0,
    code: letter ? 'Key' + last.toUpperCase() : /\d/.test(last) ? 'Digit' + last : '',
    text: command ? undefined : key, ...(editing && { commands: [editing] }),
  }
}
