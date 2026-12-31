import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef } from 'react';
import { Animated, Modal, Pressable, Text, View, useColorScheme } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { inlineColor } from '@/domain/palette';
import { useI18n } from '@/hooks/use-i18n';

export interface ActionSheetItem {
  key: string;
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  destructive?: boolean;
  /** 当前选中项（issue #135 直选弹层）：行首朱砂 ✓，替代循环按钮的「盲猜下一档」 */
  selected?: boolean;
  onPress(): void;
}

/**
 * 底部操作面板（issue #130）：替代多按钮系统 Alert——系统 Alert 无图标无分组、
 * 单手不可达且按钮越多越埋没主操作。与 voice-picker-sheet 同一「Modal+底部升起」语汇；
 * 主操作 ≤4 项，编辑类走二级面板。backdrop 点击或取消行关闭； destructive 项红色标识。
 * 纯展示组件：条目与回调由调用方组装。
 */
export function ActionSheet(props: {
  visible: boolean;
  title?: string;
  items: ActionSheetItem[];
  onClose(): void;
}) {
  const { t } = useI18n();
  const colorScheme = useColorScheme();
  const insets = useSafeAreaInsets();
  const anim = useRef(new Animated.Value(0)).current;
  const iconColor = inlineColor('ink', colorScheme);
  const accentColor = inlineColor('accent', colorScheme);

  useEffect(() => {
    if (props.visible) Animated.timing(anim, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    else anim.setValue(0);
  }, [props.visible, anim]);

  return (
    <Modal visible={props.visible} transparent animationType="none" onRequestClose={props.onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.cancel')}
          className="absolute inset-0"
          onPress={props.onClose}
        />
        <Animated.View
          className="rounded-t-3xl bg-paper px-4 dark:bg-paper-night"
          style={{
            paddingBottom: insets.bottom + 8,
            transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [420, 0] }) }],
          }}
        >
          {props.title ? (
            <Text className="pt-4 text-center text-xs text-muted dark:text-muted-night" numberOfLines={1}>
              {props.title}
            </Text>
          ) : null}
          <View className="mt-2 gap-1">
            {props.items.map((item) => (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                className="flex-row items-center gap-3 rounded-xl px-4 py-3 active:bg-raised dark:active:bg-raised-night"
                onPress={() => {
                  props.onClose();
                  item.onPress();
                }}
              >
                {item.selected ? (
                  <Ionicons name="checkmark-circle" size={17} color={accentColor} />
                ) : item.icon ? (
                  <Ionicons name={item.icon} size={18} color={item.destructive ? accentColor : iconColor} />
                ) : null}
                <Text
                  className={`text-sm ${item.destructive ? 'text-danger dark:text-danger-night' : 'text-ink dark:text-ink-night'} ${item.selected ? 'font-semibold' : ''}`}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.cancel')}
            className="mt-2 items-center rounded-xl bg-raised py-3 active:bg-card dark:bg-raised-night dark:active:bg-card-night"
            onPress={props.onClose}
          >
            <Text className="text-sm font-semibold text-ink dark:text-ink-night">{t('common.cancel')}</Text>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
}
