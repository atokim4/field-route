import { useRef, useState } from 'react'
import { PanResponder, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { ink } from './ui'

/**
 * Finger strokes as one SVG path. `onChange` gets it each time the finger lifts.
 * `onActive` is for the page around it: on iOS it scrolls along with the finger unless it is told not to.
 */
export function SignaturePad({ onChange, onActive }: { onChange: (path: string) => void; onActive: (yes: boolean) => void }) {
  const [path, setPath] = useState('')
  const current = useRef('')
  const point = (e: { nativeEvent: { locationX: number; locationY: number } }) =>
    `${e.nativeEvent.locationX.toFixed(1)} ${e.nativeEvent.locationY.toFixed(1)}`
  const add = (part: string) => { current.current += part; setPath(current.current) }
  const lifted = () => { onActive(false); onChange(current.current) }
  const [pan] = useState(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => { onActive(true); add(`M${point(e)}`) },
    onPanResponderMove: (e) => add(`L${point(e)}`),
    onPanResponderRelease: lifted,
    onPanResponderTerminate: lifted,
  }))
  return (
    <View testID="signature-pad" {...pan.panHandlers} style={{ height: 180, borderWidth: 1, borderColor: '#8796a3', borderRadius: 6, backgroundColor: '#fff' }}>
      <Svg width="100%" height="100%" pointerEvents="none"><Path d={path || 'M0 0'} stroke={ink} strokeWidth={2.5} fill="none" /></Svg>
    </View>
  )
}
