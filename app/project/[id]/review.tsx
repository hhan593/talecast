import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, Text, View } from 'react-native';

import { Toast } from '@/components/toast';
import { useServices } from '@/container';
import { useProposal } from '@/hooks/use-proposal';
import { useProject } from '@/hooks/use-project';
import { useI18n } from '@/hooks/use-i18n';

export default function ReviewModal() {
  const params = useLocalSearchParams<{ id: string; proposalId: string }>();
  const projectId = params.id;
  const { project, refresh: refreshProject, apply } = useProject(projectId);
  const proposal = useProposal(projectId, params.proposalId, project?.revision ?? -1, apply);
  const reloadProposal = proposal.reload;
  const router = useRouter();
  const { t } = useI18n();
  const services = useServices();
  const focusedOnce = useRef(false);
  // 从工作台/助手返回本页时目录可能已变：revision 与候选状态都需回读
  useFocusEffect(
    useCallback(() => {
      if (!focusedOnce.current) {
        focusedOnce.current = true;
        return;
      }
      void refreshProject();
      void reloadProposal();
    }, [refreshProject, reloadProposal]),
  );
  // 采用成功走非阻塞 toast（issue #131）：展示 2.4s 后自动返回详情页，替代打断式 Alert
  const [appliedToast, setAppliedToast] = useState<string | null>(null);

  // 审阅正文预览（issue #135）：草案行渲染新章开头 excerpt——此前只有标题+offset，
  // 「审阅」名不副实，采用前看不到新章长什么样。按宿主章节缓存切片文本，草案异步补 excerpt。
  const sliceCacheRef = useRef<Map<string, string>>(new Map());
  const [excerpts, setExcerpts] = useState<Record<number, string>>({});
  useEffect(() => {
    void (async () => {
      try {
        const chapters = await services.libraryQuery.listChapters(projectId);
        for (const draft of proposal.drafts) {
          if (excerpts[draft.startOffset] !== undefined) continue;
          const host = chapters.find((c) => draft.startOffset >= c.startOffset && draft.startOffset < c.endOffset);
          if (!host) continue;
          let chapterText = sliceCacheRef.current.get(host.id);
          if (chapterText === undefined) {
            const slice = await services.libraryQuery.readChapterSlice(projectId, host.id);
            chapterText = slice?.chapterText ?? '';
            sliceCacheRef.current.set(host.id, chapterText);
          }
          const relative = draft.startOffset - host.startOffset;
          setExcerpts((prev) => ({ ...prev, [draft.startOffset]: chapterText.slice(relative, relative + 60) }));
        }
      } catch {
        // issue #302：源文本读取失败时停止补预览即可（采用/撤销不受影响），不能从 void IIFE 泄漏未处理拒绝
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- excerpts 自身在补齐时更新，不能进依赖
  }, [proposal.drafts, projectId, services]);

  const statusText =
    proposal.status === 'pending'
      ? t('review.pending')
      : proposal.status === 'adopted'
        ? t('review.applied')
        : t('review.reverted');

  return (
    <View className="flex-1 bg-paper dark:bg-paper-night">
      <View className="border-b border-line px-4 py-3 dark:border-line-night">
        <Text className="text-base font-semibold text-ink dark:text-ink-night">
          {t('review.title', { count: proposal.drafts.length })}
        </Text>
        <Text className="mt-1 text-xs text-muted dark:text-muted-night">{statusText}</Text>
        {proposal.error ? (
          <Text className="mt-2 rounded-lg bg-danger-soft p-2 text-xs text-danger dark:bg-danger-nightsoft dark:text-danger-night">
            {proposal.error}
          </Text>
        ) : null}
        <View className="mt-3 flex-row gap-2">
          {proposal.status === 'pending' ? (
            <Pressable
              className="flex-1 items-center rounded-xl bg-accent py-2.5 active:bg-accent-deep"
              disabled={proposal.busy}
              onPress={() => {
                void proposal.adopt().then((result) => {
                  if (result.ok) setAppliedToast(t('review.appliedToast'));
                });
              }}
            >
              <Text className="font-semibold text-white">{t('review.apply')}</Text>
            </Pressable>
          ) : null}
          {proposal.status === 'adopted' ? (
            <Pressable
              className="flex-1 items-center rounded-xl bg-gold py-2.5 active:bg-gold-deep"
              disabled={proposal.busy}
              onPress={() => {
                Alert.alert(t('review.revert'), t('review.revertConfirm'), [
                  { text: t('common.cancel'), style: 'cancel' },
                  {
                    text: t('review.revert'),
                    style: 'destructive',
                    onPress: () => {
                      void proposal.undo().then((result) => {
                        if (result.ok) router.back();
                      });
                    },
                  },
                ]);
              }}
            >
              <Text className="font-semibold text-white">{t('review.revert')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <FlatList
        className="px-4 py-3"
        data={proposal.drafts}
        keyExtractor={(_, index) => String(index)}
        renderItem={({ item, index }) => (
          <View className="rounded-xl bg-card px-4 py-3 dark:bg-card-night">
            <Text className="font-semibold text-ink dark:text-ink-night">
              {index + 1}. {item.title}
            </Text>
            <Text className="mt-1 text-xs text-faint dark:text-faint-night">
              {t('review.offset', { start: item.startOffset, end: item.endOffset })}
            </Text>
            {excerpts[item.startOffset] !== undefined ? (
              <Text className="mt-1 text-xs leading-4 text-muted dark:text-muted-night" numberOfLines={2}>
                {excerpts[item.startOffset]}…
              </Text>
            ) : null}
          </View>
        )}
        ItemSeparatorComponent={() => <View className="h-2" />}
        ListEmptyComponent={
          <View className="items-center py-12">
            <Text className="text-sm text-muted dark:text-muted-night">{t('review.missing')}</Text>
          </View>
        }
      />

      <Toast message={appliedToast} onDone={() => { setAppliedToast(null); router.back(); }} />
    </View>
  );
}
