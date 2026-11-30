import { describe, expect, it } from 'vitest';

import { createBindingsService } from './bindings';
import {
  FakeBindingRepository,
  FakeCharacterRepository,
  FakeReceiptStore,
  FakeSettingsRepository,
} from './fakes';

describe('bindings（用户实报：换音色后声音没变）', () => {
  it('绑定写入成功后清空该书「已生成」状态点键，引导重新生成', async () => {
    const settings = new FakeSettingsRepository();
    settings.map.set('audio-done:p1', JSON.stringify({ 'ch-1': true, 'ch-2': true }));

    const service = createBindingsService({
      bindingRepository: new FakeBindingRepository(),
      characterRepository: new FakeCharacterRepository(),
      receiptStore: new FakeReceiptStore(),
      settingsRepository: settings,
    });

    const result = await service.bindVoice({
      commandId: 'c-bind-1',
      projectId: 'p1',
      targetType: 'narrator',
      targetId: null,
      voiceId: 'zh-CN-YunxiNeural',
    });
    expect(result.ok).toBe(true);
    expect(settings.map.get('audio-done:p1')).toBe('{}');
  });

  it('语速/音量参数变更同样清空状态点（旧音频缓存失效语义一致）', async () => {
    const settings = new FakeSettingsRepository();
    settings.map.set('audio-done:p1', JSON.stringify({ 'ch-1': true }));

    const service = createBindingsService({
      bindingRepository: new FakeBindingRepository(),
      characterRepository: new FakeCharacterRepository(),
      receiptStore: new FakeReceiptStore(),
      settingsRepository: settings,
    });

    await service.bindVoice({
      commandId: 'c-bind-2',
      projectId: 'p1',
      targetType: 'narrator',
      targetId: null,
      voiceId: 'zh-CN-XiaoxiaoNeural',
      providerParams: { rate: '+20%' },
    });
    expect(settings.map.get('audio-done:p1')).toBe('{}');
  });

  it('未提供 settingsRepository 时（旧 fake 场景）绑定仍成功不炸', async () => {
    const service = createBindingsService({
      bindingRepository: new FakeBindingRepository(),
      characterRepository: new FakeCharacterRepository(),
      receiptStore: new FakeReceiptStore(),
    });
    const result = await service.bindVoice({
      commandId: 'c-bind-3',
      projectId: 'p1',
      targetType: 'narrator',
      targetId: null,
      voiceId: 'v1',
    });
    expect(result.ok).toBe(true);
  });
});
