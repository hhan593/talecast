import TrackPlayer, {
  Capability,
  Event,
  State,
  type Track,
} from 'react-native-track-player';
import type { AudioPlayer } from '@/domain/ports';

/**
 * 后台/锁屏播放适配（docs/design/2026-11-18-v0.2.0-spec.md F-1）。
 * 选型说明：锁屏/通知栏控制需要 Android MediaSession 与 iOS 远程控制中心，
 * expo-audio 不提供该能力，react-native-track-player (4.x) 是 RN 生态标准实现——
 * 因此 AudioPlayer 端口在此换实现（业务层 services/playback 不变）。
 *
 * 代价（已在 PR/Release 说明）：原生模块，Expo Go 不可用——验证需安装 dev APK。
 *
 * 使用方式：本适配把 RNTP 当"单轨播放器"用（一次只加载一个文件），
 * 段队列推进仍由 services/playback 编排——保持业务逻辑与端口语义不变。
 */

export interface TrackPlayerAudioServiceOptions {
  /** 通知栏/锁屏展示的默认元数据兜底 */
  defaultTitle: string;
  defaultArtist: string;
}

const REMOTE_CAPABILITIES: Capability[] = [
  Capability.Play,
  Capability.Pause,
  Capability.SeekTo,
  Capability.SkipToNext,
  Capability.SkipToPrevious,
];

export class TrackPlayerAudioService implements AudioPlayer {
  private ready: Promise<void> | null = null;
  private progressListeners = new Set<(positionMs: number) => void>();
  private endListeners = new Set<() => void>();
  private nextListeners = new Set<() => void>();
  private prevListeners = new Set<() => void>();
  private endFired = false;
  private bound: { remove(): void }[] = [];

  constructor(private readonly options: TrackPlayerAudioServiceOptions) {
    // 远程控制（锁屏/通知栏按钮）必须在应用启动时注册一次
    void this.ensureSetup().then(() => {
      void TrackPlayer.registerPlaybackService(() => async () => {
        // 播放/暂停由系统按钮触发：转发到主播放器
        const state = await TrackPlayer.getState();
        if (state === State.Playing) {
          await TrackPlayer.pause();
        } else {
          await TrackPlayer.play();
        }
      });
      this.bound.push(
        TrackPlayer.addEventListener(Event.PlaybackProgressUpdated, (event) => {
          for (const listener of this.progressListeners) listener(event.position * 1000);
        }),
        TrackPlayer.addEventListener(Event.PlaybackQueueEnded, (event) => {
          // 极短音频 position 可能恒为 0：队列结束事件 + Ended 状态双条件才算自然播完
          void TrackPlayer.getState().then((state) => {
            if (!this.endFired && (event.position > 0 || state === State.Ended)) {
              this.endFired = true;
              for (const listener of this.endListeners) listener();
            }
          });
        }),
        TrackPlayer.addEventListener(Event.RemoteNext, () => {
          for (const listener of this.nextListeners) listener();
        }),
        TrackPlayer.addEventListener(Event.RemotePrevious, () => {
          for (const listener of this.prevListeners) listener();
        }),
      );
    });
  }

  private ensureSetup(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        try {
          await TrackPlayer.setupPlayer({ autoHandleInterruptions: true });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          // Expo Go 无原生模块：给出明确指引而不是含糊报错
          throw new Error(
            `后台播放模块初始化失败（${message}）。Expo Go 不含该原生模块，请安装 v0.2.0 起的 dev APK 验证。`,
          );
        }
        await TrackPlayer.updateOptions({
          capabilities: REMOTE_CAPABILITIES,
          progressUpdateEventInterval: 1,
        });
      })();
    }
    return this.ready;
  }

  async load(uri: string, meta?: { title?: string; artist?: string }): Promise<void> {
    await this.ensureSetup();
    this.endFired = false;
    await TrackPlayer.reset();
    const track: Track = {
      url: uri,
      title: meta?.title ?? this.options.defaultTitle,
      artist: meta?.artist ?? this.options.defaultArtist,
    };
    await TrackPlayer.add([track]);
  }

  async play(): Promise<void> {
    await this.ensureSetup();
    await TrackPlayer.play();
  }

  async pause(): Promise<void> {
    await TrackPlayer.pause();
  }

  async seek(positionMs: number): Promise<void> {
    await this.ensureSetup();
    await TrackPlayer.seekTo(Math.max(positionMs, 0) / 1000);
  }

  async setRate(rate: number): Promise<void> {
    await this.ensureSetup();
    await TrackPlayer.setRate(rate);
  }

  async setVolume(volume: number): Promise<void> {
    await this.ensureSetup();
    await TrackPlayer.setVolume(Math.min(Math.max(volume, 0), 1));
  }

  async getPosition(): Promise<number> {
    await this.ensureSetup();
    return (await TrackPlayer.getPosition()) * 1000;
  }

  async getDuration(): Promise<number> {
    await this.ensureSetup();
    return (await TrackPlayer.getDuration()) * 1000;
  }

  onProgress(callback: (positionMs: number) => void): () => void {
    this.progressListeners.add(callback);
    return () => {
      this.progressListeners.delete(callback);
    };
  }

  onPlaybackEnd(callback: () => void): () => void {
    this.endListeners.add(callback);
    return () => {
      this.endListeners.delete(callback);
    };
  }

  onPrevRequested(callback: () => void): () => void {
    this.prevListeners.add(callback);
    return () => {
      this.prevListeners.delete(callback);
    };
  }

  onNextRequested(callback: () => void): () => void {
    this.nextListeners.add(callback);
    return () => {
      this.nextListeners.delete(callback);
    };
  }

  release(): void {
    this.endFired = false;
    void TrackPlayer.reset().catch(() => undefined);
  }
}
