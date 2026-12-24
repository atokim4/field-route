import type { LocalAction, LocalStop } from '@field/sync'
import { Redirect, router } from 'expo-router'
import { useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { getAccount, sync, today, useEngine } from '../src/app-state'
import { leftOver, standing, unsent, type Standing } from '../src/standing'
import { blue, Button, font, green, Icon, ink, line, muted, Notice, red, s, yellow } from '../src/ui'

const SHIELD: Record<Standing['tone'], { fill: string; edge: string; mark: string }> = {
  open: { fill: '#fff', edge: blue, mark: blue }, started: { fill: blue, edge: blue, mark: '#fff' }, done: { fill: green, edge: green, mark: '#fff' },
  not_done: { fill: red, edge: red, mark: '#fff' }, gone: { fill: '#fff', edge: line, mark: muted }, asked: { fill: yellow, edge: ink, mark: ink },
}

/** The route as a road: one shield per stop, in the order to drive. */
function Row({ stop, actions, next, last }: { stop: LocalStop; actions: LocalAction[]; next: boolean; last: boolean }) {
  const now = standing(stop, actions)
  const shield = SHIELD[now.tone]
  const gone = now.tone === 'gone'
  return (
    <Pressable testID={`stop-${stop.position}`} accessibilityRole="button" accessibilityLabel={`Stop ${stop.position}, ${stop.customer}, ${stop.address}, ${now.label}`}
      onPress={() => router.push({ pathname: '/stop/[id]', params: { id: stop.id } })}
      style={({ pressed }) => [r.row, next && { backgroundColor: '#e2ebf5' }, pressed && { opacity: 0.7 }]}>
      <View style={r.road}>
        {last ? null : <View style={r.line} />}
        <View style={[r.shield, { backgroundColor: shield.fill, borderColor: shield.edge }]}>
          {now.tone === 'done' ? <Icon name="check" color="#fff" size={22} /> : now.tone === 'not_done' ? <Icon name="cross" color="#fff" size={22} />
            : <Text style={[r.number, { color: shield.mark }]}>{stop.position}</Text>}
        </View>
      </View>
      <View style={r.what}>
        <Text style={[r.customer, gone && { color: muted, textDecorationLine: 'line-through' }]}>{stop.customer}</Text>
        <Text style={s.small}>{stop.address}</Text>
        <Text style={[s.small, { fontFamily: font.semi, color: now.tone === 'done' ? green : now.tone === 'not_done' ? red : ink }]}>{now.label}</Text>
      </View>
      <Icon name="chevron" color={muted} size={20} />
    </Pressable>
  )
}

export default function Route() {
  const engine = useEngine()
  const [loading, setLoading] = useState(false)
  const account = getAccount()
  if (!account) return <Redirect href="/signin" />
  const all = engine.actions()
  const withActions = (stop: LocalStop) => ({ stop, actions: all.filter((a) => a.stopId === stop.id) })
  const left = leftOver(engine, today()).map(withActions)
  const stops = engine.stops(today()).map(withActions)
  const sum = engine.summary()
  const waiting = all.filter(unsent).length
  const open = [...left, ...stops].filter(({ stop, actions }) => ['open', 'started'].includes(standing(stop, actions).tone))
  const refresh = () => { setLoading(true); void sync(true).finally(() => setLoading(false)) }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.body} refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}>
      <Pressable testID="waiting-bar" accessibilityRole="button" onPress={() => router.push('/waiting')} style={[r.bar, waiting > 0 && { backgroundColor: yellow }]}>
        <View style={r.what}>
          <Text testID="waiting-text" style={s.strong}>{waiting === 0 ? 'Everything is sent' : `${waiting} waiting to be sent`}</Text>
          {sum.signinRequired ? <Text style={[s.small, { color: ink }]}>Sign in again to send. You can keep working.</Text>
            : waiting > 0 && sum.offline ? <Text style={[s.small, { color: ink }]}>No connection. It is saved here and goes out while the app is open.</Text> : null}
        </View>
        <Icon name="chevron" size={20} />
      </Pressable>
      {left.length > 0 ? <Notice id="left-over" title="Still open from an earlier day" text={[...new Set(left.map(({ stop }) => stop.routeDate))].join(', ')} /> : null}
      {left.map(({ stop, actions }, i) => <Row key={stop.id} stop={stop} actions={actions} next={stop === open[0]?.stop} last={i === left.length - 1} />)}
      {left.length > 0 ? <Text style={[s.partTitle, { padding: 20 }]}>Today</Text> : null}
      {stops.map(({ stop, actions }, i) => <Row key={stop.id} stop={stop} actions={actions} next={stop === open[0]?.stop} last={i === stops.length - 1} />)}
      {stops.length === 0 ? <View style={s.form}><Text style={s.partTitle}>No stops on this phone for today</Text><Text style={s.text}>Get the route while you have a connection. After that you can work without one.</Text></View> : null}
      <View style={[s.form, { gap: 12, paddingTop: 24 }]}>
        <Button id="refresh" quiet title={loading ? 'Getting the route…' : 'Get route and send'} disabled={loading} onPress={refresh} />
        <Pressable testID="switch-worker" accessibilityRole="button" onPress={() => router.push('/signin')} style={{ minHeight: 48, justifyContent: 'center' }}>
          <Text style={[s.small, { textAlign: 'center' }]}>Signed in as {account.workerName}. <Text style={{ color: blue, fontFamily: font.semi }}>Change</Text></Text>
        </Pressable>
      </View>
    </ScrollView>
  )
}

const r = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 14, minHeight: 56, backgroundColor: '#eef2f5' },
  row: { flexDirection: 'row', alignItems: 'center', paddingRight: 16, minHeight: 104 },
  road: { width: 76, alignSelf: 'stretch', alignItems: 'center', paddingTop: 20 },
  line: { position: 'absolute', top: 40, bottom: -40, width: 6, backgroundColor: line },
  shield: { width: 42, height: 42, borderRadius: 8, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  number: { fontFamily: font.heavy, fontSize: 19, lineHeight: 26 },
  what: { flex: 1, paddingVertical: 16, gap: 2 },
  customer: { fontFamily: font.heavy, fontSize: 19, lineHeight: 25, color: ink },
})
