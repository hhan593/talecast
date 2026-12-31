import { useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type GestureResponderEvent } from 'react-native';

/**
 * 阅读器章节拖动条（v0.8.0 P1-②）：纯 Responder 手势实现（不引入原生 Slider 依赖）。
 * 拖动中 onPreview 实时回报位置（父级显示章名预览），松手 onCommit 跳章。
 *
 * 收听进度（A11）：面板内的拖动条会落在可滚动容器里，默认的
 * onResponderTerminationRequest 允许父级（ScrollView）在移动中夺走 responder，
 * 表现为拖到一半松手/手柄回弹；这里显式拒绝让出，保证整段拖动连续。
 */
interface ReaderSliderProps {
  /** 当前值（0 起） */
  value: number;
  /** 最大值（章节数-1；章内进度条传章内偏移跨度；0 时禁用拖动） */
  max: number;
  trackColor: string;
  fillColor: string;
  thumbColor: string;
  /** 触控条高度（默认 36；收听进度条放大触控区） */
  height?: number;
  /** 无障碍朗读名（issue #278）：读屏聚焦时播报「这是什么滑块」 */
  accessibilityLabel?: string;
  /** 读屏单步调整量（issue #278）：默认 max/20，至少 1 */
  step?: number;
  /** 拖动中（含按下）实时位置 */
  onPreview(index: number): void;
  /** 松手提交跳转 */
  onCommit(index: number): void;
}

const THUMB_SIZE = 14;

export function ReaderSlider(props: ReaderSliderProps) {
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [dragIndex, setDragIndex] = useState(0);
  const committed = useRef(false);

  const clamp = useMemo(
    () => (x: number) => {
      if (width <= 0 || props.max <= 0) return props.value;
      const ratio = Math.min(Math.max(x / width, 0), 1);
      return Math.round(ratio * props.max);
    },
    [width, props.max, props.value],
  );

  const indexFrom = (event: GestureResponderEvent): number =>
    clamp(event.nativeEvent.locationX);

  const responderProps = {
    onStartShouldSetResponder: () => props.max > 0,
    onMoveShouldSetResponder: () => props.max > 0,
    onResponderGrant: (event: GestureResponderEvent) => {
      if (props.max <= 0) return;
      committed.current = false;
      const index = indexFrom(event);
      setDragging(true);
      setDragIndex(index);
      props.onPreview(index);
    },
    onResponderMove: (event: GestureResponderEvent) => {
      if (props.max <= 0) return;
      const index = indexFrom(event);
      setDragIndex(index);
      props.onPreview(index);
    },
    onResponderRelease: (event: GestureResponderEvent) => {
      if (props.max <= 0) return;
      setDragging(false);
      if (committed.current) return;
      committed.current = true;
      props.onCommit(indexFrom(event));
    },
    // 拖动条在 ScrollView 内：不接受父级夺权，否则移动几像素就被判成滚动
    onResponderTerminationRequest: () => false,
    // 手势被系统打断（来电/通知）时按最后预览位置提交，避免父级预览态卡住或跳转丢失
    onResponderTerminate: () => {
      if (props.max <= 0) return;
      setDragging(false);
      if (committed.current) return;
      committed.current = true;
      props.onCommit(dragIndex);
    },
  };

  const activeIndex = dragging ? dragIndex : props.value;
  const ratio = props.max <= 0 ? 0 : Math.min(Math.max(activeIndex / props.max, 0), 1);

  // 读屏单步调整（issue #278）：按 step 夹紧后在 [0, max] 内移动，再走与手势松手同一条提交路径
  const step = Math.max(1, props.step ?? Math.round(props.max / 20));
  const commitByStep = (direction: 1 | -1) => {
    if (props.max <= 0) return;
    const next = Math.min(Math.max(activeIndex + direction * step, 0), props.max);
    if (next === activeIndex) return;
    props.onPreview(next);
    props.onCommit(next);
  };

  return (
    <View
      style={[styles.trackWrap, props.height !== undefined ? { height: props.height } : null]}
      hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessibilityRole="adjustable"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityValue={{ min: 0, max: Math.max(props.max, 0), now: activeIndex }}
      accessibilityState={{ disabled: props.max <= 0 }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'increment') commitByStep(1);
        else if (event.nativeEvent.actionName === 'decrement') commitByStep(-1);
      }}
      {...responderProps}
    >
      <View style={[styles.track, { backgroundColor: props.trackColor }]} />
      <View
        style={[
          styles.fill,
          { backgroundColor: props.fillColor, width: `${ratio * 100}%` as `${number}%` },
        ]}
      />
      <View
        style={[
          styles.thumb,
          { backgroundColor: props.thumbColor, left: `${ratio * 100}%` as `${number}%` },
          dragging ? styles.thumbActive : null,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  trackWrap: {
    flex: 1,
    height: 36,
    justifyContent: 'center',
  },
  track: {
    height: 3,
    borderRadius: 1.5,
    overflow: 'hidden',
  },
  fill: {
    position: 'absolute',
    left: 0,
    height: 3,
    borderRadius: 1.5,
  },
  thumb: {
    position: 'absolute',
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    marginLeft: -THUMB_SIZE / 2,
  },
  thumbActive: {
    transform: [{ scale: 1.3 }],
  },
});
