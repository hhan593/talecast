import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  useColorScheme,
  View,
} from 'react-native';

import { useServices } from '@/container';

import { inlineColor } from '@/domain/palette';
import { errorMessage } from '@/domain/result';
import Constants from 'expo-constants';

import { useI18n } from '@/hooks/use-i18n';
import { useUpdatePrompt } from '@/hooks/use-update-prompt';

/** 与 services/stats.ReadingStats 同构（架构守卫：app 不 import services，类型本地投影） */
interface ReadingStats {
  todayMs: number;
  todayChars: number;
  totalMs: number;
  date: string;
}

const SECTION_ICONS = {
  settings: 'settings-outline',
  reader: 'book-outline',
  data: 'save-outline',
  service: 'cloud-outline',
  about: 'information-circle-outline',
} as const;

const ROW_ICONS = {
  volume: 'volume-high-outline',
  expand: 'expand-outline',
  sound: 'musical-notes-outline',
  highlight: 'color-wand-outline',
  rotation: 'tablet-portrait-outline',
  autoplay: 'play-forward-outline',
  pregen: 'sparkles-outline',
  bug: 'bug-outline',
  trash: 'trash-outline',
  radio: 'radio-outline',
  options: 'options-outline',
} as const;

type SectionIcon = keyof typeof SECTION_ICONS;
type RowIcon = keyof typeof ROW_ICONS;

/**
 * 设置页视觉重构（2026-12-03）：品牌头 + 统计双卡提前 + 卡片化分区 + 图标行 + 分段控件。
 * 沿用墨韵纸感 token；LLM 配置下钻独立页 app/settings/llm.tsx（点「文本模型 ›」进入）。
 * 功能单元与重构前一一对应：语言、检查更新、阅读开关、统计、备份、错误日志、用量。
 */
