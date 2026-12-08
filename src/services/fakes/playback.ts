import type { AudioPlayer } from '@/domain/ports';

export class FakeAudioPlayer implements AudioPlayer {
  public loaded: string[] = [];
  public rate = 1;
  public volumes: number[] = [];
  public plays = 0;
  public pauses = 0;
  public seeks: number[] = [];
  public released = 0;
  public positionMs = 0;
  public durationMs = 0;
  public loadedMeta: { title?: string; artist?: string }[] = [];
  private progressListeners = new Set<(ms: number) => void>();
  private endListeners = new Set<() => void>();
  private nextListeners = new Set<() => void>();
  private prevListeners = new Set<() => void>();

  async load(uri: string, meta?: { title?: string; artist?: string }): Promise<void> {
    this.loaded.push(uri);
    this.loadedMeta.push(meta ?? {});
    this.positionMs = 0;
  }

  async play(): Promise<void> {
    this.plays += 1;
  }

  async pause(): Promise<void> {
    this.pauses += 1;
  }

  async seek(positionMs: number): Promise<void> {
    this.seeks.push(positionMs);
    this.positionMs = positionMs;
  }

  async setRate(rate: number): Promise<void> {
    this.rate = rate;
  }

  async setVolume(volume: number): Promise<void> {
    this.volumes.push(volume);
  }

  async getPosition(): Promise<number> {
    return this.positionMs;
  }

  async getDuration(): Promise<number> {
    return this.durationMs;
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
    this.released += 1;
  }

  /** 测试辅助：模拟进度回调 */
  fireProgress(positionMs: number): void {
    this.positionMs = positionMs;
    for (const listener of this.progressListeners) listener(positionMs);
  }

  /** 测试辅助：模拟当前文件播放到结尾 */
  fireEnd(): void {
    for (const listener of this.endListeners) listener();
  }

  fireNext(): void {
    for (const listener of this.nextListeners) listener();
  }

  firePrev(): void {
    for (const listener of this.prevListeners) listener();
  }
}
