import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { DotsThreeVertical, PencilSimple, Play, Plus, Trash } from '@phosphor-icons/react'
import { db } from '../../db/db'
import { readAvatarImage } from '../../ui/avatar'
import { ConfirmSheet, EmptyState, PageHeader, Panel, Sheet, toast } from '../../ui/kit'

/** Create and manage named Stockfish opponents at a user-selected Elo. This is not a player clone. */
export default function CustomBotManager() {
  const bots = useLiveQuery(() => db.customBots.orderBy('createdAt').reverse().toArray(), [])
  const [name, setName] = useState('')
  const [elo, setElo] = useState('1000')
  const [avatarImage, setAvatarImage] = useState('')
  const [saving, setSaving] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [optionsBot, setOptionsBot] = useState<{ id: string; name: string; elo: number; avatarImage?: string } | null>(null)
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null)

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const label = name.trim()
    const rating = Number(elo)
    if (!label || !Number.isInteger(rating) || rating < 100 || rating > 3200) return
    setSaving(true)
    try {
      const now = Date.now()
      if (editingId) {
        await db.customBots.update(editingId, { name: label, elo: rating, avatarImage: avatarImage || undefined, updatedAt: now })
        toast(`${label} updated`, 'success')
      } else {
        const id = typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `custom-bot-${now.toString(36)}-${Math.random().toString(36).slice(2)}`
        await db.customBots.add({ id, name: label, elo: rating, avatarImage: avatarImage || undefined, createdAt: now, updatedAt: now })
        toast(`${label} created`, 'success')
      }
      setName('')
      setAvatarImage('')
      setEditingId(null)
      setOptionsOpen(false)
    } catch {
      toast('Could not save this bot.', 'error')
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!pendingDelete) return
    try {
      await db.customBots.delete(pendingDelete.id)
      toast(pendingDelete.name + ' deleted', 'success')
    } catch {
      toast('Could not delete this bot.', 'error')
    } finally {
      setPendingDelete(null)
    }
  }

  return (
    <div className="mx-auto max-w-3xl pb-8">
      <PageHeader title="Your custom bots" back="/play" />
      <div className="grid gap-4 px-4 lg:px-6">
        <Panel className="grid gap-3 p-4">
          <div>
            <h2 className="font-bold">Create your own bot</h2>
            <p className="mt-1 text-sm text-fg-3">Choose a name and playing strength. This opponent uses OpenChess's built-in engine and is separate from player clones.</p>
          </div>
          <button type="button" className="btn btn-primary w-full" onClick={() => { setEditingId(null); setName(''); setElo('1000'); setAvatarImage(''); setOptionsOpen(true) }}>
            <Plus size={18} weight="bold" /> Create bot options
          </button>
        </Panel>
        <Sheet open={optionsOpen} onClose={() => setOptionsOpen(false)} title={editingId ? "Edit bot" : "Create bot"}>
          <form className="grid min-w-0 gap-4" onSubmit={(event) => void create(event)}>
            <fieldset disabled={saving} className="min-w-0 space-y-4">
            <label className="grid gap-1 text-sm font-semibold">
              Bot name
              <input className="field" value={name} onChange={(event) => setName(event.target.value.slice(0, 32))} maxLength={32} required placeholder="My training bot" />
            </label>
            <div className="flex items-center gap-3">
              {avatarImage ? <img src={avatarImage} alt="Bot portrait preview" className="h-14 w-14 rounded-lg object-cover" /> : <div className="grid h-14 w-14 place-items-center rounded-lg bg-raise text-lg font-bold">{name.trim().slice(0, 1).toUpperCase() || '?'}</div>}
              <label className="btn cursor-pointer">
                Change image
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    if (!file) return
                    void readAvatarImage(file).then(setAvatarImage).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Could not read image.', 'error'))
                  }}
                />
              </label>
              {avatarImage && <button type="button" className="btn" onClick={() => setAvatarImage('')}>Remove</button>}
            </div>
            <label className="grid gap-1 text-sm font-semibold">
              Playing strength <span className="tabular text-fg-2">{Number(elo).toLocaleString()} Elo</span>
              <input type="range" min="100" max="3200" step="50" value={elo} onChange={(event) => setElo(event.target.value)} className="w-full accent-[var(--accent)]" />
            </label>
            <div className="flex items-center justify-between gap-3 text-xs text-fg-3"><span>100 · Beginner</span><span>3,200 · Full strength</span></div>
            </fieldset>
            <button className="btn btn-primary w-full" type="submit" disabled={saving || !name.trim()}>
              <Plus size={18} weight="bold" /> {saving ? 'Saving…' : editingId ? 'Save changes' : 'Create bot'}
            </button>
          </form>
        </Sheet>

        <section className="grid gap-2">
          <h2 className="font-bold">Your bots</h2>
          {!bots?.length ? (
            <Panel><EmptyState text={bots ? 'No custom bots yet. Create one above to add it to your opponents list.' : 'Loading your bots…'} /></Panel>
          ) : bots.map((bot) => (
            <Panel key={bot.id} className="flex items-center gap-3 p-3">
              {bot.avatarImage ? <img src={bot.avatarImage} alt={`${bot.name} portrait`} className="h-11 w-11 shrink-0 rounded-lg object-cover" /> : <div className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-raise text-lg font-extrabold">{bot.name.slice(0, 1).toUpperCase()}</div>}
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{bot.name}</p>
                <p className="tabular text-sm text-fg-3">{bot.elo.toLocaleString()} Elo</p>
              </div>
              <Link to={`/play/bot/userbot-${bot.id}`} className="btn btn-primary" aria-label={`Play against ${bot.name}`}><Play size={18} weight="fill" /></Link>
              <button type="button" className="btn btn-icon" aria-label={`Options for ${bot.name}`} onClick={() => setOptionsBot({ id: bot.id, name: bot.name, elo: bot.elo, avatarImage: bot.avatarImage })}><DotsThreeVertical size={20} /></button>
            </Panel>
          ))}
        </section>
        <Sheet open={!!optionsBot} onClose={() => setOptionsBot(null)} title="Bot options">
          {optionsBot && <div className="grid gap-2">
            <button className="btn w-full" onClick={() => {
              setEditingId(optionsBot.id)
              setName(optionsBot.name)
              setElo(String(optionsBot.elo))
              setAvatarImage(optionsBot.avatarImage ?? '')
              setOptionsBot(null)
              setOptionsOpen(true)
            }}><PencilSimple size={18} /> Edit bot</button>
            <button className="btn btn-danger w-full" onClick={() => {
              setPendingDelete({ id: optionsBot.id, name: optionsBot.name })
              setOptionsBot(null)
            }}><Trash size={18} /> Delete bot</button>
          </div>}
        </Sheet>
        <Link to="/clones" className="btn w-full">Create or manage player clones</Link>
        <ConfirmSheet
          open={!!pendingDelete}
          title="Delete custom bot?"
          body={pendingDelete ? "Delete " + pendingDelete.name + "? Saved games will be kept." : ""}
          confirmLabel="Delete"
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void remove()}
        />
      </div>
    </div>
  )
}
