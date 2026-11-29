import { useEffect } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { View } from 'react-native';

/**
 * 平滑进度条（issue #131）：800ms 轮询的跳变进度经 reanimated withTiming 补间，
 * 视觉上变为连续爬升，修复「生成等待」这个情绪谷底的观感。
 * 纯展示组件：进度由调用方传入（0..total 段数，内部换算百分比）。
 */
export function SmoothProgressBar(props: { progress: number; total: number }) {
  const pct = useSharedValue((props.progress / Math.max(props.total, 1)) * 100);

  useEffect(() => {
    pct.value = withTiming((props.progress / Math.max(props.total, 1)) * 100, { duration: 650 });
  }, [props.progress, props.total, pct]);

  const fill = useAnimatedStyle(() => ({ width: `${pct.value}%` }));

  return (
    <View className="mt-2 h-2 rounded-full bg-raised dark:bg-card-night">
      <Animated.View style={[fill]} className="h-2 rounded-full bg-accent dark:bg-accent-night" />
    </View>
  );
}
