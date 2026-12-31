import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';

import { Toast } from '@/components/toast';
import { VoicePickerSheet } from '@/components/voice-picker-sheet';
import { ActionSheet, type ActionSheetItem } from '@/components/action-sheet';
import { EditDialog } from '@/components/edit-dialog';
import { characterProfileText } from '@/domain/character';
import { prosodyLabelFromJson, prosodyLevel } from '@/domain/prosody';
import { useCharacters } from '@/hooks/use-characters';
import { useGeneration } from '@/hooks/use-generation';
import { useI18n } from '@/hooks/use-i18n';
import { useProject } from '@/hooks/use-project';
import type { StringKey } from '@/i18n';

type Translate = (key: StringKey) => string;

const RATE_CYCLE = ['-20%', '+0%', '+20%'];
const VOL_CYCLE = ['-20%', '+0%', '+20%'];
// 直选弹层（issue #135）：按钮文案显示当前值，点开 ActionSheet 直接选目标档
// issue #250：JSON 解析与档位文案统一走 domain/prosody（安全解析，脏值不再抛异常白屏）
const rateLabel = (json: string, t: Translate) => prosodyLabelFromJson(json, 'rate', t);
const volumeLabel = (json: string, t: Translate) => prosodyLabelFromJson(json, 'volume', t);

