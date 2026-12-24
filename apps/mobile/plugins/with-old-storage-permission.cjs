// The camera of expo-image-picker asks for this permission on Android 9 and older and fails without it.
// Newer phones neither need nor see it. The library declares it up to Android 12, this narrows it.
const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins')

const NAME = 'android.permission.WRITE_EXTERNAL_STORAGE'

module.exports = (config) => withAndroidManifest(config, (c) => {
  c.modResults = AndroidConfig.Manifest.ensureToolsAvailable(c.modResults)
  const { manifest } = c.modResults
  manifest['uses-permission'] = (manifest['uses-permission'] ?? []).filter((p) => p.$['android:name'] !== NAME)
  manifest['uses-permission'].push({ $: { 'android:name': NAME, 'android:maxSdkVersion': '28', 'tools:replace': 'android:maxSdkVersion' } })
  return c
})
