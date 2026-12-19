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

/** Remove SAN tokens from coach narration: the board already shows the move, so speech should explain why. */
export function speakableChessText(text: string): string {
  const sanPattern = /(^|[^A-Za-z0-9])(O-O-O|O-O|[KQRBN]?[a-hA-H]?[1-8]?x?[a-hA-H][1-8](?:=[KQRBN])?[+#]?)(?=$|[^A-Za-z0-9])/g
  return text
    .replace(sanPattern, '$1')
    .replace(/\\s+([,.;!?])/g, '$1')
    .replace(/([,;:])\\s*([,;:])/g, '$1')
    .replace(/\\s{2,}/g, ' ')
    .replace(/^[\\s,;:—-]+|[\\s,;:—-]+$/g, '')
    .trim()
}
