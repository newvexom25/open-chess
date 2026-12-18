import { describe, expect, it } from 'vitest'
import { speakableChessText, speakableSan } from './speech'

describe('speakableSan', () => {
  it('speaks pawn captures without spelling SAN', () => {
    expect(speakableSan('fxd1')).toBe('a pawn capture from file F on square D 1')
  })
  it('speaks piece captures and quiet moves', () => {
    expect(speakableSan('Rxf6')).toBe('a rook capture on square F 6')
    expect(speakableSan('Nbd2')).toBe('a knight move from file B to square D 2')
  })
  it('speaks castling, promotion, check and mate', () => {
    expect(speakableSan('O-O')).toBe('castling kingside')
    expect(speakableSan('exd8=Q+')).toBe('a pawn capture from file E on square D 8, promoting to a queen, giving check')
    expect(speakableSan('Qh7#')).toBe('a queen move to square H 7, delivering checkmate')
  })
  it('leaves prose and unknown notation unchanged', () => {
    expect(speakableSan('hello')).toBe('hello')
    expect(speakableChessText('You played fxd1 and won material.')).toBe('You played a pawn capture from file F on square D 1 and won material.')
  })
})
