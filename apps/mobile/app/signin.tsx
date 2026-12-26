import { router } from 'expo-router'
import { useState } from 'react'
import { Platform, ScrollView, Text, TextInput, View } from 'react-native'
import { getAccount, signIn } from '../src/app-state'
import { Button, red, s } from '../src/ui'

export default function SignIn() {
  const [server, setServer] = useState(getAccount()?.server ?? (Platform.OS === 'web' ? window.location.origin : 'http://127.0.0.1:3000'))
  const [code, setCode] = useState(getAccount()?.code ?? '')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function submit() {
    if (busy || !code || !pin) return
    setBusy(true)
    const error = await signIn(server, code, pin)
    setBusy(false)
    setProblem(error)
    if (!error) router.replace('/')
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.form} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Text style={s.strong}>Worker code</Text>
      <TextInput testID="code" accessibilityLabel="Worker code" style={s.input} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} />
      <Text style={[s.strong, { marginTop: 8 }]}>PIN</Text>
      <TextInput testID="pin" accessibilityLabel="PIN" style={s.input} value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry onSubmitEditing={() => void submit()} />
      {problem ? <Text testID="signin-problem" accessibilityRole="alert" style={[s.text, { color: red }]}>{problem}</Text> : null}
      <View style={{ marginVertical: 12 }}>
        <Button id="signin" title={busy ? 'Signing in…' : 'Sign in'} disabled={busy || !code || !pin} onPress={() => void submit()} />
      </View>
      <Text style={s.small}>Server address, ask the office if this is empty or wrong</Text>
      <TextInput testID="server" accessibilityLabel="Server address" style={s.input} value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
    </ScrollView>
  )
}
