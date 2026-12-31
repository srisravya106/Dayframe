import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, Input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { ApiService, apiError, type FocusSession } from './api.service';
import { appStorage } from './app-storage';
import { LocalDataError } from './local-store';
import { newTimer, pauseTimer, remainingTime, restoreTimer, startTimer, timerStorageKey, type Mode, type TimerState } from './timer-state';

@Component({
  selector: 'app-pomodoro',
  imports: [DatePipe, MatButtonModule, MatFormFieldModule, MatSelectModule],
  template: `
    <h2>Focus timer</h2>
    <p>Focus for 25 minutes, or take a 5-minute or 15-minute break.</p>
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    @if (storageError()) { <p class="error" role="alert">{{ storageError() }}</p> }
    @if (message()) { <p class="success" role="status">{{ message() }}</p> }
    <section class="panel">
      <mat-form-field><mat-label>Timer mode</mat-label><mat-select [value]="timer().mode" [disabled]="active()" (selectionChange)="reset($event.value)">
        <mat-option value="focus">Focus</mat-option><mat-option value="short">Short break</mat-option><mat-option value="long">Long break</mat-option>
      </mat-select></mat-form-field>
      <p class="clock" role="timer" aria-label="Time remaining">{{ clock() }}</p>
      <div class="actions">
        @if (expired()) {
          @if (!saving()) { <button mat-flat-button (click)="finish()">Retry saving session</button> }
          @else { <span role="status">Saving focus session...</span> }
        } @else if (timer().endsAt !== null) {
          <button mat-flat-button (click)="pause()">Pause</button>
        } @else {
          <button mat-flat-button (click)="start()">{{ timer().id ? 'Resume' : 'Start' }}</button>
        }
        <button mat-button [disabled]="expired()" (click)="reset(timer().mode)">Reset timer</button>
      </div>
    </section>
    <section class="panel">
      <h2>Focus history</h2>
      @if (historyError()) { <p class="error" role="alert">{{ historyError() }}</p> }
      @else if (!historyLoaded()) { <p role="status">Loading focus history...</p> }
      @else {
        @for (session of sessions(); track session.id) {
          <p>{{ session.completedAt | date:'medium' }} · {{ session.durationMinutes }} min · {{ session.taskTitle || 'No task' }}</p>
        } @empty { <p>No completed focus sessions yet.</p> }
      }
    </section>
  `,
  styles: `.clock { font: 700 clamp(3rem, 11vw, 6rem)/1.1 system-ui; font-variant-numeric: tabular-nums; margin: .5em 0; }`,
})
export class Pomodoro implements OnInit {
  @Input() focusRequest: { taskId: string; taskTitle: string } | null = null;
  private readonly api = inject(ApiService);
  private readonly destroy = inject(DestroyRef);
  protected readonly timer = signal(newTimer());
  private readonly now = signal(Date.now());
  protected readonly sessions = signal<FocusSession[]>([]);
  protected readonly historyLoaded = signal(false);
  protected readonly historyError = signal('');
  protected readonly error = signal('');
  protected readonly storageError = signal('');
  protected readonly message = signal('');
  protected readonly saving = signal(false);
  private audioContext: AudioContext | null = null;
  private completionSoundPlayedFor: string | null = null;
  protected readonly active = computed(() => !!this.timer().id);
  protected readonly expired = computed(() => this.timer().endsAt !== null && remainingTime(this.timer(), this.now()) === 0);
  protected readonly clock = computed(() => {
    const seconds = Math.ceil(remainingTime(this.timer(), this.now()) / 1000);
    return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
  });

  ngOnInit() {
    try { this.timer.set(restoreTimer(appStorage().getItem(timerStorageKey))); }
    catch { this.storageError.set('Could not restore the saved timer. A new timer is ready.'); }
    if (this.focusRequest) this.startForTask(this.focusRequest.taskId, this.focusRequest.taskTitle);
    this.loadHistory();
    const tick = () => {
      const wasExpired = this.expired();
      this.now.set(Date.now());
      if (!wasExpired && this.expired()) this.finish();
    };
    if (this.expired()) this.finish();
    const interval = setInterval(tick, 250);
    this.destroy.onDestroy(() => {
      clearInterval(interval);
      if (this.audioContext && this.audioContext.state !== 'closed') {
        void this.audioContext.close().catch(error => console.warn('Could not close the timer audio context.', error));
      }
    });
  }

