import { describe, expect, it } from 'vitest'
import { xboardWorkerSource } from './xboardAdapter'

describe('XBoard worker adapter', () => {
  it('wraps a self-contained CECP worker with the UCI handshake expected by OpenChess', () => {
    const source = "self.onmessage = (event) => { if (event.data === 'xboard') postMessage(''); }"
    const wrapped = xboardWorkerSource(source)
    expect(wrapped).toContain(`const childSource = ${JSON.stringify(source)};`)
    expect(wrapped).toContain("command('xboard')")
    expect(wrapped).toContain("command('protover 2')")
    expect(wrapped).toContain("send('uciok')")
  })

  it('maps FEN positions, ping readiness, depth/time limits and returned moves', () => {
    const wrapped = xboardWorkerSource('/* CECP worker */')
    expect(wrapped).toContain("command('setboard ' + fen)")
    expect(wrapped).toContain("command('ping ' + id)")
    expect(wrapped).toContain("send('readyok')")
    expect(wrapped).toContain("command('st ' + Math.max(0.01, Number(movetime[1]) / 1000))")
    expect(wrapped).toContain("command('sd ' + Math.max(1, Number(depth[1])))")
    expect(wrapped).toContain("send('bestmove ' + move[1].toLowerCase())")
  })

  it('refuses to silently invent support for XBoard engines without setboard', () => {
    const wrapped = xboardWorkerSource('/* CECP worker */')
    expect(wrapped).toContain("features.setboard !== '1'")
    expect(wrapped).toContain("This XBoard engine must advertise feature setboard=1")
  })
})
