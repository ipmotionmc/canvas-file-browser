// Validate and index the timeline away from the UI process.
window.run = project => {
  if (!project || !Array.isArray(project.clips) || !project.clips.length || project.clips.length > 1000)
    throw Error('A timeline needs 1–1000 clips.')
  let duration = 0
  const offsets = project.clips.map((clip, index) => {
    if (!clip || typeof clip.source !== 'string' || !clip.source ||
        !Number.isFinite(clip.in) || !Number.isFinite(clip.out) || clip.in < 0 ||
        clip.out <= clip.in || clip.out > 86400) throw Error('Check source and trim points for clip ' + (index + 1))
    const offset = duration
    duration += clip.out - clip.in
    return offset
  })
  return { offsets, duration }
}
