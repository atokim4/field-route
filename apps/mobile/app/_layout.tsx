import { Overpass_400Regular } from '@expo-google-fonts/overpass/400Regular'
import { Overpass_600SemiBold } from '@expo-google-fonts/overpass/600SemiBold'
import { Overpass_800ExtraBold } from '@expo-google-fonts/overpass/800ExtraBold'
import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { start } from '../src/app-state'
import { blue, font, s } from '../src/ui'

export default function Layout() {
  const [state, setState] = useState<'starting' | 'ready' | Error>('starting')
  const [fonts, fontProblem] = useFonts({ Overpass_400Regular, Overpass_600SemiBold, Overpass_800ExtraBold })
  useEffect(() => { start().then(() => setState('ready'), (e: Error) => setState(e)) }, [])

  if (state instanceof Error) {
    // Never go on without the database: the worker would think that things are being saved.
    return (
      <View style={[s.screen, s.form, { justifyContent: 'center' }]}>
        <Text style={s.partTitle}>Records can't be saved on this phone right now</Text>
        <Text style={s.text}>Close the app and open it again. If this stays, write down your work and call the office.</Text>
        <Text style={s.small}>{state.message}</Text>
      </View>
    )
  }
  if (state === 'starting' || (!fonts && !fontProblem)) return null
  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{
        headerStyle: { backgroundColor: blue }, headerTintColor: '#fff', headerShadowVisible: false,
        headerTitleStyle: { fontFamily: font.heavy, fontSize: 20 }, contentStyle: { backgroundColor: '#fff' },
      }}>
        <Stack.Screen name="index" options={{ title: "Today's route" }} />
        <Stack.Screen name="stop/[id]" options={{ title: 'Stop' }} />
        <Stack.Screen name="waiting" options={{ title: 'Waiting to be sent' }} />
        <Stack.Screen name="signin" options={{ title: 'Sign in' }} />
      </Stack>
    </>
  )
}
