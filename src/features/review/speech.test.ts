import { describe, expect, it } from 'vitest'
import { speakableChessText, speakableSan } from './speech'

describe('speakableSan', () => {
  it('speaks pawn captures without spelling SAN', () => {
    expect(speakableSan('fxd1')).toBe('The pawn from file F captures on file D, rank 1')
  })
  it('speaks piece captures and quiet moves', () => {
    expect(speakableSan('Rxf6')).toBe('The rook captures on file F, rank 6')
    expect(speakableSan('Nbd2')).toBe('The knight from file B moves to file D, rank 2')
  })
  it('speaks castling, promotion, check and mate', () => {
    expect(speakableSan('O-O')).toBe('Castle kingside')
    expect(speakableSan('exd8=Q+')).toBe('The pawn from file E captures on file D, rank 8, promoting to a queen and gives check')
    expect(speakableSan('Qh7#')).toBe('The queen moves to file H, rank 7 and checkmates')
  })
  it('leaves prose and unknown notation unchanged', () => {
    expect(speakableSan('hello')).toBe('hello')
    expect(speakableChessText('You played fxd1 and won material.')).toBe('You played The pawn from file F captures on file D, rank 1 and won material.')
  })
})
