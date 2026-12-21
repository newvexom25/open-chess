import { PieceIcon } from '../board/PieceIcon'

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <span
      className="app-logo-mark inline-grid shrink-0 place-items-center"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <PieceIcon piece="n" color="w" size={size * 1.28} />
    </span>
  )
}
