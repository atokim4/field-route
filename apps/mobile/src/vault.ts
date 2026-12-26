import * as SecureStore from 'expo-secure-store'

const KEY = 'account'
/** Where the sign-in is kept: Android's keystore or the iPhone's keychain, and never in a backup for another phone. */
export const loadAccount = (): string | null => SecureStore.getItem(KEY)
export const saveAccount = (json: string): void => SecureStore.setItem(KEY, json, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
