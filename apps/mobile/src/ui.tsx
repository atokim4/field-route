import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import Svg, { Path } from 'react-native-svg'

// Road signs: white on blue, black on yellow. Read outdoors, at arm's length, with gloves on.
export const blue = '#0b4a8f'
export const ink = '#14202b'
export const muted = '#50606e'
export const line = '#ccd5dd'
export const ground = '#eef2f5'
export const green = '#0c6b48'
export const red = '#a8321a'
/** Only for things that still need somebody: not sent yet, or for the office to decide. */
export const yellow = '#ffd21f'

export const font = { regular: 'Overpass_400Regular', semi: 'Overpass_600SemiBold', heavy: 'Overpass_800ExtraBold' }

const ICONS = {
  check: 'M5 12.5l4.5 4.5L19 7.5', cross: 'M6.5 6.5l11 11M17.5 6.5l-11 11', camera: 'M3.5 8h4l1.5-2.5h6L16.5 8h4v11h-17zM12 10a3.2 3.2 0 1 0 0 6.4a3.2 3.2 0 1 0 0-6.4',
  chevron: 'M9 5.5l6.5 6.5L9 18.5', pin: 'M12 21s6.5-6 6.5-11a6.5 6.5 0 1 0-13 0c0 5 6.5 11 6.5 11zM12 7.7a2.3 2.3 0 1 0 0 4.6a2.3 2.3 0 1 0 0-4.6',
}
export function Icon({ name, color = ink, size = 24 }: { name: keyof typeof ICONS; color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={ICONS[name]} stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

export function Button(p: { title: string; onPress: () => void; id: string; icon?: keyof typeof ICONS; quiet?: boolean; disabled?: boolean }) {
  const color = p.quiet ? blue : '#fff'
  return (
    <Pressable testID={p.id} accessibilityRole="button" accessibilityState={{ disabled: !!p.disabled }} disabled={p.disabled} onPress={p.onPress}
      style={({ pressed }) => [s.button, p.quiet && s.quiet, pressed && { opacity: 0.7 }, p.disabled && { opacity: 0.4 }]}>
      {p.icon ? <Icon name={p.icon} color={color} /> : null}
      <Text style={[s.buttonText, { color }]}>{p.title}</Text>
    </Pressable>
  )
}

/**
 * A text field that keeps its own text and only reports it. With `value`, React Native writes every letter back into the field,
 * and on iOS that can move the cursor while somebody types fast: "A.r Custome" (facebook/react-native#44157).
 * To empty it or to put another text in, give it a new `key`.
 */
export function Field({ start = '', ...props }: Omit<TextInputProps, 'value' | 'defaultValue'> & { start?: string }) {
  const [first] = useState(start) // a changing defaultValue would be written back as well
  return <TextInput style={s.input} placeholderTextColor={muted} {...props} defaultValue={first} />
}

/** One part of a stop: what it is on the left, where it stands on the right. */
export function Part(p: { title: string; state?: string; done?: boolean; children?: ReactNode }) {
  return (
    <View style={s.part}>
      <View style={s.partHead}>
        <Text accessibilityRole="header" style={s.partTitle}>{p.title}</Text>
        {p.state ? <Text style={[s.small, p.done && { color: green, fontFamily: font.semi }]}>{p.state}</Text> : null}
      </View>
      {p.children}
    </View>
  )
}

/** Something the worker should know before going on. */
export function Notice(p: { id: string; title: string; text?: string }) {
  return (
    <View testID={p.id} accessibilityRole="alert" style={s.notice}>
      <Text style={s.strong}>{p.title}</Text>
      {p.text ? <Text style={[s.small, { color: ink }]}>{p.text}</Text> : null}
    </View>
  )
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  body: { paddingBottom: 48 },
  form: { padding: 20, gap: 8 },
  part: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 20, gap: 12, borderBottomWidth: 1, borderColor: line },
  partHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  partTitle: { fontFamily: font.heavy, fontSize: 19, lineHeight: 26, color: ink },
  text: { fontFamily: font.regular, fontSize: 17, color: ink, lineHeight: 24 },
  strong: { fontFamily: font.semi, fontSize: 17, color: ink, lineHeight: 24 },
  small: { fontFamily: font.regular, fontSize: 15, color: muted, lineHeight: 21, flexShrink: 1 },
  notice: { backgroundColor: yellow, paddingHorizontal: 20, paddingVertical: 14, gap: 2 },
  input: { fontFamily: font.regular, borderWidth: 1, borderColor: '#8796a3', borderRadius: 6, paddingHorizontal: 14, paddingVertical: 12, minHeight: 52, fontSize: 17, color: ink, backgroundColor: '#fff' },
  button: { minHeight: 56, borderRadius: 6, backgroundColor: blue, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  quiet: { backgroundColor: '#e2ebf5' },
  buttonText: { fontFamily: font.semi, fontSize: 17, lineHeight: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
})
