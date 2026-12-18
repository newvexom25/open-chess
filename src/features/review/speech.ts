/** Turn SAN into a sentence a speech engine can read naturally instead of spelling notation. */
const PIECE_NAMES: Record<string, string> = {
  K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight',
}
const PROMOTION_NAMES: Record<string, string> = PIECE_NAMES

function squareName(square: string): string {
  return square.length === 2 ? `file ${square[0].toUpperCase()}, rank ${square[1]}` : square
}

export function speakableSan(san: string): string {
  const clean = san.trim().replace(/[!?]+$/, '')
  if (clean === 'O-O' || clean === '0-0') return 'Castle kingside'
  if (clean === 'O-O-O' || clean === '0-0-0') return 'Castle queenside'

  const match = /^([KQRBN])?([a-h]?[1-8]?)(x)?([a-h][1-8])(?:=([QRBN]))?([+#])?$/.exec(clean)
  if (!match) return san

  const [, pieceLetter, originHint, capture, destination, promotion, check] = match
  const piece = pieceLetter ? PIECE_NAMES[pieceLetter] : 'pawn'
  const origin = originHint
    ? originHint.length === 2 ? ` from ${squareName(originHint)}` : ` from file ${originHint.toUpperCase()}`
    : ''
  const action = capture ? 'captures on' : 'moves to'
  let spoken = `The ${piece}${origin} ${action} ${squareName(destination)}`
  if (promotion) spoken += `, promoting to a ${PROMOTION_NAMES[promotion]}`
  if (check === '#') spoken += ' and checkmates'
  else if (check === '+') spoken += ' and gives check'
  return spoken
}

/** Replace SAN tokens in a coach sentence, leaving ordinary prose untouched. */
export function speakableChessText(text: string): string {
  const sanPattern = /\\b(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[KQRBN])?[+#]?)\\b/g
  return text.replace(sanPattern, (san) => speakableSan(san))
}
