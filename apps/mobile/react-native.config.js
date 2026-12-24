// expo-router brings these three in for its drawer, which this app does not use.
// Without native code for them the build is shorter and the APK smaller.
const off = { platforms: { android: null, ios: null } }

module.exports = {
  dependencies: {
    'react-native-gesture-handler': off,
    'react-native-reanimated': off,
    'react-native-worklets': off,
  },
}
