import { useCallback, useEffect, useState } from 'react';

import { parseProsodyJson, type TtsProsody } from '@/domain/jobs';
import { useServices } from '@/container';
import { errorMessage, errorText, errError } from '@/domain/result';
import type { BindingRecord, CharacterRecord, VoiceRecord } from '@/domain/types';

export function useCharacters(projectId: string) {
  const services = useServices();
  const [characters, setCharacters] = useState<CharacterRecord[] | null>(null);
  const [bindings, setBindings] = useState<BindingRecord[]>([]);
  const [voices, setVoices] = useState<VoiceRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [characterRows, bindingRows, voiceRows] = await Promise.all([
        services.characters.listCharacters(projectId),
        services.bindings.listBindings(projectId),
        services.voices.listVoices(),
      ]);
      setCharacters(characterRows);
      setBindings(bindingRows);
      setVoices(voiceRows);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [projectId, services]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    try {
      return await action();
    } catch (error) {
      // issue #292：服务/仓储抛错时错误条必须更新；调用方本来就按 result?.ok 判空
      setError(errorMessage(error));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  const refreshVoices = useCallback(
    () =>
      run(async () => {
        const result = await services.voices.refreshVoices();
        if (!result.ok) {
          setError(result.error.message);
          return result; // issue #254：失败不刷新——refresh 成功路径会把刚写的错误擦掉
        }
        setError(null);
        await refresh();
        return result;
      }),
    [refresh, run, services],
  );

  const extract = useCallback(
    () =>
      run(async () => {
        const result = await services.characters.extractCandidates({
          commandId: services.newCommandId(),
          projectId,
        });
        if (!result.ok) {
          setError(result.error.message);
          return result; // issue #254：失败不刷新（同 refreshVoices）
        }
        setError(null);
        await refresh();
        return result;
      }),
    [projectId, refresh, run, services],
  );

  const confirm = useCallback(
    (characterId: string) =>
      run(async () => {
        const result = await services.characters.confirmCharacter({ commandId: services.newCommandId(), characterId });
        if (!result.ok) {
          setError(result.error.message);
          return result; // issue #280：透出 Result——「确认并绑定」第二步据此门控，否则失败仍会去绑定
        }
        await refresh();
        return result;
      }),
    [refresh, run, services],
  );

  const rename = useCallback(
    (characterId: string, newName: string) =>
      run(async () => {
        const result = await services.characters.renameCharacter(characterId, newName);
        if (!result.ok) {
          setError(result.error.message);
          return result; // 失败不刷新：refresh 成功路径会 setError(null) 把刚写的错误擦掉（issue 用户实报「点音色没反应」）；issue #304：透出 Result
        }
        await refresh();
        return result;
      }),
    [refresh, run, services],
  );

  const remove = useCallback(
    (characterId: string) =>
      run(async () => {
        const result = await services.characters.deleteCharacter(characterId);
        if (!result.ok) {
          setError(result.error.message);
          return result; // issue #262：失败也透出 Result——详情页据此留在原页，否则无条件 back 把错误条一起卸载掉
        }
        await refresh();
        return result;
      }),
    [refresh, run, services],
  );

  const bindNarrator = useCallback(
    (voiceId: string) =>
      run(async () => {
        const result = await services.bindings.bindVoice({
          commandId: services.newCommandId(),
          projectId,
          targetType: 'narrator',
          targetId: null,
          voiceId,
        });
        if (!result.ok) {
          setError(result.error.message);
          return result; // 失败不刷新：refresh 会把刚写的错误擦掉
        }
        await refresh();
        return result; // 供工作台换音色成功后自动重生成当前章（保留 Result 给调用方判断）
      }),
    [projectId, refresh, run, services],
  );

  const bindCharacter = useCallback(
    (characterId: string, voiceId: string) =>
      run(async () => {
        const result = await services.bindings.bindVoice({
          commandId: services.newCommandId(),
          projectId,
          targetType: 'character',
          targetId: characterId,
          voiceId,
        });
        if (!result.ok) {
          setError(result.error.message);
          return result; // 失败不刷新：refresh 会把刚写的错误擦掉（未确认角色点音色「没反应」的根因）；issue #280：透出 Result
        }
        await refresh();
        return result;
      }),
    [projectId, refresh, run, services],
  );

  const voiceName = useCallback(
    (voiceId: string | null) => voices.find((v) => v.voiceId === voiceId)?.name ?? voiceId,
    [voices],
  );

  const narratorBinding = bindings.find((b) => b.targetType === 'narrator') ?? null;
  const bindingFor = useCallback(
    (characterId: string) => bindings.find((b) => b.targetType === 'character' && b.targetId === characterId) ?? null,
    [bindings],
  );

  /** 合成参数调节（F-2）：同音色重绑 → 绑定 revision+1 → 旧音频缓存自动失效 */
  const updateParams = useCallback(
    (target: 'narrator' | { characterId: string }, patch: TtsProsody) =>
      run(async () => {
        const binding = target === 'narrator' ? narratorBinding : bindingFor(target.characterId);
        if (!binding) {
          setError(errorText('voiceBindingParamsMissing'));
          return errError('voiceBindingParamsMissing'); // issue #304：透出 Result
        }
        const merged: TtsProsody = { ...parseProsodyJson(binding.providerParamsJson), ...patch };
        const result = await services.bindings.bindVoice({
          commandId: services.newCommandId(),
          projectId,
          targetType: target === 'narrator' ? 'narrator' : 'character',
          targetId: target === 'narrator' ? null : target.characterId,
          voiceId: binding.voiceId,
          providerParams: merged,
        });
        if (!result.ok) {
          setError(result.error.message);
          return result; // issue #304：透出 Result
        }
        await refresh();
        return result;
      }),
    [bindingFor, narratorBinding, projectId, refresh, run, services],
  );


  return {
    characters,
    bindings,
    voices,
    narratorBinding,
    bindingFor,
    voiceName,
    busy,
    error,
    refresh,
    refreshVoices,
    extract,
    confirm,
    rename,
    remove,
    bindNarrator,
    bindCharacter,
    updateParams,
  };
}
