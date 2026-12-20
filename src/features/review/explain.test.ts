import { describe, expect, it } from 'vitest'
import type { MoveReview } from './classify'
import { buildCoachExplanation } from './explain'

const grades: MoveReview['quality'][] = [
  'brilliant', 'great', 'best', 'excellent', 'good', 'book',
  'inaccuracy', 'mistake', 'miss', 'blunder', 'forced',
]

describe('coach explanation phrase library', () => {
  it('adds a concrete positional reason for central pawn moves without repeating the destination square', () => {
    const text = buildCoachExplanation({
      ply: 1,
      san: 'e4',
      uci: 'e2e4',
      color: 'w',
      quality: 'best',
      loss: 0,
      accuracy: 100,
      bestUci: 'e2e4',
      bestSan: 'e4',
      scoreAfter: { cp: 30 },
    }, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1').text

    expect(text).toContain('claim space in the centre')
    expect(text.match(/\\be4\\b/gi)).toHaveLength(1)
  })

  it.each(grades)('provides ten distinct deterministic phrasings for %s', (quality) => {
    const texts = Array.from({ length: 10 }, (_, i) =>
      buildCoachExplanation({
        ply: i + 1,
        san: 'e4',
        uci: 'e2e4',
        color: 'w',
        quality,
        loss: 0,
        accuracy: 100,
        bestUci: 'e2e4',
        bestSan: 'e4',
        scoreAfter: { cp: 20 },
      }, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1').text,
    )
    expect(new Set(texts).size).toBe(10)
  })
})
