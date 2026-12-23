import { useSettings } from '../settings'

import classicLogo from '../assets/logo-classic.svg'
import premiumLogo from '../assets/logo-premium.svg'
import premiumBlueLogo from '../assets/logo-premium-blue.svg'
import lightLogo from '../assets/logo-light.svg'

const LOGOS = {
  classic: classicLogo,
  premium: premiumLogo,
  'premium-blue': premiumBlueLogo,
  light: lightLogo,
} as const

/** A fixed, full-size theme mark. The chess piece selector never changes the app identity. */
export function Logo({ size = 36 }: { size?: number }) {
  const skin = useSettings((state) => state.skin)
  return (
    <img
      src={LOGOS[skin]}
      className="app-logo-mark inline-block shrink-0 object-contain"
      style={{ width: size, height: size }}
      alt="OpenChess"
      draggable={false}
    />
  )
}