  protected start() {
    const now = Date.now();
    this.message.set('');
    this.error.set('');
    this.prepareCompletionSound();
    this.now.set(now);
    this.saveTimer(startTimer(this.timer(), now, crypto.randomUUID()));
  }

  startForTask(taskId: string, taskTitle: string): boolean {
    if (this.saving()) {
      this.error.set('The current focus session is being saved. Wait before switching tasks.');
      return false;
    }
    const timer = this.timer();
    this.message.set('');
    if (timer.id) {
      if (timer.mode === 'focus' && timer.taskId === taskId) {
        this.error.set('');
        if (timer.endsAt === null) this.start();
        else this.message.set('A focus session for this task is already running.');
      } else {
        this.error.set('A focus session is already active or paused. Use its timer controls before starting another task.');
        return false;
      }
      return true;
    }
    this.error.set('');
    this.timer.set(newTimer('focus', taskId, taskTitle));
    this.start();
    return true;
  }

  isSavingSession() { return this.saving(); }

  protected pause() {
    const now = Date.now();
    this.error.set('');
    this.now.set(now);
    if (this.expired()) this.finish();
    else this.saveTimer(pauseTimer(this.timer(), now));
  }

  protected reset(mode: Mode) {
    const timer = this.timer();
    this.message.set('');
    this.error.set('');
    this.saveTimer(newTimer(mode, timer.taskId, timer.taskTitle));
  }

  protected finish() {
    const state = this.timer();
    if (!this.expired() || this.saving() || !state.id || state.endsAt === null) return;
    this.error.set('');
    if (state.mode !== 'focus') {
      this.reset(state.mode);
      this.message.set('Break complete.');
      this.playCompletionSound(state.id);
      return;
    }
    this.playCompletionSound(state.id);
    this.saving.set(true);
    this.api.saveSession({
      id: state.id, taskId: state.taskId, taskTitle: state.taskTitle, completedAt: new Date(state.endsAt).toISOString(), durationMinutes: 25,
    }).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => { this.saving.set(false); this.reset(state.mode); this.message.set('Focus session saved.'); this.loadHistory(); },
      error: error => {
        this.saving.set(false);
        if ((error instanceof HttpErrorResponse && error.status === 410) ||
            (error instanceof LocalDataError && error.status === 410)) this.reset(state.mode);
        this.error.set(apiError(error));
      },
    });
  }

  private loadHistory() {
    this.historyError.set('');
    this.api.focusSessions().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: sessions => { this.sessions.set(sessions); this.historyLoaded.set(true); },
      error: error => this.historyError.set(apiError(error)),
    });
  }
  private saveTimer(state: TimerState) {
    this.timer.set(state);
    try { appStorage().setItem(timerStorageKey, JSON.stringify(state)); this.storageError.set(''); }
    catch { this.storageError.set('Could not save the timer in this browser. Refreshing may lose progress.'); }
  }
  private prepareCompletionSound() {
    if (typeof AudioContext === 'undefined') {
      this.error.set('Timer sounds are not supported in this browser.');
      return;
    }
    try {
      this.audioContext ??= new AudioContext();
      if (this.audioContext.state === 'suspended') {
        void this.audioContext.resume().catch(() => this.error.set('Could not enable timer sounds. Check browser audio permissions.'));
      }
    } catch {
      this.error.set('Could not enable timer sounds. Check browser audio permissions.');
    }
  }
  private playCompletionSound(sessionId: string) {
    if (this.completionSoundPlayedFor === sessionId) return;
    this.completionSoundPlayedFor = sessionId;
    const context = this.audioContext;
    if (!context) {
      this.error.set('Timer completed, but its sound could not play. Start a timer in this tab to enable audio.');
      return;
    }
    const play = () => {
      if (context.state !== 'running') {
        this.error.set('Timer completed, but browser audio is unavailable.');
        return;
      }
      try {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const now = context.currentTime;
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(880, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.16, now + 0.03);
        gain.gain.setValueAtTime(0.16, now + 0.28);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(now);
        oscillator.stop(now + 0.56);
      } catch {
        this.error.set('Timer completed, but its sound could not play.');
      }
    };
    if (context.state === 'suspended') {
      void context.resume().then(play).catch(() => this.error.set('Timer completed, but browser audio is unavailable.'));
    } else {
      play();
    }
  }
}
