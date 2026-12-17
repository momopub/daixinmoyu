/**
 * 统一音效加载与播放（含静默容错）。
 * 平台层模块：仅依赖 'cc'；不 import 任何 domain 具体业务。
 * 供 AppRoot 后续批次接线（Batch 0 仅搭架，现有 AppRoot 保持原有播放逻辑不动）。
 */
import { AudioClip, AudioSource, Node, resources } from 'cc';

/** 全量音效 ID（含后续批次新增的 coin / switch，资源缺失时静默跳过） */
export type SfxId = 'foot' | 'paper' | 'cup' | 'clean' | 'success' | 'failure' | 'coin' | 'switch';

const ALL_SFX: readonly SfxId[] = ['foot', 'paper', 'cup', 'clean', 'success', 'failure', 'coin', 'switch'];

export class AudioManager {
 private clips = new Map<SfxId, AudioClip>();
 private source: AudioSource | null = null;
 private disposed = false;

 /** 挂载 AudioSource 并预加载 resources/audio/*（单个失败静默跳过，不阻塞进游戏） */
 async init(host: Node, ids: readonly SfxId[] = ALL_SFX): Promise<void> {
  if (this.disposed) return;
  this.source = host.getComponent(AudioSource) ?? host.addComponent(AudioSource);
  await Promise.all(
   ids.map(
    id => new Promise<void>(resolve => {
     resources.load('audio/' + id, AudioClip, (err, clip) => {
      if (!err && clip && !this.disposed) this.clips.set(id, clip);
      resolve();
     });
    }),
   ),
  );
 }

 /** 播放一次性音效；未加载/已销毁/平台异常一律静默容错 */
 play(id: SfxId, volume = 0.55): void {
  const clip = this.clips.get(id);
  if (!clip || !this.source || this.disposed) return;
  try { this.source.playOneShot(clip, volume); } catch { /* 静默容错 */ }
 }

 stop(): void {
  try { this.source?.stop(); } catch { /* 静默容错 */ }
 }

 dispose(): void {
  this.disposed = true;
  this.stop();
  this.clips.clear();
  this.source = null;
 }
}