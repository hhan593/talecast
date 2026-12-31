import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, FlatList, Modal, Pressable, Text, TextInput, useColorScheme, View } from 'react-native';

import { inlineColor } from '@/domain/palette';
import type { VoiceRecord } from '@/domain/types';
import { useI18n } from '@/hooks/use-i18n';

/** 试听波形（issue #132，reactbits Waves 理念产品化）：三根正弦柱随预览态跳动 */
function WaveBars() {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 1, duration: 320, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 0, duration: 320, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [anim]);
  return (
    <View className="flex-row items-end gap-0.5">
      {[0, 1, 2].map((i) => (
        <Animated.View
          key={i}
          className="h-3.5 w-0.5 rounded-full bg-accent"
          style={{
            transform: [
              { scaleY: anim.interpolate({ inputRange: [0, 1], outputRange: i === 1 ? [0.4, 1] : [1, 0.4] }) },
            ],
          }}
        />
      ))}
    </View>
  );
}

export function VoicePickerSheet(props: {
  visible: boolean;
  title: string;
  voices: VoiceRecord[];
  refreshing?: boolean;
  /** 当前绑定音色：行内打勾 + 高亮底（issue #132，修「不知道现在用的是哪个」） */
  selectedVoiceId?: string | null;
  /** 行内试听：传入即显示播放钮；预览中该行显示跳动波形 */
  onPreview?: (voice: VoiceRecord) => void;
  previewingVoiceId?: string | null;
  onSelect: (voice: VoiceRecord) => void;
  onClose: () => void;
  onRefresh?: () => void;
}) {
  const { t } = useI18n();
  const colorScheme = useColorScheme();
  const accentColor = inlineColor('accent', colorScheme);
  const [query, setQuery] = useState('');
  // issue #300：页面常挂载、靠 visible 显隐——关闭时清空搜索词，否则残留到下一次打开
  const close = () => {
    setQuery('');
    props.onClose();
  };
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return props.voices;
    return props.voices.filter(
      (voice) => voice.name.toLowerCase().includes(q) || voice.voiceId.toLowerCase().includes(q),
    );
  }, [props.voices, query]);

  return (
    <Modal visible={props.visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 justify-end bg-black/50" onPress={close}>
        <Pressable className="max-h-[80%] rounded-t-2xl bg-card dark:bg-card-night" onPress={() => undefined}>
          <View className="border-b border-line px-4 pb-3 pt-4 dark:border-line-night">
            <View className="flex-row items-center justify-between">
              <Text className="text-base font-semibold text-ink dark:text-ink-night">{props.title}</Text>
              <Pressable onPress={close}>
                <Text className="text-sm text-muted dark:text-muted-night">{t('voices.close')}</Text>
              </Pressable>
            </View>
            <TextInput
              className="mt-3 rounded-lg border border-line px-3 py-2 text-sm text-ink dark:border-line-night dark:text-ink-night"
              placeholder={t('voices.search')}
              value={query}
              onChangeText={setQuery}
            />
            {props.onRefresh ? (
              <Pressable className="mt-2 self-start" disabled={props.refreshing} onPress={props.onRefresh}>
                <Text className="text-xs text-accent dark:text-accent-night">
                  {props.refreshing ? t('voices.refreshing') : t('voices.refresh')}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <FlatList
            className="px-3 py-2"
            data={filtered}
            keyExtractor={(item) => item.voiceId}
            renderItem={({ item }) => {
              const selected = props.selectedVoiceId === item.voiceId;
              const previewing = props.previewingVoiceId === item.voiceId;
              return (
                <View
                  className={`mb-1 flex-row items-center gap-1 rounded-xl py-1 pl-2 pr-1 ${
                    selected ? 'bg-accent-soft dark:bg-accent-nightsoft' : ''
                  }`}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${item.name}${selected ? `, ${t('characters.currentVoice')}` : ''}`}
                    className="flex-1 flex-row items-center gap-2 py-1.5"
                    onPress={() => {
                      props.onSelect(item);
                      close();
                    }}
                  >
                    {selected ? (
                      <Ionicons name="checkmark-circle" size={16} color={accentColor} />
                    ) : null}
                    <View className="flex-1">
                      <Text className="font-semibold text-ink dark:text-ink-night">{item.name}</Text>
                      <Text className="mt-0.5 text-[10px] text-faint dark:text-faint-night">{item.voiceId}</Text>
                      {item.description ? (
                        <Text className="mt-0.5 text-xs text-muted dark:text-muted-night" numberOfLines={1}>
                          {item.description}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                  {props.onPreview ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${t('voices.preview')}：${item.name}`}
                      className="h-9 w-9 items-center justify-center rounded-lg"
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      onPress={() => props.onPreview?.(item)}
                    >
                      {previewing ? <WaveBars /> : <Ionicons name="volume-high-outline" size={18} color={accentColor} />}
                    </Pressable>
                  ) : null}
                </View>
              );
            }}
            ListEmptyComponent={
              <View className="items-center py-10">
                <Text className="text-center text-sm text-muted dark:text-muted-night">
                  {t('voices.empty')}
                </Text>
              </View>
            }
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}
