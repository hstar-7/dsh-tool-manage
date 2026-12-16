/** Small browser hooks shared by the panel surfaces. */
import React from 'react'

/** Track a CSS media query, updating when the viewport crosses the breakpoint. */
export function useMediaQuery(query: string): boolean {
  const read = React.useCallback((): boolean => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia(query).matches
  }, [query])
  const [matches, setMatches] = React.useState<boolean>(read)

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(query)
    const update = (): void => setMatches(media.matches)
    update()
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update)
      return () => media.removeEventListener('change', update)
    }
    // Older WebViews only expose the deprecated listener API.
    media.addListener(update)
    return () => media.removeListener(update)
  }, [query])

  return matches
}
