import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db'
import { resolveBot, type Bot } from './bots'
import { botFromRef } from './botRef'

/**
 * The bot a stored id names, whatever its kind: a built-in bot, a league rival or a clone. A clone is read
 * from the database, so it is undefined until it arrives, and for good when the clone was deleted.
 */
export function useBotById(id: string | undefined): Bot | undefined {
  const ref = useMemo(() => (id ? resolveBot(id) : null), [id])
  const cloneId = ref?.kind === 'clone' ? ref.cloneId : null
  const engineId = ref?.kind === 'customEngine' ? ref.engineId : null
  const customBotId = ref?.kind === 'customBot' ? ref.customBotId : null
  const clone = useLiveQuery(async () => (cloneId ? await db.clones.get(cloneId) : undefined), [cloneId])
  const customEngine = useLiveQuery(async () => (engineId ? await db.customEngines.get(engineId) : undefined), [engineId])
  const customBot = useLiveQuery(async () => (customBotId ? await db.customBots.get(customBotId) : undefined), [customBotId])
  return useMemo(() => botFromRef(ref, clone, '', customEngine, customBot), [ref, clone, customEngine, customBot])
}
