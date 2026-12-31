import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, useColorScheme, View } from 'react-native';

import { useServices } from '@/container';

import { inlineColor } from '@/domain/palette';
import { errorMessage } from '@/domain/result';
import { useI18n } from '@/hooks/use-i18n';

/**
 * 文本模型配置（设置页视觉重构：从设置页就地折叠改为此独立页下钻）。
 * 端点 / 模型名 / 密钥仍走 settings service（密钥只进 SecureStore，不回显）。
 */
export default function LlmSettingsScreen() {
  const services = useServices();
  const { t } = useI18n();
  const colorScheme = useColorScheme();
  const inkColor = inlineColor('ink', colorScheme);
  const placeholderColor = inlineColor('muted', colorScheme);

  const [endpoint, setEndpoint] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const config = await services.settings.getLlmConfig();
      setEndpoint(config.endpoint ?? '');
      setModel(config.model ?? '');
      setHasApiKey(config.hasApiKey);
    } catch (error) {
      // issue #296：读取失败也要复位 loading，不能永远停在转圈
      setNotice(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [services]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const save = useCallback(() => {
    void (async () => {
      if (endpoint.trim().length === 0 || model.trim().length === 0) {
        setNotice(t('settings.endpointRequired'));
        return;
      }
      try {
        await services.settings.saveLlmConfig({ endpoint, model, apiKey });
        setApiKey(''); // 不回显密钥
        await reload();
        setNotice(t('settings.saved'));
      } catch (error) {
        // issue #296：写库/写密钥抛错必须可见，不能从 void IIFE 泄漏未处理拒绝
        setNotice(errorMessage(error));
      }
    })();
  }, [endpoint, model, apiKey, reload, services, t]);

  return (
    <ScrollView className="flex-1 bg-paper dark:bg-paper-night" contentContainerClassName="px-4 pb-10 pt-14">
      <View className="flex-row items-center gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          className="h-9 w-9 items-center justify-center"
          onPress={() => router.back()}
        >
          <Ionicons name="chevron-back" size={22} color={inkColor} />
        </Pressable>
        <Text className="flex-1 font-serif text-2xl font-bold text-ink dark:text-ink-night" numberOfLines={1}>
          {t('settings.llmPageTitle')}
        </Text>
      </View>
      <Text className="mt-2 text-xs leading-5 text-muted dark:text-muted-night">{t('settings.llmHint')}</Text>

      {loading ? (
        <ActivityIndicator className="mt-8" />
      ) : (
        <View className="mt-4 gap-6">
          <View className="rounded-xl bg-card p-4 dark:bg-card-night">
            <View className="gap-4">
              <View>
                <Text className="mb-1.5 text-xs text-muted dark:text-muted-night">{t('settings.endpoint')}</Text>
                <TextInput
                  className="rounded-lg border border-line bg-paper px-3 py-2.5 text-sm text-ink dark:border-line-night dark:bg-paper-night dark:text-ink-night"
                  value={endpoint}
                  onChangeText={setEndpoint}
                  placeholder="https://api.example.com/v1"
                  placeholderTextColor={placeholderColor}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <View>
                <Text className="mb-1.5 text-xs text-muted dark:text-muted-night">{t('settings.model')}</Text>
                <TextInput
                  className="rounded-lg border border-line bg-paper px-3 py-2.5 text-sm text-ink dark:border-line-night dark:bg-paper-night dark:text-ink-night"
                  value={model}
                  onChangeText={setModel}
                  placeholder={t('settings.modelPlaceholder')}
                  placeholderTextColor={placeholderColor}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <View>
                <Text className="mb-1.5 text-xs text-muted dark:text-muted-night">
                  {t('settings.apiKeyState', {
                    state: hasApiKey ? t('settings.apiKeySet') : t('settings.apiKeyUnset'),
                  })}
                </Text>
                <TextInput
                  className="rounded-lg border border-line bg-paper px-3 py-2.5 text-sm text-ink dark:border-line-night dark:bg-paper-night dark:text-ink-night"
                  value={apiKey}
                  onChangeText={setApiKey}
                  placeholder={hasApiKey ? '••••••••' : 'sk-...'}
                  placeholderTextColor={placeholderColor}
                  secureTextEntry
                  autoCapitalize="none"
                />
              </View>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            className="items-center rounded-xl bg-accent py-3 active:bg-accent-deep"
            onPress={save}
          >
            <Text className="text-sm font-semibold text-white">{t('settings.save')}</Text>
          </Pressable>

          {notice ? <Text className="text-xs leading-5 text-muted dark:text-muted-night">{notice}</Text> : null}
        </View>
      )}
    </ScrollView>
  );
}
