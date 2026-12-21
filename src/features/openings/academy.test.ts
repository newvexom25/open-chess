import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { OPENING_ACADEMY } from './academy'

describe('Opening Academy catalogue', () => {
  it('contains 30 White openings and 30 Black openings with unique IDs', () => {
    expect(OPENING_ACADEMY).toHaveLength(60)
    expect(OPENING_ACADEMY.filter((entry) => entry.side === 'w')).toHaveLength(30)
    expect(OPENING_ACADEMY.filter((entry) => entry.side === 'b')).toHaveLength(20)
    expect(new Set(OPENING_ACADEMY.map((entry) => entry.id)).size).toBe(60)
  })

  it('contains legal SAN lines and ends on the side being trained', () => {
    for (const entry of OPENING_ACADEMY) {
      const chess = new Chess()
      for (const san of entry.line.split(' ')) expect(() => chess.move(san), `${entry.name}: ${san}`).not.toThrow()
      expect(chess.turn()).toBe(entry.side === 'w' ? 'b' : 'w')
    }
  })
})
