import { useEffect, useRef } from 'react';
import { Animated, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * 非阻塞 toast（issue #131）：替代正向/中性时刻的打断式系统 Alert（peak-end 双杀修复）。
 * 消息置入即淡入上浮，2.4s 后自动淡出并回调 onDone 清空状态；错误仍走 Alert（需要明确注意）。
 * 纯展示组件：状态由调用方持有（message 换值即重播），components 不 import services。
 */
export function Toast(props: { message: string | null; onDone(): void }) {
  const insets = useSafeAreaInsets();
  const anim = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!props.message) return;
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 180, useNativeDriver: true }).start();
    timer.current = setTimeout(() => {
      Animated.timing(anim, { toValue: 0, duration: 220, useNativeDriver: true }).start(() => props.onDone());
    }, 2400);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- anim/onDone 均稳定，仅需随消息重播
  }, [props.message]);

  if (!props.message) return null;
  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      accessibilityLabel={props.message}
      accessibilityRole="alert"
      pointerEvents="none"
      className="absolute left-8 right-8 items-center"
      style={{
        bottom: insets.bottom + 96,
        opacity: anim,
        transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
      }}
    >
      <View className="rounded-full bg-playerbar px-5 py-2.5 dark:bg-playerbar-night">
        <Text numberOfLines={2} className="text-center text-xs text-paper">
          {props.message}
        </Text>
      </View>
    </Animated.View>
  );
}
