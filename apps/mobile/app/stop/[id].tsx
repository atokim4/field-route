import { distanceM, LIMITS, type ActionKind, type Payloads } from '@field/sync'
import * as Crypto from 'expo-crypto'
import * as Device from 'expo-device'
import * as ImagePicker from 'expo-image-picker'
import * as Location from 'expo-location'
import { useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { Image, Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { sync, useEngine } from '../../src/app-state'
import { photoUri } from '../../src/ports'
import { SignaturePad } from '../../src/signature'
import { standing } from '../../src/standing'
import { blue, Button, Field, green, ground, Icon, ink, Notice, Part, red, s } from '../../src/ui'

const REASONS = ['Nobody there', 'No access', 'Wrong address', 'Customer refused']
const POSITION_TIMEOUT_MS = 30_000

/** The phone may never find a position indoors, and the call itself has no time limit. */
async function position() {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('No position yet. Step outside and try again.')), POSITION_TIMEOUT_MS)
  })
  try {
    return await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), late])
  } finally {
    clearTimeout(timer)
  }
}

export default function StopScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const engine = useEngine()
  const stop = engine.stop(id)
  const everything = engine.actions(id)
  const actions = everything.filter((a) => !a.setAside)
  const setAside = everything.length - actions.length
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [noteNo, setNoteNo] = useState(0)
  const [signedBy, setSignedBy] = useState('')
  const [signature, setSignature] = useState('')
  const [padNo, setPadNo] = useState(0)
  const [signing, setSigning] = useState(false) // a finger is on the pad
  const [reason, setReason] = useState<string | null>(null) // null = the form for it is closed
  const [picked, setPicked] = useState({ no: 0, text: '' }) // a ready-made reason, put into the field
  // One id per thing being written. Pressing the button twice reuses it.
  const lastTick = useRef({ item: '', at: 0 })
  const draft = useRef({ note: Crypto.randomUUID(), signature: Crypto.randomUUID() })

  if (!stop) return <Text style={[s.text, { padding: 20 }]}>This stop is no longer on your route.</Text>

  const now = standing(stop, everything)
  const of = (kind: string) => actions.filter((a) => a.kind === kind)
  const checkin = of('checkin')[0]?.payload as Payloads['checkin'] | undefined
  const signed = of('signature')[0]?.payload as Payloads['signature'] | undefined
  const closed = of('finish')[0] ?? of('could_not')[0]
  const photos = of('photo')
  const checked = new Map(of('check').map((a) => {
    const p = a.payload as Payloads['check']
    return [p.item, p.checked]
  }))
  const ticked = stop.checklist.filter((item) => checked.get(item)).length
  const missing = [
    !checkin && 'check-in', ticked < stop.checklist.length && `${stop.checklist.length - ticked} on the checklist`,
    photos.length === 0 && 'photos', !signed && 'signature',
  ].filter(Boolean).join(', ')

  /** Runs one step, shows what went wrong, and starts sending when it is on disk. */
  async function save(name: string, work: () => void | Promise<void>) {
    setBusy(name)
    setProblem(null)
    try {
      await work()
      void sync(true)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Not saved. Try again.')
    } finally {
      setBusy(null)
    }
  }

  /** The version is the one on the screen now, also if a new route comes in before this is on disk. */
  const { version } = stop
  const record = <K extends Exclude<ActionKind, 'photo'>>(kind: K, payload: Payloads[K], intent: string) => engine.record(id, kind, payload, intent, version)

  const takePhoto = () => save('photo', async () => {
    // An iOS simulator has no camera, and asking for it there closes the app. The record says where the picture came from.
    if (Platform.OS === 'ios' && !Device.isDevice) {
      engine.openingCamera(id, version)
      const picked = await ImagePicker.launchImageLibraryAsync({ quality: 0.6 })
      for (const asset of picked.assets ?? []) await engine.recordCameraPhoto(asset.uri, 'From the photo library of a simulator')
      return
    }
    const permission = await ImagePicker.requestCameraPermissionsAsync()
    if (!permission.granted) throw new Error('Allow the camera in the phone settings to take proof photos')
    engine.openingCamera(id, version)
    const result = await ImagePicker.launchCameraAsync({ quality: 0.6 })
    for (const asset of result.assets ?? []) await engine.recordCameraPhoto(asset.uri, 'Proof photo')
  })

  const checkIn = () => save('checkin', async () => {
    const permission = await Location.requestForegroundPermissionsAsync()
    if (!permission.granted) throw new Error('Allow location in the phone settings to check in')
    const { coords } = await position()
    const distance = Math.round(distanceM({ lat: coords.latitude, lng: coords.longitude }, stop))
    const accuracy = Math.round(coords.accuracy ?? 9999)
    const earlier = everything.filter((a) => a.kind === 'checkin' && a.setAside).length
    record('checkin', {
      lat: coords.latitude, lng: coords.longitude, accuracyM: accuracy, distanceM: distance, insideFence: distance <= stop.fenceM,
    }, `${id}:checkin:${earlier}`)
  })

  const openMap = () => {
    const at = `${stop.lat},${stop.lng}`
    const map = Platform.select({ android: `geo:${at}?q=${at}`, ios: `https://maps.apple.com/?q=${at}` })
    Linking.openURL(map ?? `https://www.openstreetmap.org/?mlat=${stop.lat}&mlon=${stop.lng}#map=17/${stop.lat}/${stop.lng}`)
      .catch(() => setProblem('There is no map app on this phone'))
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.body} scrollEnabled={!signing} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <View style={{ backgroundColor: blue, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 20, gap: 4 }}>
        <Text style={[s.partTitle, { color: '#fff', fontSize: 27, lineHeight: 34 }]}>{stop.customer}</Text>
        <Text style={[s.text, { color: '#fff' }]}>{stop.address}</Text>
        {stop.window ? <Text style={[s.strong, { color: '#fff' }]}>{stop.window}</Text> : null}
      </View>
      {stop.movedAway ? <Notice id="moved" title="The office moved this stop to someone else" text="What you recorded is kept and sent. The office decides if it counts." /> : null}
      {stop.status === 'cancelled' ? <Notice id="cancelled" title="The office cancelled this stop" text="If you were there, what you recorded is kept and sent." /> : null}
      {setAside > 0 ? <Notice id="set-aside" title="The office changed this stop after you worked on it" text="Your earlier records are kept at the office. Look at the address and the checklist, then do this stop as it stands now." /> : null}
      {problem ? <View accessibilityRole="alert" style={{ backgroundColor: red, paddingHorizontal: 20, paddingVertical: 14 }}><Text testID="problem" style={[s.strong, { color: '#fff' }]}>{problem}</Text></View> : null}

      <View style={[s.part, { gap: 14 }]}>
        {stop.instructions ? <Text style={s.text}>{stop.instructions}</Text> : null}
        <Button id="map" quiet icon="pin" title="Open in maps" onPress={openMap} />
      </View>

      <Part title="Check in" state={checkin ? (checkin.insideFence ? 'At the stop' : 'Not at the stop') : undefined} done={checkin?.insideFence}>
        {checkin
          ? <Text testID="checkin-result" style={[s.text, !checkin.insideFence && { color: red }]}>
              {checkin.distanceM} m from the stop, the phone is sure to {checkin.accuracyM} m. {checkin.insideFence ? 'Inside' : 'Outside'} the {stop.fenceM} m circle.
            </Text>
          : <Button id="checkin" title={busy === 'checkin' ? 'Finding your position…' : 'Check in here'} disabled={busy !== null} onPress={() => void checkIn()} />}
      </Part>

      {stop.checklist.length > 0 ? (
        <Part title="Checklist" state={`${ticked} of ${stop.checklist.length}`} done={ticked === stop.checklist.length}>
          <View>
            {stop.checklist.map((item, i) => (
              <Pressable key={item} testID={`check-${i}`} accessibilityRole="checkbox" accessibilityState={{ checked: !!checked.get(item) }} accessibilityLabel={item}
                style={({ pressed }) => [s.row, { minHeight: 56, paddingVertical: 8 }, pressed && { opacity: 0.6 }]}
                onPress={() => void save('check', () => {
                  // A double tap would tick and untick. The second tap within half a second is not meant.
                  const at = performance.now()
                  if (lastTick.current.item === item && at - lastTick.current.at < 500) return
                  lastTick.current = { item, at }
                  const times = everything.filter((a) => a.kind === 'check' && (a.payload as Payloads['check']).item === item).length
                  record('check', { item, checked: !checked.get(item) }, `${id}:check:${item}:${times}`)
                })}>
                <View style={{ width: 32, height: 32, borderRadius: 6, borderWidth: 2.5, borderColor: checked.get(item) ? green : ink, backgroundColor: checked.get(item) ? green : '#fff', alignItems: 'center', justifyContent: 'center' }}>
                  {checked.get(item) ? <Icon name="check" color="#fff" /> : null}
                </View>
                <Text style={[s.text, { flex: 1 }]}>{item}</Text>
              </Pressable>
            ))}
          </View>
        </Part>
      ) : null}

      <Part title="Photos" state={photos.length > 0 ? `${photos.length} taken` : undefined} done={photos.length > 0}>
        {photos.length > 0 ? (
          <View style={[s.row, { flexWrap: 'wrap' }]}>
            {photos.map((a) => a.photo && <Image key={a.id} accessibilityLabel="Proof photo" source={{ uri: photoUri(a.photo.file) }} style={{ width: 98, height: 98, borderRadius: 6, backgroundColor: ground }} />)}
          </View>
        ) : null}
        <Button id="photo" quiet icon="camera" title={busy === 'photo' ? 'Saving the photo…' : photos.length > 0 ? 'Take another photo' : 'Take a photo'} disabled={busy !== null} onPress={() => void takePhoto()} />
      </Part>

      <Part title="Signature" state={signed ? `Signed by ${signed.signedBy}` : undefined} done>
        {signed ? null : (
          <>
            <Field testID="signed-by" accessibilityLabel="Name of the person signing" placeholder="Name of the person signing" autoCapitalize="words" autoCorrect={false} maxLength={LIMITS.signedBy} onChangeText={setSignedBy} />
            <SignaturePad key={padNo} onChange={setSignature} onActive={setSigning} />
            <View style={s.row}>
              <View style={{ flex: 1 }}><Button id="clear-signature" quiet title="Clear" disabled={!signature} onPress={() => { setSignature(''); setPadNo(padNo + 1) }} /></View>
              <View style={{ flex: 2 }}><Button id="save-signature" title="Save signature" disabled={!signature.includes('L') || !signedBy.trim()}
                onPress={() => void save('signature', () => {
                  // If the office gave the stop back, a second signature is a new one.
                  const earlier = everything.filter((a) => a.kind === 'signature' && a.setAside).length
                  record('signature', { signedBy: signedBy.trim(), path: signature }, `${draft.current.signature}:${earlier}`)
                  setSignature('')
                  setSignedBy('')
                })} /></View>
            </View>
          </>
        )}
      </Part>

      <Part title="Note for the office">
        {of('note').map((a) => <Text key={a.id} style={s.text}>{(a.payload as Payloads['note']).text}</Text>)}
        <Field key={noteNo} testID="note" accessibilityLabel="Note for the office" style={[s.input, { minHeight: 84, textAlignVertical: 'top' }]} multiline placeholder="Anything they should know" maxLength={LIMITS.text}
          onChangeText={(text) => {
            // A new note starts at the first letter, not at "save": a second tap on save still has the old id.
            if (note === '') draft.current.note = Crypto.randomUUID()
            setNote(text)
          }} />
        <Button id="save-note" quiet title="Save note" disabled={!note.trim()} onPress={() => void save('note', () => {
          record('note', { text: note.trim() }, draft.current.note)
          setNote('')
          setNoteNo(noteNo + 1)
        })} />
      </Part>

      <View style={[s.form, { paddingTop: 24, gap: 12 }]}>
        {closed ? (
          <>
            <Text testID="closed" style={[s.partTitle, { color: closed.kind === 'finish' ? green : red }]}>{closed.kind === 'finish' ? 'Finished' : 'Could not complete'}</Text>
            <Text testID="closed-where" style={s.text}>
              {closed.state === 'attention' ? 'The office system refused this. See "Waiting to be sent".'
                : closed.state === 'waiting' ? 'Saved on this phone. It is sent when the app is open and has a connection.'
                  : now.tone === 'asked' ? 'The office has it and decides if it counts.' : 'The office has it.'}
            </Text>
          </>
        ) : now.tone === 'done' || now.tone === 'not_done' ? <Text style={s.partTitle}>{now.label}</Text> : (
          <>
            {missing ? <Text testID="missing" style={s.small}>Still open: {missing}</Text> : null}
            <Button id="finish" title="Finish this stop" disabled={busy !== null} onPress={() => void save('finish', () => { record('finish', {}, '') })} />
            {reason === null ? <Button id="cannot" quiet title="Could not complete" onPress={() => setReason('')} /> : (
              <View style={{ gap: 12, paddingTop: 12 }}>
                <Text style={s.strong}>Why could it not be done?</Text>
                <View style={[s.row, { flexWrap: 'wrap' }]}>
                  {REASONS.map((text) => (
                    <Pressable key={text} accessibilityRole="button" onPress={() => { setReason(text); setPicked({ no: picked.no + 1, text }) }} style={{ minHeight: 48, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 6, borderWidth: 1.5, borderColor: reason === text ? blue : '#8796a3', backgroundColor: reason === text ? '#e2ebf5' : '#fff' }}>
                      <Text style={s.text}>{text}</Text>
                    </Pressable>
                  ))}
                </View>
                <Field key={picked.no} start={picked.text} testID="reason" accessibilityLabel="Reason" placeholder="Or write the reason" maxLength={LIMITS.reason} onChangeText={setReason} />
                <Button id="could-not" title="Save as could not complete" disabled={!reason.trim() || busy !== null}
                  onPress={() => void save('could_not', () => { record('could_not', { reason: reason.trim() }, '') })} />
              </View>
            )}
          </>
        )}
      </View>
    </ScrollView>
  )
}
