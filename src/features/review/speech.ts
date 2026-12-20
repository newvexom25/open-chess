/** Turn SAN into a sentence a speech engine can read naturally instead of spelling notation. */
const PIECE_NAMES: Record<string, string> = {
  K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight',
}

function squareName(square: string): string {
  return square.length === 2 ? `square ${square[0].toUpperCase()} ${square[1]}` : square
}

export function speakableSan(san: string): string {
  const clean = san.trim().replace(/[!?]+$/, '')
  if (clean === 'O-O' || clean === '0-0') return 'castling kingside'
  if (clean === 'O-O-O' || clean === '0-0-0') return 'castling queenside'

  const match = /^([KQRBN])?([a-h]?[1-8]?)(x)?([a-h][1-8])(?:=([QRBN]))?([+#])?$/.exec(clean)
  if (!match) return san

  const [, pieceLetter, originHint, capture, destination, promotion, check] = match
  const piece = pieceLetter ? PIECE_NAMES[pieceLetter] : 'pawn'
  const origin = originHint
    ? originHint.length === 2 ? ` from ${squareName(originHint)}` : ` from file ${originHint.toUpperCase()}`
    : ''
  const action = capture ? `a ${piece} capture${origin} on` : `a ${piece} move${origin} to`
  let spoken = `${action} ${squareName(destination)}`
  if (promotion) spoken += `, promoting to a ${PIECE_NAMES[promotion]}`
  if (check === '#') spoken += ', delivering checkmate'
  else if (check === '+') spoken += ', giving check'
  return spoken
}

/** Collapse repeated sentences or repeated trailing fragments before sending text to the neural speech model. */
export function normalizeSpeechText(raw: string): string {
  let text = raw.replace(/\s+/g, ' ').trim()
  if (!text) return ''

  const sentenceKey = (value: string) => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const sentences = text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [text]
  const kept: string[] = []
  for (const sentence of sentences) {
    const current = sentence.trim()
    if (!current) continue
    if (kept.length && sentenceKey(kept[kept.length - 1]) === sentenceKey(current)) continue
    kept.push(current)
  }
  text = kept.join(' ')

  // Keep one copy if the model input itself ends with a phrase repeated several times.
  const words = text.split(/\s+/)
  const key = (word: string) => word.toLocaleLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
  for (let size = 2; size <= Math.min(16, Math.floor(words.length / 2)); size++) {
    const tail = words.slice(-size).map(key)
    if (tail.every((word) => !word)) continue
    let repeats = 1
    while ((repeats + 1) * size <= words.length) {
      const start = words.length - (repeats + 1) * size
      const previous = words.slice(start, start + size).map(key)
      if (!tail.every((word, index) => word === previous[index])) break
      repeats++
    }
    if (repeats > 1) {
      words.splice(words.length - size * (repeats - 1))
      break
    }
  }
  return words.join(' ').replace(/\s+([,.;!?])/g, '$1').trim()
}

/** Split one move's narration into individual TTS units, preserving punctuation and order. */
export function splitSpeechSentences(raw: string): string[] {
  const text = normalizeSpeechText(raw)
  if (!text) return []
  return (text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [text])
    .map((sentence) => sentence.trim())
    .filter(Boolean)
}

/** Group sentences into bounded clips so Android starts fewer AudioTracks without truncating long reviews. */
export function groupSpeechSentences(raw: string, maxChars = 3200): string[] {
  const limit = Math.max(1, Math.min(4000, Math.trunc(maxChars)))
  const groups: string[] = []
  let current = ''
  for (const sentence of splitSpeechSentences(raw)) {
    if (sentence.length > limit) {
      if (current) groups.push(current)
      current = ''
      // Split unusually long sentences on word boundaries, never through a word.
      let remainder = sentence
      while (remainder.length > limit) {
        let cut = remainder.lastIndexOf(' ', limit)
        if (cut < 1) cut = limit
        groups.push(remainder.slice(0, cut).trim())
        remainder = remainder.slice(cut).trim()
      }
      current = remainder
      continue
    }
    if (current && current.length + 1 + sentence.length > limit) {
      groups.push(current)
      current = sentence
    } else {
      current = current ? current + ' ' + sentence : sentence
    }
  }
  if (current) groups.push(current)
  return groups
}

/** Remove SAN tokens from coach narration: the board already shows the move, so speech should explain why. */
export function speakableChessText(text: string): string {
  const sanPattern = /(^|[^A-Za-z0-9])(O-O-O|O-O|[KQRBN]?[a-hA-H]?[1-8]?x[a-hA-H][1-8](?:=[KQRBN])?[+#]?|[KQRBN][a-hA-H]?[1-8]?[a-hA-H][1-8](?:=[KQRBN])?[+#]?)(?=$|[^A-Za-z0-9])/g
  const cleaned = text
    .replace(sanPattern, '$1')
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/([,;:])\s*([,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;:—-]+|[\s,;:—-]+$/g, '')
    .trim()
  const seenSquares = new Set<string>()
  const oncePerSquare = cleaned.replace(/(^|[^A-Za-z0-9])([a-h][1-8])(?=$|[^A-Za-z0-9])/gi, (match, lead: string, square: string) => {
    const key = square.toLowerCase()
    if (seenSquares.has(key)) return lead + 'that square'
    seenSquares.add(key)
    return match
  }).replace(/\\s{2,}/g, ' ').replace(/\\s+([,.;!?])/g, '$1').trim()
  return normalizeSpeechText(oncePerSquare)
}
