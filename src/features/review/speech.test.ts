import { describe, expect, it } from 'vitest'
import { groupSpeechSentences, normalizeSpeechText, speakableChessText, speakableSan, splitSpeechSentences } from './speech'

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
  it('removes move notation from spoken explanations while preserving the sentence', () => {
    expect(speakableSan('hello')).toBe('hello')
    expect(speakableChessText('Brilliant! QxF4 finds a winning tactic.')).toBe('Brilliant! finds a winning tactic.')
    expect(speakableChessText('You played fxd1 and won material.')).toBe('You played and won material.')
    expect(speakableChessText('Move Nbd2 — the knight protects the center.')).toBe('Move — the knight protects the center.')
  })
  it('reads a square coordinate only once in spoken coaching', () => {
    expect(speakableChessText('The pawn reaches d4. From d4 it controls e5 and protects d4.')).toBe(
      'The pawn reaches d4. From that square it controls e5 and protects that square.',
    )
  })
  it('collapses repeated trailing phrases before speech synthesis', () => {
    const repeated = Array(8).fill('one idea at a time').join(' ')
    expect(normalizeSpeechText('Here is the point: ' + repeated)).toBe('Here is the point: one idea at a time')
  })
  it('removes adjacent duplicate spoken sentences without deleting the next sentence', () => {
    expect(normalizeSpeechText('A clear move. A clear move! The game continues.')).toBe('A clear move. The game continues.')
  })
  it('splits multi-sentence narration into one TTS unit per sentence', () => {
    const narration = 'First idea. Second idea! Third idea? Fourth idea. Fifth idea. Sixth idea. Seventh idea. Eighth idea.'
    expect(splitSpeechSentences(narration)).toEqual([
      'First idea.', 'Second idea!', 'Third idea?', 'Fourth idea.',
      'Fifth idea.', 'Sixth idea.', 'Seventh idea.', 'Eighth idea.',
    ])
  })
  it('removes duplicate sentences before producing individual TTS units', () => {
    expect(splitSpeechSentences('One clear point. One clear point! Next point.')).toEqual([
      'One clear point.', 'Next point.',
    ])
  })
  it('groups review sentences into bounded clips without losing punctuation or order', () => {
    expect(groupSpeechSentences('First sentence. Second sentence. Third sentence.', 28)).toEqual([
      'First sentence.', 'Second sentence.', 'Third sentence.',
    ])
  })
  it('splits an unusually long sentence on word boundaries', () => {
    const groups = groupSpeechSentences('alpha beta gamma delta epsilon', 12)
    expect(groups).toEqual(['alpha beta', 'gamma delta', 'epsilon'])
    expect(groups.join(' ')).toBe('alpha beta gamma delta epsilon')
  })
  it('keeps distinct sentences in accented languages', () => {
    expect(normalizeSpeechText('El alfil avanza. El caballo llega.')).toBe('El alfil avanza. El caballo llega.')
  })
})
