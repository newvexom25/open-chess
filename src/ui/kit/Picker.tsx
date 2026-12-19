import { useState } from 'react'
import { CaretDown, Check } from '@phosphor-icons/react'
import { Sheet } from './sheet'

export interface PickerOption<T extends string> {
  value: T
  label: string
  description?: string
}

/** App-styled option picker: a compact trigger and a native-dialog sheet, never the Android select popup. */
export function Picker<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label?: string
  value: T
  options: readonly PickerOption<T>[]
  onChange: (value: T) => void
}) {
  const [open, setOpen] = useState(false)
  const selected = options.find((option) => option.value === value)
  return (
    <>
      <button type="button" className="field flex items-center justify-between gap-3 text-left" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <span className="min-w-0">
          {label && <span className="block text-xs font-semibold text-fg-3">{label}</span>}
          <span className="block truncate">{selected?.label ?? value}</span>
        </span>
        <CaretDown size={18} weight="bold" className="shrink-0 text-fg-3" />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={label ?? 'Choose an option'}>
        <div className="grid gap-1">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${option.value === value ? 'bg-raise-2 ring-1 ring-accent' : 'hover:bg-raise'}`}
              aria-pressed={option.value === value}
              onClick={() => { onChange(option.value); setOpen(false) }}
            >
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{option.label}</span>
                {option.description && <span className="block text-sm text-fg-3">{option.description}</span>}
              </span>
              {option.value === value && <Check size={20} weight="bold" className="shrink-0 text-accent" />}
            </button>
          ))}
        </div>
      </Sheet>
    </>
  )
}
