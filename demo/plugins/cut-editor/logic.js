// Validate and index the timeline away from the UI process.
const z = window.bohuZod
const schema = z.object({
  title: z.string().optional(),
  clips: z.array(z.object({
    source: z.string().min(1).max(2048).refine(s => s.split('/').every(part =>
      part && !part.startsWith('.') && !/[\\:\0]/.test(part))),
    in: z.number().nonnegative(), out: z.number().positive().max(86400),
  })).min(1).max(1000),
})
window.run = input => {
  const project = schema.parse(input)
  let duration = 0
  const offsets = project.clips.map((clip, index) => {
    if (clip.out <= clip.in) throw Error('Check source and trim points for clip ' + (index + 1))
    const offset = duration
    duration += clip.out - clip.in
    return offset
  })
  return { offsets, duration }
}
