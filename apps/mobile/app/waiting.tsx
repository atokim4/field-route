import type { Payloads } from '@field/sync'
import { router } from 'expo-router'
import { ScrollView, Text, View } from 'react-native'
import { sync, useEngine } from '../src/app-state'
import { unsent } from '../src/standing'
import { Button, green, line, Notice, Part, red, s } from '../src/ui'

const LABEL = {
  checkin: 'Check-in', photo: 'Photo', signature: 'Signature', note: 'Note', finish: 'Finished', could_not: 'Could not complete',
} as const

export default function Waiting() {
  const engine = useEngine()
  const sum = engine.summary()
  const open = engine.actions().filter(unsent)
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.body}>
      {sum.signinRequired ? <Notice id="signin-notice" title="Your sign-in has run out" text="Nothing is lost. Everything goes out after you sign in." /> : null}
      <View style={[s.form, { gap: 12 }]}>
        <Text testID="waiting-count" style={s.partTitle}>
          {open.length === 0 ? 'Everything is sent' : `${open.length} saved on this phone, not sent yet`}
        </Text>
        <Text style={s.text}>{open.length === 0 ? 'The office has all you recorded.' : 'Go on working. It is sent when the app is open and has a connection. If you close the app, it goes out the next time you open it.'}</Text>
        {sum.signinRequired ? <Button id="signin-again" title="Sign in again" onPress={() => router.push('/signin')} /> : null}
        {open.length > 0 && !sum.signinRequired ? <Button id="send-now" title="Send now" onPress={() => void sync(true)} /> : null}
        {sum.needAttention > 0 ? <Button id="retry-refused" quiet title="Try the refused ones again" onPress={() => void engine.retryRefused().then(() => sync())} /> : null}
        {sum.waitingForOthers > 0 ? <Text testID="waiting-others" style={s.small}>{sum.waitingForOthers} more from another worker. They go out when that worker signs in on this phone.</Text> : null}
      </View>
      {[...new Set(open.map((a) => a.stopId))].map((stopId) => (
        <Part key={stopId} title={engine.stop(stopId)?.customer ?? 'Earlier stop'}>
          {open.filter((a) => a.stopId === stopId).map((a) => {
            const problem = a.problem ?? a.photo?.problem
            return (
              <View key={a.id} style={{ gap: 4 }}>
                <View style={[s.row, { alignItems: 'baseline' }]}>
                  <Text style={[s.text, { flex: 1 }]}>{a.kind === 'check' ? (a.payload as Payloads['check']).item : LABEL[a.kind]}</Text>
                  <Text style={s.small}>{new Date(a.phoneTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
                </View>
                {a.photo ? (
                  <>
                    <View style={{ height: 6, backgroundColor: line }}><View style={{ height: 6, width: `${Math.round((100 * a.photo.sentBytes) / a.photo.size)}%`, backgroundColor: green }} /></View>
                    <Text style={s.small}>{Math.round(a.photo.sentBytes / 1024)} of {Math.round(a.photo.size / 1024)} KB sent</Text>
                  </>
                ) : null}
                {problem ? <Text style={[s.small, { color: red }]}>{problem}</Text> : null}
              </View>
            )
          })}
        </Part>
      ))}
    </ScrollView>
  )
}
