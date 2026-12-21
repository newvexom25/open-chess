import type { CloneRow, CustomBotRow, CustomEngineRow } from '../../db/db'
import { cloneBot } from '../clone/clone'
import { rivalBot } from '../league/league'
import type { Bot, BotRef } from './bots'

/**
 * The bot a stored id names, once `resolveBot` has told its kind: a built-in bot, a league rival, or a clone
 * built from its row. A clone whose row is not given (still loading, or deleted) is no bot. This lives apart
 * from bots.ts because clones and rivals import bots.ts.
 */
export function botFromRef(ref: BotRef | null | undefined, clone?: CloneRow | null, bio = '', customEngine?: CustomEngineRow | null, customBot?: CustomBotRow | null): Bot | undefined {
  if (!ref) return undefined
  if (ref.kind === 'builtin') return ref.bot
  if (ref.kind === 'rival') return rivalBot(ref.rival, bio)
  if (ref.kind === 'customEngine') {
    if (!customEngine || customEngine.id !== ref.engineId) return undefined
    return {
      id: `custom-${customEngine.id}`,
      name: customEngine.name,
      elo: 3200,
      group: 'engine',
      hue: 140,
      style: 'machine',
      bio: customEngine.protocol === 'xboard'
        ? { es: 'Motor XBoard / CECP instalado localmente.', en: 'Custom XBoard / CECP engine installed locally.' }
        : { es: 'Motor UCI personalizado instalado localmente.', en: 'Custom UCI engine installed locally.' },
      customEngineId: customEngine.id,
      customEngineSource: customEngine.source,
      customEngineWasm: customEngine.wasm,
      customEngineProtocol: customEngine.protocol ?? 'uci',
      avatarImage: customEngine.avatarImage,
    }
  }
  if (ref.kind === 'customBot') {
    if (!customBot || customBot.id !== ref.customBotId) return undefined
    return {
      id: `userbot-${customBot.id}`,
      name: customBot.name,
      elo: customBot.elo,
      group: 'intermediate',
      hue: 35,
      style: 'friendly',
      avatarImage: customBot.avatarImage,
      bio: { es: 'Un bot personalizado con una fuerza elegida por ti.', en: 'A custom opponent with your chosen playing strength.' },
    }
  }
  // another clone's row never stands in for this one
  return clone && clone.id === ref.cloneId ? cloneBot(clone, bio) : undefined
}

/** What the database said about one clone: its row, or null once it is gone. */
export interface CloneAnswer {
  id: string
  row: CloneRow | null
}

/**
 * The row a clone game plays as: undefined while loading, null when the clone is gone. `answer` is the
 * database's latest answer, which can still be about the previous URL (a live query keeps its last answer
 * until the new one arrives), and `kept` the last row played. A clone deleted or rebuilt mid-game keeps
 * playing as it was loaded, but nothing about another clone, or about no clone, ever stands in for this one.
 */
export function cloneRowFor(cloneId: string, answer: CloneAnswer | undefined, kept: CloneRow | null): CloneRow | null | undefined {
  if (answer?.id !== cloneId) return undefined
  if (answer.row) return answer.row
  return kept?.id === cloneId ? kept : null
}
