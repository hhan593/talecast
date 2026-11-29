import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pressable, Text, TextInput, View } from 'react-native';

import { useI18n } from '@/hooks/use-i18n';

/**
 * 通用编辑对话框：改标题 / 输入偏移（拆分、边界）共用。
 * 确认时把文本交给 onConfirm，由调用方做校验与错误展示（Result 语义保持在 hooks）。
 * preview（issue #135）：拆分/边界传「按当前输入实时计算的前后文预览」节点，
 * 渲染在输入框下方——裸字符偏移从此看得见切点落在哪句话中间。
 */
export function EditDialog(props: {
  visible: boolean;
  title: string;
  initialValue: string;
  keyboardType?: 'default' | 'numeric';
  confirmLabel?: string;
  preview?: (value: string) => ReactNode;
  onConfirm: (value: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(props.initialValue);

  useEffect(() => {
    if (props.visible) setValue(props.initialValue);
  }, [props.visible, props.initialValue]);

  return (
    <Modal visible={props.visible} transparent animationType="fade" onRequestClose={props.onClose}>
      <Pressable className="flex-1 items-center justify-center bg-black/50 px-6" onPress={props.onClose}>
        <Pressable
          className="w-full rounded-2xl bg-card p-5 dark:bg-card-night"
          onPress={() => {
          }}
        >
          <Text className="text-base font-semibold text-ink dark:text-ink-night">{props.title}</Text>
          <TextInput
            className="mt-3 rounded-lg border border-line px-3 py-2 text-sm text-ink dark:border-line-night dark:text-ink-night"
            value={value}
            onChangeText={setValue}
            keyboardType={props.keyboardType ?? 'default'}
            autoFocus
            placeholder={props.keyboardType === 'numeric' ? t('editDialog.offsetPlaceholder') : undefined}
          />
          {props.preview ? <View className="mt-2">{props.preview(value)}</View> : null}
          <View className="mt-4 flex-row justify-end gap-3">
            <Pressable className="rounded-lg px-4 py-2" onPress={props.onClose}>
              <Text className="text-sm text-muted dark:text-muted-night">{t('common.cancel')}</Text>
            </Pressable>
            <Pressable
              className="rounded-lg bg-accent px-4 py-2"
              onPress={() => {
                props.onConfirm(value);
                props.onClose();
              }}
            >
              <Text className="text-sm font-semibold text-white">{props.confirmLabel ?? t('common.confirm')}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
