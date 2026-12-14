import { createContext, useContext } from 'react'

import { DEFAULT_PREFS, type Prefs } from './store'

export { DEFAULT_PREFS }

export const PrefsContext = createContext<Prefs>(DEFAULT_PREFS)

/** Read the saved preferences anywhere under App. */
export function usePrefs(): Prefs {
  return useContext(PrefsContext)
}
