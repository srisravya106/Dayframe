import { Component, inject, isDevMode, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { type Observable } from 'rxjs';
import { appStorage } from './app-storage';
import { ApiService, apiError } from './api.service';
import { localDay } from './local-date';
import { timerStorageKey } from './timer-state';

@Component({
  imports: [MatButtonModule],
  template: `
    <h1>Settings</h1>
    @if (localBackend) {
      <p>Local development stores planner data in the local backend file and sends task titles, status, priority, deadlines, and estimates to Gemini when you request AI recommendations. Avoid sensitive task details.</p>
    } @else {
      <p>On GitHub Pages, planner data and timer state stay in memory in this tab only. They are not saved or synced, and refreshing or closing the tab clears them. Avoid entering sensitive information.</p>
    }
    <p>Completed tasks and completed focus sessions expire after 30 days; active tasks do not expire.</p>
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    @if (message()) { <p class="success" role="status">{{ message() }}</p> }
    <section class="panel">
      <h2>Backup and restore</h2>
      <p>Export tasks, plans, and focus history as JSON. Keep backups private. Importing replaces the current data and resets the timer.</p>
      <div class="actions">
        <button mat-flat-button [disabled]="busy()" (click)="export()">Export JSON</button>
        <button mat-stroked-button [disabled]="busy()" (click)="file.click()">Import JSON</button>
        <input hidden #file type="file" accept=".json,application/json" (change)="import(file)">
      </div>
    </section>
    <section class="panel">
      <h2>Clear data</h2>
      <p>Reset removes all tasks, plans, focus history, and the timer. Export a backup first if you want to keep a copy.</p>
      <div class="actions">
        <button mat-stroked-button [disabled]="busy()" (click)="clearCompleted()">Clear completed tasks</button>
        <button mat-stroked-button [disabled]="busy()" (click)="clearHistory()">Clear focus history</button>
        <button mat-stroked-button [disabled]="busy()" (click)="reset()">Reset application data</button>
      </div>
    </section>
  `,
})
export class Settings {
  private readonly api = inject(ApiService);
  protected readonly localBackend = isDevMode();
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly message = signal('');

  protected export() {
    this.begin();
    this.api.exportData().subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `dayframe-backup-${localDay()}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.done('Backup downloaded.');
      },
      error: error => this.fail(apiError(error)),
    });
  }

  protected async import(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !confirm('Replace all saved Dayframe data in this browser with this backup?')) return;
    this.begin();
    if (file.size > 2 * 1024 * 1024) { this.fail('The backup exceeds the 2 MB import limit.'); return; }
    let raw: string;
    try { raw = await file.text(); }
    catch { this.fail('Could not read the backup file.'); return; }
    let backup: unknown;
    try { backup = JSON.parse(raw); }
    catch { this.fail('The selected file is not valid JSON.'); return; }
    if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
      this.fail('The backup must be a JSON object.');
      return;
    }
    this.submit(this.api.importData(backup), 'Backup imported.', true);
  }

  protected clearCompleted() {
    if (confirm('Clear completed tasks and remove their blocks from saved plans?')) {
      this.submit(this.api.clearData('completed-tasks'), 'Completed tasks cleared.');
    }
  }
  protected clearHistory() {
    if (confirm('Clear all saved focus history?')) {
      this.submit(this.api.clearData('focus-history'), 'Focus history cleared.');
    }
  }
  protected reset() {
    if (confirm('Reset all Dayframe data in this browser? This cannot be undone without a backup.')) {
      this.submit(this.api.clearData(), 'Application data reset.', true);
    }
  }

  private submit(request: Observable<void>, message: string, resetTimer = false) {
    this.begin();
    request.subscribe({
      next: () => {
        this.done(message);
        if (resetTimer) {
          try { appStorage().removeItem(timerStorageKey); }
          catch { this.error.set('Saved records changed, but this browser did not allow the timer to be cleared.'); }
        }
      },
      error: error => this.fail(apiError(error)),
    });
  }
  private begin() { this.busy.set(true); this.error.set(''); this.message.set(''); }
  private done(message: string) { this.busy.set(false); this.message.set(message); }
  private fail(error: string) { this.busy.set(false); this.error.set(error); }
}
