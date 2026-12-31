/** What a recording says, as the generation service returns it. Times are in milliseconds; a word carries the punctuation after it. */
export interface TranscriptWord { begin: number; end: number; text: string }
export interface TranscriptSentence extends TranscriptWord { speaker?: number; words: TranscriptWord[] }
export interface Transcript {
  sentences: TranscriptSentence[]
  /** How long somebody speaks, which is what is paid for. */
  speechSeconds: number
}
/** Where a finished transcript is, relative to the project. */
export interface TranscriptFiles { transcript: string; subtitles: string; speechSeconds: number; speakers: number }

/** A subtitle line: about 20 Chinese characters, or twice as many letters. */
const line = 20
const width = (text: string) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 0x2e80 ? .5 : 1), 0)
const stop = /[。！？!?；;….]["'”’）)]*\s*$/, pause = /[，,、：:]\s*$/

export const speakersIn = (transcript: Transcript) => [...new Set(transcript.sentences.flatMap(s => s.speaker ?? []))]

/** Sentences run for up to half a minute. On screen they are cut where the speaker pauses, else before a line gets too long. */
export function cues({ sentences }: Transcript): TranscriptWord[] {
  const out: TranscriptWord[] = []
  for (const sentence of sentences) {
    let open: TranscriptWord | undefined
    const close = () => {
      // Subtitles leave out the comma or full stop a line ends with.
      const text = open?.text.trim().replace(/[，。、；：]+$/, '')
      if (open && text) out.push({ ...open, text })
      open = undefined
    }
    for (const word of sentence.words.length ? sentence.words : [sentence]) {
      if (open && width(open.text + word.text.trim()) > line) close()
      open = open ? { begin: open.begin, end: word.end, text: open.text + word.text } : { begin: word.begin, end: word.end, text: word.text }
      if (stop.test(open.text) || (pause.test(open.text) && width(open.text) >= 8)) close()
    }
    close()
  }
  return out
}

const two = (n: number) => String(n).padStart(2, '0')
function srtTime(ms: number) {
  const s = Math.floor(ms / 1000)
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)},${String(Math.floor(ms % 1000)).padStart(3, '0')}`
}
export const srt = (transcript: Transcript) =>
  cues(transcript).map((cue, i) => `${i + 1}\n${srtTime(cue.begin)} --> ${srtTime(cue.end)}\n${cue.text}\n`).join('\n')

function clock(ms: number) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600)
  return (h ? h + ':' + two(Math.floor(s / 60) % 60) : String(Math.floor(s / 60))) + ':' + two(s % 60)
}

/** The text to read and edit. With several speakers every turn says whose it is and when it starts. */
export function manuscript(title: string, transcript: Transcript) {
  const named = speakersIn(transcript).length > 1
  const paragraphs: { begin: number; end: number; speaker?: number; text: string }[] = []
  for (const { begin, end, speaker, text } of transcript.sentences) {
    const said = text.trim(), last = paragraphs.at(-1)
    if (!said) continue
    const turn = named && last?.speaker !== speaker
    if (!last || turn || width(last.text) > 200 || (begin - last.end > 1500 && width(last.text) > 60)) paragraphs.push({ begin, end, speaker, text: said })
    else {
      // Chinese runs on; other writing needs its space.
      last.text += (/[\x21-\x7e]$/.test(last.text) && /^[\x21-\x7e]/.test(said) ? ' ' : '') + said
      last.end = end
    }
  }
  const body = paragraphs.map((p, i) => (named && paragraphs[i - 1]?.speaker !== p.speaker ? `说话人 ${(p.speaker ?? 0) + 1} · ${clock(p.begin)}\n\n` : '') + p.text)
  return ['# ' + title, ...body].join('\n\n') + '\n'
}
