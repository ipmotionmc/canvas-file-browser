/** A map that makes an entry when it is first asked for. The editor compiled every effect and transition on opening. */
export class Lazy<V> extends Map<string, V> {
  private closed = false
  constructor(private make: (id: string) => V | undefined, private known: (id: string) => boolean) { super() }
  get(id: string) {
    if (!super.has(id) && !this.closed && this.known(id)) { const value = this.make(id); if (value !== undefined) super.set(id, value) }
    return super.get(id)
  }
  has(id: string) { return super.has(id) || (!this.closed && this.known(id)) }
  clear() { this.closed = true; super.clear() }
  /** Another one that takes from this one, so clearing it leaves this one as it is. */
  fork(): Lazy<V> { return new Lazy((id) => this.get(id), (id) => this.has(id)) }
}
/** Runs a method that stores what it made in maps of its object, and hands those over instead. */
export function caught<T extends object>(run: (self: any) => void, self: object, names: (keyof T & string)[]): T {
  const made: any = {}
  run({ ...self, ...Object.fromEntries(names.map((name) => [name, { set: (_: string, value: unknown) => { made[name] = value } }])) })
  return made
}
