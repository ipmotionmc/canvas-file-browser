import fs from 'node:fs/promises'
import { join } from 'node:path'

const read = async (files) => { try { return JSON.parse(await fs.readFile(join(files, 'days.json'), 'utf8')) } catch { return [] } }
const next = (days) => days.filter((d) => new Date(d.at).getTime() > Date.now()).sort((a, b) => a.at.localeCompare(b.at))[0] ?? null

export default {
  /** Keeps looking while no page is open, and leaves a note for the next one. */
  async start({ files, emit, signal }) {
    const look = async () => {
      const day = next(await read(files))
      emit('next', day)
      if (day && new Date(day.at).getTime() - Date.now() < 3_600_000) console.log('一小时内集合：' + day.place)
    }
    const timer = setInterval(look, 30_000)
    signal.addEventListener('abort', () => clearInterval(timer))
    await look()
  },
  methods: { next: async (_, { files }) => next(await read(files)) },
}
