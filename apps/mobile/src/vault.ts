import * as SecureStore from 'expo-secure-store'

const KEY = 'account'
/** Where the sign-in is kept: Android's keystore. */
export const loadAccount = (): string | null => SecureStore.getItem(KEY)
export const saveAccount = (json: string): void => SecureStore.setItem(KEY, json)