export default function CharacterDetailScreen() {
  const params = useLocalSearchParams<{ id: string; characterId: string }>();
  const projectId = params.id;
  const router = useRouter();
  const { project } = useProject(projectId);
  const characters = useCharacters(projectId);
  const generation = useGeneration(projectId);
  const { t } = useI18n();
  const [pickerVisible, setPickerVisible] = useState(false);
  const [renameVisible, setRenameVisible] = useState(false);
  // 语速/音量直选弹层（issue #135）：替代单向循环按钮
  const [paramSheet, setParamSheet] = useState<'rate' | 'volume' | null>(null);
  // issue #258：音色试听失败此前静默（generation.error 无人渲染）
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const character = characters.characters?.find((c) => c.id === params.characterId) ?? null;
  const binding = character ? characters.bindingFor(character.id) : null;

  if (characters.characters === null) {
    return (
      <View className="flex-1 items-center justify-center bg-paper dark:bg-paper-night">
        <ActivityIndicator />
      </View>
    );
  }
  if (!character) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-paper dark:bg-paper-night">
        <Text className="text-sm text-muted dark:text-muted-night">{t('characters.missing')}</Text>
        <Pressable className="rounded-lg bg-accent px-4 py-2" onPress={() => router.back()}>
          <Text className="font-semibold text-white">{t('common.back')}</Text>
        </Pressable>
      </View>
    );
  }

  const profileText = characterProfileText(character.profileJson);

  return (
    <View className="flex-1 bg-paper px-4 py-4 dark:bg-paper-night">
      {characters.error ? (
        <Text className="mb-2 rounded-lg bg-danger-soft p-3 text-xs text-danger dark:bg-danger-nightsoft dark:text-danger-night">
          {characters.error}
        </Text>
      ) : null}
      <View className="rounded-xl bg-card p-4 dark:bg-card-night">
        <View className="flex-row items-center justify-between">
          <Text className="text-lg font-bold text-ink dark:text-ink-night">
            {character.name}
            {character.confirmed ? ' ✓' : ''}
          </Text>
          <Text className="text-xs text-faint dark:text-faint-night">
            {character.confirmed ? t('characters.confirmedProtected') : t('characters.unconfirmedCandidate')}
          </Text>
        </View>
        <Text className="mt-2 text-sm text-muted dark:text-muted-night">{profileText}</Text>
      </View>

      <View className="mt-3 rounded-xl bg-card p-4 dark:bg-card-night">
        <Text className="font-semibold text-ink dark:text-ink-night">{t('characters.voiceBinding')}</Text>
        <Text className="mt-2 text-xs text-muted dark:text-muted-night">
          {binding
            ? `${t('characters.currentVoice')}：${characters.voiceName(binding.voiceId)}${t('characters.revision', { revision: binding.revision })}`
            : t('characters.unbound')}
        </Text>
        {binding ? (
          <View className="mt-2 flex-row items-center gap-2">
            <Pressable
              className="rounded-md bg-raised px-2.5 py-1 dark:bg-raised-night"
              onPress={() => setParamSheet('rate')}
            >
              <Text className="text-xs text-ink dark:text-ink-night">{t('characters.rate')}：{rateLabel(binding.providerParamsJson, t)}</Text>
            </Pressable>
            <Pressable
              className="rounded-md bg-raised px-2.5 py-1 dark:bg-raised-night"
              onPress={() => setParamSheet('volume')}
            >
              <Text className="text-xs text-ink dark:text-ink-night">{t('characters.volume')}：{volumeLabel(binding.providerParamsJson, t)}</Text>
            </Pressable>
          </View>
        ) : null}
        {character.confirmed ? (
          <Pressable
            className="mt-3 items-center rounded-xl bg-accent py-2.5"
            onPress={() => setPickerVisible(true)}
          >
            <Text className="font-semibold text-white">{binding ? t('characters.changeVoice') : t('characters.bindVoice')}</Text>
          </Pressable>
        ) : (
          <Pressable
            className="mt-3 items-center rounded-xl bg-accent py-2.5"
            onPress={() => void characters.confirm(character.id)}
          >
            <Text className="font-semibold text-white">{t('characters.confirmThis')}</Text>
          </Pressable>
        )}
        <Text className="mt-2 text-xs text-faint dark:text-faint-night">
          {t('characters.revisionHint')}
        </Text>
      </View>

      <View className="mt-3 flex-row gap-2">
        <Pressable
          className="flex-1 items-center rounded-xl bg-raised py-2.5 dark:bg-card-night"
          onPress={() => setRenameVisible(true)}
        >
          <Text className="text-sm text-ink dark:text-ink-night">{t('characters.rename')}</Text>
        </Pressable>
        {!character.manualProtected ? (
          <Pressable
            className="flex-1 items-center rounded-xl bg-danger-soft py-2.5 dark:bg-danger-nightsoft"
            onPress={() =>
              Alert.alert(t('common.delete'), t('characters.deleteConfirm', { name: character.name }), [
                { text: t('common.cancel'), style: 'cancel' },
                {
                  text: t('common.delete'),
                  style: 'destructive',
                  onPress: () => {
                    // issue #262：失败留在原页（错误条展示原因），成功才返回
                    void characters.remove(character.id).then((result) => {
                      if (result?.ok) router.back();
                    });
                  },
                },
              ])
            }
          >
            <Text className="text-sm text-danger dark:text-danger-night">{t('common.delete')}</Text>
          </Pressable>
        ) : null}
      </View>

      <VoicePickerSheet
        visible={pickerVisible}
        title={t('characters.bindTitle', { name: character.name })}
        voices={characters.voices}
        refreshing={characters.busy}
        onRefresh={() => void characters.refreshVoices()}
        selectedVoiceId={binding?.voiceId ?? null}
        onPreview={(voice) =>
          void generation
            .previewVoice(voice.voiceId, {
              title: t('voices.previewTitle', { voice: voice.name }),
              artist: project?.title,
            })
            .then((result) => {
              if (result && !result.ok) setToastMsg(result.error.message);
            })}
        previewingVoiceId={generation.previewingVoiceId}
        onSelect={(voice) => void characters.bindCharacter(character.id, voice.voiceId)}
        onClose={() => setPickerVisible(false)}
      />

      {/* 语速/音量直选（issue #135）：ActionSheet 直选目标档，✓ 标当前值 */}
      <ActionSheet
        visible={paramSheet !== null}
        title={paramSheet === 'rate' ? t('characters.rate') : t('characters.volume')}
        items={
          paramSheet === 'rate'
            ? RATE_CYCLE.map((value) => ({
                key: value,
                label:
                  ({ '-20%': t('characters.rateSlow'), '+0%': t('characters.rateNormal'), '+20%': t('characters.rateFast') } as Record<string, string>)[value] ?? value,
                selected: binding ? prosodyLevel(binding.providerParamsJson, 'rate') === value : false,
                onPress: () => void characters.updateParams({ characterId: character.id }, { rate: value }),
              }))
            : VOL_CYCLE.map((value) => ({
                key: value,
                label:
                  ({ '-20%': t('characters.volumeSoft'), '+0%': t('characters.volumeNormal'), '+20%': t('characters.volumeLoud') } as Record<string, string>)[value] ?? value,
                selected: binding ? prosodyLevel(binding.providerParamsJson, 'volume') === value : false,
                onPress: () => void characters.updateParams({ characterId: character.id }, { volume: value }),
              }))
        }
        onClose={() => setParamSheet(null)}
      />

      <EditDialog
        visible={renameVisible}
        title={t('characters.renameTitle')}
        initialValue={character.name}
        onConfirm={(value) => void characters.rename(character.id, value)}
        onClose={() => setRenameVisible(false)}
      />
      <Toast message={toastMsg} onDone={() => setToastMsg(null)} />
    </View>
  );
}
