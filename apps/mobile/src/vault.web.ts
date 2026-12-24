// Browser preview only: gone when the tab closes, like the preview's records.
let kept: string | null = null
export const loadAccount = (): string | null => kept
export const saveAccount = (json: string): void => { kept = json }
