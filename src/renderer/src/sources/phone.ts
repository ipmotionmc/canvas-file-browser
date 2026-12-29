/** Photos and files chosen on the phone. Nothing chosen is an empty list. */
export function pickFiles(accept = '') {
  return new Promise<File[]>(done => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept, hidden: true })
    const end = (files: File[]) => { input.remove(); done(files) }
    input.onchange = () => end(Array.from(input.files ?? []))
    input.oncancel = () => end([])
    document.body.append(input)
    input.click()
  })
}
/** What an agent can look at. Leaving HEIC out makes an iPhone convert its photos. */
export const photoTypes = 'image/jpeg,image/png,image/webp,image/gif'

const send = (dir: string, file: File, progress: (share: number) => void) => new Promise<void>((done, fail) => {
  const request = new XMLHttpRequest()
  // Characters that Windows or the canvas cannot keep in a name.
  const name = file.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/^[.\s]+|\s+$/g, '').slice(-120) || 'photo.jpg'
  request.open('POST', '/api/upload?' + new URLSearchParams({ dir, name }))
  request.upload.onprogress = e => { if (e.lengthComputable) progress(e.loaded / e.total) }
  request.onload = () => {
    if (request.status === 200) return done()
    let reason = ''
    try { reason = JSON.parse(request.responseText).error } catch { /* No reason given. */ }
    fail(Error(reason || '上传失败'))
  }
  request.onerror = () => fail(Error('连接断开'))
  request.send(file)
})
/** One after the other, so a slow network finishes something. */
export async function uploadFromPhone(dir: string, files: File[], progress: (index: number, share: number) => void) {
  const failed: string[] = []
  for (const [i, file] of files.entries()) {
    progress(i + 1, 0)
    try { await send(dir, file, share => progress(i + 1, share)) }
    catch (error) { failed.push(file.name + ' ' + (error instanceof Error ? error.message : error)) }
  }
  if (failed.length) throw Error(failed.join('、'))
}
