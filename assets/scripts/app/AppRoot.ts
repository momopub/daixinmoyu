import { _decorator, Component, AudioClip, AudioSource, Canvas, view, ResolutionPolicy, input, Input, EventTouch, Color, resources } from 'cc';
import { StallSession, StallClock, GearState, PauseReason } from '../domain/StallLevel';
import { Platform } from '../platform/Platform';
import { StallView, GEAR_ITEMS } from '../presentation/StallView';
import { inside } from '../presentation/UiSpec';

const { ccclass } = _decorator;

@ccclass('AppRoot')
export class AppRoot extends Component {
 private platform = new Platform();
 private display!: StallView;
 private session!: StallSession;
 private clock!: StallClock;
 private serial = 0;
 private round = 1;
 private totalMoney = 0;
 private gear: GearState = { earphone: false, tissue: false, stool: false, privacyFilm: false };
 private started = false;
 private dead = false;
 private seenEvent = 0;
 private sounds: Record<string, AudioClip> = {};
 private audio!: AudioSource;

 start(): void {
  view.setDesignResolutionSize(720, 1280, ResolutionPolicy.SHOW_ALL);
  const camera = this.node.getComponent(Canvas)?.cameraComponent;
  if (camera) camera.clearColor = new Color('#EDE6DA');
  this.audio = this.node.addComponent(AudioSource);
  this.platform.bind(reason => this.pause(reason), () => this.layout());
  input.on(Input.EventType.TOUCH_START, this.onStart, this);
  this.initGame();
 }

 private async initGame(): Promise<void> {
  await Promise.all(
   ['foot', 'paper', 'cup', 'clean', 'success', 'failure'].map(
    id => new Promise<void>(resolve => {
     resources.load('audio/' + id, AudioClip, (e, a) => {
      if (!e && a) this.sounds[id] = a;
      resolve();
     });
    }),
   ),
  );
  if (this.dead) return;
  this.display = new StallView(this.node);
  this.newSession(false);
  this.layout();
 }

 private newSession(autoStart: boolean): void {
  this.session?.dispose();
  this.session = new StallSession('stall-' + (++this.serial), this.totalMoney, this.round, this.gear);
  this.clock = new StallClock(this.session);
  this.seenEvent = 0;
  this.started = autoStart;
  if (!autoStart) {
   this.session.pause('menu');
   this.display.showEntry('entry-' + this.serial);
  } else {
   this.display.clearModal();
  }
 }

 private pause(reason: PauseReason): void {
  if (!this.display) return;
  this.session.pause(reason);
  this.clock.reset();
  this.audio.stop();
 }

 private layout(): void {
  if (!this.display) return;
  const size = view.getVisibleSize();
  this.display.layout(size.width, size.height, this.platform.insets());
  if (this.platform.landscape) this.pause('orientation');
  else this.session.resume('orientation');
 }

 private play(id: string): void {
  if (this.sounds[id]) {
   try { this.audio.playOneShot(this.sounds[id], 0.55); } catch { /* ignore */ }
  }
 }

 update(dt: number): void {
  if (!this.display || !this.session) return;
  this.clock.frame(dt);
  const s = this.session.state;
  for (const ev of s.events) {
   if (ev.id <= this.seenEvent) continue;
   this.seenEvent = ev.id;
   const map: Record<string, string> = {
    paper: 'paper',
    stretch: 'clean',
    mute: 'clean',
    pass: 'clean',
    knock: 'foot',
    speaker: 'failure',
    'paper-empty': 'paper',
    success: 'success',
    failure: 'failure',
   };
   if (map[ev.type]) this.play(map[ev.type]);
  }
  if (s.result) {
   this.totalMoney = s.totalMoney;
   const win = s.result.kind === 'success';
   const gearKey = Object.values(this.gear).map(v => (v ? '1' : '0')).join('');
   this.display.showResultAndShop(
    `res-${this.serial}-${this.totalMoney}-${gearKey}`,
    win,
    s.result.reason,
    this.totalMoney,
    this.gear,
   );
  }
  this.display.render(s);
 }

 private onStart(e: EventTouch): void {
  if (!this.display || !this.session) return;
  const p = this.display.toPoint(e.getUILocation());
  const modalBtn = this.display.modalButtons.find(b => inside(p.x, p.y, b));
  if (modalBtn) {
   this.play('paper');
   if (modalBtn.id === 'start') {
    this.started = true;
    this.session.resume('menu');
    this.display.clearModal();
    return;
   }
   if (modalBtn.id === 'buy' && modalBtn.arg !== undefined) {
    const item = GEAR_ITEMS[modalBtn.arg];
    if (item && !this.gear[item.key] && this.totalMoney >= item.price) {
     this.totalMoney = Math.round((this.totalMoney - item.price) * 100) / 100;
     this.gear[item.key] = true;
     this.session.state.totalMoney = this.totalMoney;
     this.play('clean');
    }
    return;
   }
   if (modalBtn.id === 'next') {
    if (this.session.state.result?.kind === 'success') this.round++;
    this.newSession(true);
    return;
   }
  }

  const s = this.session.state;
  if (!this.started || s.result || s.pauses.length) return;

  for (let i = this.display.hitZones.length - 1; i >= 0; i--) {
   const z = this.display.hitZones[i];
   if (!inside(p.x, p.y, z)) continue;
   if (z.id === 'answer' && z.arg !== undefined) { this.session.answerVisitor(z.arg); return; }
   if (z.id === 'mute') { this.session.muteSpeaker(); return; }
   if (z.id === 'paper') { this.session.usePaper(); return; }
   if (z.id === 'browse') { this.session.toggleBrowse(); return; }
   if (z.id === 'stretch') { this.session.stretchLegs(); return; }
   if (z.id === 'leave') { this.session.leaveSafely(); return; }
  }
 }

 onDestroy(): void {
  this.dead = true;
  this.session?.dispose();
  this.platform.dispose();
  this.audio?.stop();
  input.off(Input.EventType.TOUCH_START, this.onStart, this);
  this.display?.dispose();
 }
}