export default function SettingsScreen() {
  const services = useServices();
  const { t, changeLanguage } = useI18n();
  const { checkAndPrompt, installPhase, installProgress } = useUpdatePrompt();
  const colorScheme = useColorScheme();
  const muted = inlineColor('muted', colorScheme);
  const accentColor = inlineColor('accent', colorScheme);
  const switchOff = inlineColor('switchOff', colorScheme);

  const [updateChecking, setUpdateChecking] = useState(false);
  const [stats, setStats] = useState<ReadingStats | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [volumeKeyTurn, setVolumeKeyTurn] = useState(false);
  const [immersive, setImmersive] = useState(true);
  const [pageSound, setPageSound] = useState(false);
  const [wordKaraoke, setWordKaraoke] = useState(false);
  const [allowRotation, setAllowRotation] = useState(false);
  const [autoNext, setAutoNext] = useState(true);
  const [autoPregen, setAutoPregen] = useState(true);
  const [appLanguage, setAppLanguage] = useState<'system' | 'zh' | 'en'>('system');
  const [crashEntries, setCrashEntries] = useState<{ at: number; source: string; message: string }[] | null>(null);
  const [hasLlmKey, setHasLlmKey] = useState(false);
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  // issue #308：设置页读取/写入失败统一提示（此前泄漏未处理拒绝且无回滚）
  const [loadError, setLoadError] = useState<string | null>(null);
  const [usage, setUsage] = useState<{ ttsOk: number; ttsFailed: number; llmOk: number; llmFailed: number } | null>(null);

  const reload = useCallback(async () => {
    try {
      const config = await services.settings.getLlmConfig();
      setHasLlmKey(config.hasApiKey);
      setUsage(await services.settings.getUsage());
      setStats(await services.stats.getStats());
      setVolumeKeyTurn((await services.settings.getSetting('volume-key-turn')) === 'on');
      setImmersive((await services.settings.getSetting('reader-immersive')) !== 'off');
      setPageSound((await services.settings.getSetting('reader-page-sound')) === 'on');
      setWordKaraoke((await services.settings.getSetting('word-karaoke')) === 'on');
      setAllowRotation((await services.settings.getSetting('reader-allow-rotation')) === 'on');
      setAutoNext((await services.settings.getSetting('auto-next-chapter')) !== 'off');
      setAutoPregen((await services.settings.getSetting('auto-pregen-next')) !== 'off');
      const lang = await services.settings.getSetting('app-language');
      setAppLanguage(lang === 'zh' || lang === 'en' ? lang : 'system');
      void services.crashLog.recent().then(setCrashEntries).catch(() => undefined);
      setLoadError(null);
    } catch (error) {
      // issue #308：读取失败提示可见，不让后续项停更、拒绝从 void reload() 泄漏
      setLoadError(errorMessage(error));
    }
  }, [services, setCrashEntries]);

  // issue #234：Tabs 设了 detachInactiveScreens:false，设置页不会卸载/重挂。
  // 改为聚焦即回读：从 LLM 子页返回、切 Tab 回来都能拿到最新的 API Key 状态/统计/用量。
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  /** 分区卡片头：小图标 + 组名 */
  const section = (icon: SectionIcon, label: string) => (
    <View className="mb-2 mt-5 flex-row items-center gap-2 px-1">
      <View className="h-5 w-5 items-center justify-center rounded-md bg-raised dark:bg-raised-night">
        <Ionicons name={SECTION_ICONS[icon]} size={12} color={accentColor} />
      </View>
      <Text className="text-xs font-semibold tracking-wide text-muted dark:text-muted-night">{label}</Text>
    </View>
  );

  /** 开关行：图标 + 标题 + 副标题 + Switch，点击统一由父 Pressable 处理 */
  const toggleRow = (
    key: string,
    icon: RowIcon,
    label: string,
    sub: string,
    value: boolean,
    setter: (next: boolean) => void,
    last = false,
  ) => {
    const toggle = () => {
      const next = !value;
      setter(next);
      // issue #308：写入失败回滚 UI 并提示，不能乐观切换后静默丢弃
      void services.settings.setSetting(key, next ? 'on' : 'off').catch((error: unknown) => {
        setter(!next);
        setLoadError(errorMessage(error));
      });
    };
    return (
      <Pressable
        key={key}
        accessibilityRole="switch"
        accessibilityState={{ checked: value }}
        className={`flex-row items-center gap-3 px-3.5 py-2.5 ${last ? '' : 'border-b border-line/60 dark:border-line-night/60'}`}
        onPress={toggle}
      >
        <Ionicons name={ROW_ICONS[icon]} size={17} color={muted} />
        <View className="flex-1">
          <Text className="text-sm text-ink dark:text-ink-night">{label}</Text>
          <Text className="mt-0.5 text-[11px] leading-4 text-muted dark:text-muted-night">{sub}</Text>
        </View>
        {/* issue #230：Switch 仅作视觉展示，外层包 pointerEvents="none" 让触摸穿透到父 Pressable；
            否则原生控件会吞掉开关本体上的触摸，空 onValueChange 导致点击无效 */}
        <View pointerEvents="none">
          <Switch
            value={value}
            onValueChange={() => undefined}
            trackColor={{ false: switchOff, true: accentColor }}
            thumbColor="#FFFFFF"
            ios_backgroundColor={switchOff}
            accessible={false}
          />
        </View>
      </Pressable>
    );
  };

  /** 导航行：图标 + 标题 + 副标题 + 值 + 箭头 */
  const navRow = (
    icon: RowIcon,
    label: string,
    sub: string,
    value: string | null,
    onPress: () => void,
    last = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      className={`flex-row items-center gap-3 px-3.5 py-2.5 ${last ? '' : 'border-b border-line/60 dark:border-line-night/60'}`}
      onPress={onPress}
    >
      <Ionicons name={ROW_ICONS[icon]} size={17} color={muted} />
      <View className="flex-1">
        <Text className="text-sm text-ink dark:text-ink-night">{label}</Text>
        <Text className="mt-0.5 text-[11px] leading-4 text-muted dark:text-muted-night">{sub}</Text>
      </View>
      {value ? <Text className="mr-1 text-[11px] text-muted dark:text-muted-night">{value}</Text> : null}
      <Ionicons name="chevron-forward" size={14} color={muted} />
    </Pressable>
  );

  return (
    <ScrollView className="flex-1 bg-paper dark:bg-paper-night" contentContainerClassName="px-4 pb-12 pt-14">
      {/* 品牌头 */}
      <View className="mb-4 flex-row items-center gap-3">
        <View className="h-11 w-11 items-center justify-center rounded-xl bg-accent">
          <Text className="font-serif text-xl text-white">墨</Text>
        </View>
        <View>
          <Text className="font-serif text-lg font-semibold text-ink dark:text-ink-night">TaleCast</Text>
          <Text className="mt-0.5 text-[11px] text-muted dark:text-muted-night">{t('settings.brandSub')}</Text>
        </View>
      </View>

      {loadError ? (
        <Text className="mb-3 rounded-lg bg-danger-soft p-3 text-xs text-danger dark:bg-danger-nightsoft dark:text-danger-night">
          {loadError}
        </Text>
      ) : null}

      {/* 统计双卡（提前到页首） */}
      <View className="flex-row gap-2">
        <View className="flex-1 rounded-xl border border-line bg-card px-3 py-2.5 dark:border-line-night dark:bg-card-night">
          <Text className="text-[11px] text-muted dark:text-muted-night">{t('settings.statToday')}</Text>
          <Text className="mt-1 font-serif text-xl font-semibold text-ink dark:text-ink-night">
            {Math.round((stats?.todayMs ?? 0) / 60000)}
            <Text className="ml-0.5 text-[11px] font-normal text-muted dark:text-muted-night">{t('settings.unitMin')}</Text>
          </Text>
        </View>
        <View className="flex-1 rounded-xl border border-line bg-card px-3 py-2.5 dark:border-line-night dark:bg-card-night">
          <Text className="text-[11px] text-muted dark:text-muted-night">{t('settings.statChars')}</Text>
          <Text className="mt-1 font-serif text-xl font-semibold text-ink dark:text-ink-night">
            {stats?.todayChars ?? 0}
            <Text className="ml-0.5 text-[11px] font-normal text-muted dark:text-muted-night">{t('settings.unitChar')}</Text>
          </Text>
        </View>
      </View>
      <Text className="mt-1.5 px-1 text-[11px] text-muted dark:text-muted-night">
        {t('settings.statsTotal', { minutes: Math.round((stats?.totalMs ?? 0) / 60000) })}
      </Text>

      {/* 通用 */}
      {section('settings', t('settings.general'))}
      <View className="overflow-hidden rounded-xl border border-line bg-card dark:border-line-night dark:bg-card-night">
        <View className="px-3.5 pb-2.5 pt-2.5">
          <View className="mb-1.5 flex-row items-center gap-2">
            <Ionicons name="language-outline" size={17} color={muted} />
            <Text className="text-sm text-ink dark:text-ink-night">{t('settings.languageSection')}</Text>
          </View>
          <View className="flex-row gap-1.5">
            {(['system', 'zh', 'en'] as const).map((lang) => (
              <Pressable
                key={lang}
                accessibilityRole="button"
                accessibilityState={{ selected: appLanguage === lang }}
                className={`flex-1 items-center rounded-lg py-2 ${
                  appLanguage === lang ? 'bg-accent' : 'bg-raised dark:bg-raised-night'
                }`}
                onPress={() => {
                  // issue #308：成功才更新选中态，失败提示（此前乐观切换 + void 丢弃）
                  void changeLanguage(lang)
                    .then(() => setAppLanguage(lang))
                    .catch((error: unknown) => setLoadError(errorMessage(error)));
                }}
              >
                <Text className={`text-xs ${appLanguage === lang ? 'font-semibold text-white' : 'text-ink dark:text-ink-night'}`}>
                  {lang === 'system' ? t('settings.languageSystem') : lang === 'zh' ? '中文' : 'English'}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
        {Platform.OS === 'android' ? (
          <Pressable
            accessibilityRole="button"
            className="flex-row items-center gap-3 border-t border-line/60 px-3.5 py-2.5 dark:border-line-night/60"
            onPress={() => {
              setUpdateChecking(true);
              void checkAndPrompt({ manual: true }).finally(() => setUpdateChecking(false));
            }}
          >
            <Ionicons name="cloud-download-outline" size={17} color={muted} />
            <View className="flex-1">
              <Text className="text-sm text-ink dark:text-ink-night">
                {installPhase === 'downloading'
                  ? t('settings.installDownloading', { progress: installProgress })
                  : installPhase === 'verifying'
                    ? t('settings.installVerifying')
                    : installPhase === 'ready'
                      ? t('settings.installReady')
                      : t('settings.updateCheck')}
              </Text>
              <Text className="mt-0.5 text-[11px] text-muted dark:text-muted-night">
                {t('settings.currentVersion', { version: Constants.expoConfig?.version ?? '—' })}
              </Text>
            </View>
            {updateChecking || installPhase === 'downloading' || installPhase === 'verifying' ? (
              <ActivityIndicator size="small" />
            ) : (
              <Ionicons name="chevron-forward" size={14} color={muted} />
            )}
          </Pressable>
        ) : null}
      </View>

      {/* 阅读 */}
      {section('reader', t('settings.readingSection'))}
      <View className="overflow-hidden rounded-xl border border-line bg-card dark:border-line-night dark:bg-card-night">
        {toggleRow('volume-key-turn', 'volume', t('settings.readingVolumeKey'), t('settings.subVolumeKey'), volumeKeyTurn, setVolumeKeyTurn)}
        {toggleRow('reader-immersive', 'expand', t('settings.readingImmersive'), t('settings.subImmersive'), immersive, setImmersive)}
        {toggleRow('reader-page-sound', 'sound', t('settings.readingPageSound'), t('settings.subPageSound'), pageSound, setPageSound)}
        {toggleRow('word-karaoke', 'highlight', t('settings.readingKaraoke'), t('settings.subKaraoke'), wordKaraoke, setWordKaraoke)}
        {toggleRow('reader-allow-rotation', 'rotation', t('settings.readingRotation'), t('settings.subRotation'), allowRotation, setAllowRotation)}
        {toggleRow('auto-next-chapter', 'autoplay', t('settings.autoNextChapter'), t('settings.subAutoNext'), autoNext, setAutoNext)}
        {toggleRow('auto-pregen-next', 'pregen', t('settings.autoPregenNext'), t('settings.subAutoPregen'), autoPregen, setAutoPregen, true)}
      </View>

      {/* 数据 */}
      {section('data', t('settings.dataSection'))}
      <View className="overflow-hidden rounded-xl border border-line bg-card dark:border-line-night dark:bg-card-night">
        <View className="px-3.5 pb-2.5 pt-2.5">
          <Text className="text-sm text-ink dark:text-ink-night">{t('settings.backupTitle')}</Text>
          <Text className="mt-0.5 text-[11px] leading-4 text-muted dark:text-muted-night">{t('settings.backupHint')}</Text>
          <View className="mt-2.5 flex-row gap-2">
            <Pressable
              accessibilityRole="button"
              className="flex-1 items-center rounded-lg bg-accent py-2.5 active:bg-accent-deep"
              disabled={backupBusy}
              onPress={() => {
                setBackupBusy(true);
                void services.backup
                  .exportAndShare()
                  .then((result) => {
                    if (!result.ok) setDataNotice(result.error.message);
                  })
                  .finally(() => setBackupBusy(false));
              }}
            >
              <Text className="text-xs font-semibold text-white">{t('settings.exportBackup')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              className="flex-1 items-center rounded-lg border border-line bg-paper py-2.5 dark:border-line-night dark:bg-paper-night"
              disabled={backupBusy}
              onPress={() => {
                Alert.alert(t('settings.importBackupTitle'), t('settings.importBackupConfirm'), [
                  { text: t('common.cancel'), style: 'cancel' },
                  {
                    text: t('settings.importAction'),
                    onPress: () => {
                      setBackupBusy(true);
                      void services.backup
                        .importFromPicker()
                        .then((result) => {
                          if (result.ok) {
                            const v = result.value;
                            let message = t('settings.restored', { count: v.restoredSettings });
                            if (v.restoredBookmarks > 0 || v.restoredAnnotations > 0 || v.skippedAnnotations > 0) {
                              message += t('settings.restoredData', {
                                bookmarks: v.restoredBookmarks,
                                annotations: v.restoredAnnotations,
                                skipped: v.skippedAnnotations,
                              });
                            }
                            setDataNotice(message);
                          } else setDataNotice(result.error.message);
                        })
                        .finally(() => setBackupBusy(false));
                    },
                  },
                ]);
              }}
            >
              <Text className="text-xs font-semibold text-ink dark:text-ink-night">{t('settings.importBackup')}</Text>
            </Pressable>
          </View>
          {dataNotice ? <Text className="mt-2 text-[11px] leading-4 text-muted dark:text-muted-night">{dataNotice}</Text> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          className="flex-row items-center gap-3 border-t border-line/60 px-3.5 py-2.5 dark:border-line-night/60"
          onPress={() => {
            void services.crashLog.recent().then((entries) => {
              setCrashEntries(entries);
              if (entries.length === 0) {
                Alert.alert(t('settings.crashTitle'), t('settings.crashEmpty'));
                return;
              }
              const latest = entries[entries.length - 1];
              Alert.alert(
                t('settings.crashRecent', { count: entries.length }),
                `${new Date(latest.at).toLocaleString('zh-CN')}\n[${latest.source}] ${latest.message}`,
              );
            });
          }}
        >
          <Ionicons name="bug-outline" size={17} color={muted} />
          <View className="flex-1">
            <Text className="text-sm text-ink dark:text-ink-night">{t('settings.crashTitle')}</Text>
            <Text className="mt-0.5 text-[11px] text-muted dark:text-muted-night">
              {t('settings.crashCount', { count: crashEntries === null ? '—' : crashEntries.length })}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={14} color={muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          className="flex-row items-center gap-3 border-t border-line/60 px-3.5 py-2.5 dark:border-line-night/60"
          onPress={() => {
            Alert.alert(t('settings.crashClear'), t('settings.crashClearConfirm'), [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('settings.crashClear'),
                style: 'destructive',
                onPress: () => {
                  void services.crashLog.clear().then(() => setCrashEntries([]));
                },
              },
            ]);
          }}
        >
          <Ionicons name="trash-outline" size={17} color={muted} />
          <Text className="flex-1 text-sm text-ink dark:text-ink-night">{t('settings.crashClear')}</Text>
          <Ionicons name="chevron-forward" size={14} color={muted} />
        </Pressable>
      </View>

      {/* 服务 */}
      {section('service', t('settings.serviceSection'))}
      <View className="overflow-hidden rounded-xl border border-line bg-card dark:border-line-night dark:bg-card-night">
        <View className="px-3.5 py-2.5">
          <View className="flex-row items-center gap-2">
            <Ionicons name="radio-outline" size={17} color={muted} />
            <Text className="text-sm text-ink dark:text-ink-night">{t('settings.serviceTts')}</Text>
          </View>
          <Text className="ml-6 mt-1 text-[11px] leading-4 text-muted dark:text-muted-night">{t('settings.ttsHint')}</Text>
          {usage ? (
            <View className="ml-6 mt-2 flex-row items-center gap-3">
              <Text className="text-[11px] text-muted dark:text-muted-night">
                {t('settings.usageTtsShort', { ok: usage.ttsOk, failed: usage.ttsFailed })}
              </Text>
              <Pressable accessibilityRole="button" onPress={() => void reload()}>
                <Text className="text-[11px] text-accent dark:text-accent-night">{t('settings.refresh')}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
        {navRow(
          'options',
          t('settings.llmPageTitle'),
          t('settings.llmRowSub'),
          hasLlmKey ? t('settings.apiKeySet') : t('settings.apiKeyUnset'),
          () => router.push({ pathname: '/settings/llm' }),
          true,
        )}
      </View>

      {/* 关于 */}
      {section('about', t('settings.aboutSection'))}
      <View className="rounded-xl border border-line bg-card px-3.5 py-3 dark:border-line-night dark:bg-card-night">
        {[
          t('settings.capTextToProvider'),
          t('settings.capForeground'),
          t('settings.capEncodings'),
          t('settings.capLocal'),
        ].map((line, i) => (
          <View key={i} className="mb-1.5 flex-row gap-2">
            <Text className="text-[11px] text-accent dark:text-accent-night">·</Text>
            <Text className="flex-1 text-[11px] leading-4 text-muted dark:text-muted-night">{line.replace(/^·\s*/, '')}</Text>
          </View>
        ))}
        <Text className="mt-1 border-t border-line/60 pt-2 text-[11px] text-muted dark:border-line-night/60 dark:text-muted-night">
          {t('settings.versionLine', { version: Constants.expoConfig?.version ?? '—' })}
        </Text>
      </View>
    </ScrollView>
  );
}
