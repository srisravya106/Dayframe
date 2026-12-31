import { NgTemplateOutlet } from '@angular/common';
import { Component, inject, isDevMode, OnInit, signal, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatNativeDateModule } from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { forkJoin, type Observable } from 'rxjs';
import { ApiService, apiError, type AiPlanRecommendation, type Plan, type Task } from './api.service';
import { appStorage } from './app-storage';
import { localDay } from './local-date';
import { Pomodoro } from './pomodoro';
import { restoreTimer, timerStorageKey } from './timer-state';

type FocusLocation =
  | { kind: 'block'; taskId: string; index: number }
  | { kind: 'activeTask'; taskId: string | null; taskTitle: string | null };

function time(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
}
function minutes(value: string) {
  const [hours, mins] = value.split(':').map(Number);
  return hours * 60 + mins;
}
function dateFromDay(day: string) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}
function dayFromDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

@Component({
  imports: [FormsModule, MatButtonModule, MatDatepickerModule, MatFormFieldModule, MatInputModule, MatNativeDateModule, MatSelectModule, NgTemplateOutlet, Pomodoro],
  template: `
    <h1>Daily Focus Plan</h1>
    <p>Review workload and trade-offs, then approve a realistic focus plan for today.</p>
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    @if (message()) { <p class="success" role="status">{{ message() }}</p> }
    <p role="note">
      @if (aiEnabled) {
        AI recommendations run through the local backend.
      } @else {
        Tasks stay in this tab only. AI recommendations are planned for a future release.
      }
    </p>
    <section class="panel">
      <div class="grid">
        <mat-form-field>
          <mat-label>Plan date</mat-label>
          <input matInput [matDatepicker]="planDatePicker" [ngModel]="selectedDate" (ngModelChange)="changeDay($event)" [disabled]="busy() || aiBusy() || focusSaving()">
          <mat-datepicker-toggle matIconSuffix [for]="planDatePicker"></mat-datepicker-toggle>
          <mat-datepicker #planDatePicker></mat-datepicker>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Available from</mat-label>
          <input matInput type="time" [(ngModel)]="start" (ngModelChange)="availabilityChanged()" [disabled]="busy() || aiBusy() || focusSaving()">
          <button mat-button matSuffix type="button" aria-label="Set available from to current time" [disabled]="busy() || aiBusy() || focusSaving()" (click)="setStartToCurrentTime()">Use now</button>
        </mat-form-field>
        <mat-form-field><mat-label>Available until</mat-label><input matInput type="time" [(ngModel)]="end" (ngModelChange)="availabilityChanged()" [disabled]="busy() || aiBusy() || focusSaving()"></mat-form-field>
      </div>
      @if (aiEnabled) {
        <p><strong>AI recommendations:</strong> Sends task titles, status, priority, deadlines, and estimates to Gemini through the local backend. Descriptions stay in this browser.</p>
      } @else {
        <p><strong>AI recommendations:</strong> Coming soon in the GitHub Pages demo. No task data is sent to an AI service.</p>
      }
      <p><strong>Auto-fill schedule:</strong> Uses fixed priority, deadline and duration rules; it does not use AI. You can edit the blocks before saving.</p>
      <div class="actions">
        <button mat-flat-button [disabled]="busy() || aiBusy() || focusSaving() || !ready() || !start || !end" (click)="generate()">Auto-fill schedule</button>
        @if (aiEnabled) {
          <button mat-stroked-button [disabled]="busy() || aiBusy() || focusSaving() || !ready() || !start || !end" (click)="recommendAiPlan()">AI recommendations</button>
        } @else {
          <button mat-stroked-button (click)="showAiPlaceholder()">AI recommendations</button>
        }
        <button mat-stroked-button [disabled]="busy() || aiBusy() || focusSaving() || !ready() || !start || !end || !tasks().length" (click)="add()">Add block</button>
        <button mat-stroked-button [disabled]="busy() || aiBusy() || focusSaving() || !ready() || !start || !end" (click)="save()">Save plan</button>
        <button mat-stroked-button [disabled]="busy() || aiBusy() || focusSaving() || !ready()" (click)="resetPlan()">Reset plan</button>
      </div>
    </section>
    @if (aiError()) { <p class="error" role="alert">{{ aiError() }}</p> }
    @if (aiRecommendation(); as recommendation) {
      <section class="panel" aria-live="polite">
        <h2>AI workload assessment</h2>
        <p>{{ recommendation.explanation }}</p>
        <p>{{ recommendation.workload.estimatedDemandMinutes }} estimated minutes across open tasks; {{ recommendation.workload.capacityMinutes }} minutes available.</p>
        <h3>Do today</h3>
        @for (item of recommendation.doToday; track item.taskId) {
          <article>
            <h4>{{ taskTitle(item.taskId) }} · {{ item.suggestedFocusMinutes }} min</h4>
            <p>{{ item.reason }}</p>
            <p><strong>Trade-off:</strong> {{ item.tradeoff }}</p>
            <p><strong>First action:</strong> {{ item.firstAction }}</p>
          </article>
        } @empty { <p>No tasks recommended for today.</p> }
        <h3>Do next</h3>
        @for (item of recommendation.doNext; track item.taskId) {
          <article>
            <h4>{{ taskTitle(item.taskId) }} · {{ item.suggestedFocusMinutes }} min</h4>
            <p>{{ item.reason }}</p>
            <p><strong>First action:</strong> {{ item.firstAction }}</p>
          </article>
        } @empty { <p>No additional tasks recommended.</p> }
        @if (recommendation.postpone.length) {
          <h3>Postpone</h3>
          @for (item of recommendation.postpone; track item.taskId) {
            <p><strong>{{ taskTitle(item.taskId) }}:</strong> {{ item.reason }}</p>
          }
        }
        @if (recommendation.needsInput.length) {
          <h3>Needs your input</h3>
          @for (item of recommendation.needsInput; track item.taskId) {
            <p><strong>{{ taskTitle(item.taskId) }}:</strong> {{ item.missingInformation.join(', ') }}</p>
          }
        }
        <div class="actions">
          <button mat-flat-button [disabled]="busy() || aiBusy() || focusSaving()" (click)="acceptAiPlan()">Apply AI plan</button>
          <button mat-button (click)="dismissAiPlan()">Dismiss</button>
        </div>
      </section>
    }
    <ng-template #pomodoroTemplate let-request="request">
      <app-pomodoro [focusRequest]="request" />
    </ng-template>
    @if (hasActiveTaskFocus()) {
      <section class="panel">
        <h2>{{ focusTaskHeading() }}</h2>
        <ng-container [ngTemplateOutlet]="pomodoroTemplate" [ngTemplateOutletContext]="{ request: focusRequest() }"></ng-container>
      </section>
    }
    @if (ready() && !blocks().length) { <p>No blocks yet. Auto-fill the schedule or add one manually.</p> }
    @for (block of blocks(); track $index; let i = $index) {
      <section class="panel">
        <h2>Block {{ i + 1 }}</h2>
        <div class="grid">
          <mat-form-field><mat-label>Task</mat-label><mat-select [(ngModel)]="block.taskId" (ngModelChange)="changeBlockTask(i, $event)" [disabled]="busy() || aiBusy() || focusSaving()">
            @for (task of tasks(); track task.id) { <mat-option [value]="task.id">{{ task.title }}</mat-option> }
          </mat-select></mat-form-field>
          <mat-form-field><mat-label>Starts</mat-label><input matInput type="time" [(ngModel)]="block.start" [disabled]="busy() || aiBusy() || focusSaving()"></mat-form-field>
          <mat-form-field><mat-label>Ends</mat-label><input matInput type="time" [(ngModel)]="block.end" [disabled]="busy() || aiBusy() || focusSaving()"></mat-form-field>
        </div>
        @let remaining = estimatedRemainingAfterPlan(block.taskId);
        @if (remaining !== null) { <p><strong>Estimated work remaining after today's planned blocks:</strong> {{ remaining }} min</p> }
        <div class="actions">
          @if (taskForBlock(block.taskId); as task) {
            <button mat-flat-button [disabled]="busy() || aiBusy() || focusSaving()" (click)="toggleTaskCompletion(task.id)">
              {{ task.status === 'completed' ? 'Reopen task' : 'Mark task complete' }}
            </button>
          }
          <button mat-button [disabled]="busy() || aiBusy() || focusSaving()" (click)="removeBlock(i)">Remove block</button>
          <button mat-stroked-button [disabled]="busy() || aiBusy() || focusSaving()" (click)="startFocus(block.taskId, i)">Start focus</button>
        </div>
        @if (isFocusLocation(block.taskId, i)) {
          <ng-container [ngTemplateOutlet]="pomodoroTemplate" [ngTemplateOutletContext]="{ request: focusRequest() }"></ng-container>
        }
      </section>
    }
  `,
})
export class DailyPlanner implements OnInit {
  private readonly api = inject(ApiService);
  @ViewChild(Pomodoro) private pomodoro?: Pomodoro;
  protected readonly aiEnabled = isDevMode();
  protected day = localDay();
  protected selectedDate = dateFromDay(this.day);
  protected start = '09:00';
  protected end = '17:00';
  protected readonly blocks = signal<{ taskId: string; start: string; end: string }[]>([]);
  protected readonly tasks = signal<Task[]>([]);
  protected readonly ready = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly error = signal('');
  protected readonly aiError = signal('');
  protected readonly aiBusy = signal(false);
  protected readonly aiRecommendation = signal<AiPlanRecommendation | null>(null);
  protected readonly focusLocation = signal<FocusLocation | null>(null);
  protected readonly focusRequest = signal<{ taskId: string; taskTitle: string } | null>(null);

  ngOnInit() { this.load(); this.restoreFocusLocation(); }
  protected changeDay(date: Date | null) {
    if (!date || !Number.isFinite(date.getTime())) return;
    this.moveFocusToTaskCard();
    this.day = dayFromDate(date);
    this.selectedDate = dateFromDay(this.day);
    this.clearAiRecommendation();
    this.load();
  }
  protected availabilityChanged() { this.clearAiRecommendation(); }
  protected setStartToCurrentTime() {
    const now = new Date();
    this.start = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    this.availabilityChanged();
  }
  protected taskTitle(id: string) { return this.tasks().find(task => task.id === id)?.title ?? 'Unavailable task'; }
  protected taskForBlock(id: string) { return this.tasks().find(task => task.id === id); }
  protected estimatedRemainingAfterPlan(taskId: string) {
    const estimate = this.tasks().find(task => task.id === taskId)?.duration;
    if (estimate === undefined) return null;
    const plannedMinutes = this.blocks().reduce((total, block) => {
      if (block.taskId !== taskId) return total;
      const duration = minutes(block.end) - minutes(block.start);
      return total + (Number.isFinite(duration) ? Math.max(0, duration) : 0);
    }, 0);
    return Math.max(0, estimate - plannedMinutes);
  }
  protected focusSaving() { return this.pomodoro?.isSavingSession() ?? false; }
  protected isFocusLocation(taskId: string, index: number) {
    const location = this.focusLocation();
    return location?.kind === 'block' && location.taskId === taskId && location.index === index;
  }
  protected hasActiveTaskFocus() { return this.focusLocation()?.kind === 'activeTask'; }
  protected focusTaskHeading() {
    const location = this.focusLocation();
    if (location?.kind !== 'activeTask') return '';
    return location.taskTitle || (location.taskId ? this.taskTitle(location.taskId) : 'Active focus timer');
  }
  protected startFocus(taskId: string, index: number) {
    if (this.focusSaving()) return;
    const title = this.taskTitle(taskId);
    if (this.pomodoro && !this.pomodoro.startForTask(taskId, title)) return;
    this.focusRequest.set(this.pomodoro ? null : { taskId, taskTitle: title });
    this.focusLocation.set({ kind: 'block', taskId, index });
  }
  protected changeBlockTask(index: number, taskId: string) {
    const location = this.focusLocation();
    if (location?.kind === 'block' && location.index === index && location.taskId !== taskId) {
      this.moveFocusToTaskCard();
    }
  }
  protected removeBlock(index: number) {
    const location = this.focusLocation();
    if (location?.kind === 'block') {
      if (location.index === index) this.moveFocusToTaskCard();
      else if (location.index > index) this.focusLocation.set({ ...location, index: location.index - 1 });
    }
    this.blocks.update(blocks => blocks.filter((_, blockIndex) => blockIndex !== index));
  }
  protected showAiPlaceholder() {
    this.message.set('AI recommendations are coming soon. This demo currently uses rule-based auto-fill and sends no data to an AI service.');
  }
  protected recommendAiPlan() {
    this.clearAiRecommendation();
    this.aiBusy.set(true);
    this.api.recommendPlan(this.day, minutes(this.start), minutes(this.end)).subscribe({
      next: recommendation => {
        this.aiRecommendation.set(recommendation);
        this.aiBusy.set(false);
      },
      error: error => {
        this.aiError.set(apiError(error));
        this.aiBusy.set(false);
      },
    });
  }
  protected acceptAiPlan() {
    const recommendation = this.aiRecommendation();
    if (!recommendation) return;
    if (recommendation.plan.day !== this.day ||
        recommendation.plan.start !== minutes(this.start) ||
        recommendation.plan.end !== minutes(this.end)) {
      this.aiError.set('Availability changed. Request new recommendations before applying them.');
      return;
    }
    if (this.focusLocation()?.kind === 'block') this.moveFocusToTaskCard();
    this.render(recommendation.plan);
    this.clearAiRecommendation();
    this.message.set('AI plan applied. Save plan to keep it.');
  }
  protected dismissAiPlan() {
    this.clearAiRecommendation();
  }
  protected generate() {
    if (this.focusLocation()?.kind === 'block') this.moveFocusToTaskCard();
    this.clearAiRecommendation();
    this.submit(this.api.generatePlan(this.day, minutes(this.start), minutes(this.end)), 'Draft generated. Save to keep your changes.');
  }
  protected add() {
    this.blocks.update(blocks => [...blocks, { taskId: this.tasks()[0].id, start: this.start, end: this.end }]);
  }
  protected save() {
    this.submit(this.api.savePlan({
      day: this.day, start: minutes(this.start), end: minutes(this.end),
      blocks: this.blocks().map(block => ({ taskId: block.taskId, start: minutes(block.start), end: minutes(block.end) })),
    }), 'Plan saved.');
  }
  protected toggleTaskCompletion(taskId: string) {
    const task = this.taskForBlock(taskId);
    if (!task || this.busy() || this.aiBusy() || this.focusSaving()) return;
    const status = task.status === 'completed' ? 'pending' : 'completed';
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    this.api.saveTask({
      title: task.title,
      description: task.description,
      deadline: task.deadline,
      duration: task.duration,
      priority: task.priority,
      status,
    }, task.id).subscribe({
      next: updated => {
        this.tasks.update(tasks => tasks.map(item => item.id === updated.id ? updated : item));
        this.message.set(status === 'completed' ? 'Task completed.' : 'Task reopened.');
        this.busy.set(false);
      },
      error: error => this.fail(error),
    });
  }
  protected resetPlan() {
    if (!this.ready() || this.busy() || this.aiBusy()) return;
    if (!confirm(`Reset the plan for ${this.day}? The saved plan for this day will be deleted and the Planner editor cleared. Tasks, focus history, the timer, and plans for other days will remain unchanged.`)) return;
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    this.api.deletePlan(this.day).subscribe({
      next: () => {
        this.moveFocusToTaskCard();
        this.start = '09:00';
        this.end = '17:00';
        this.blocks.set([]);
        this.message.set('Plan reset.');
        this.busy.set(false);
      },
      error: error => this.fail(error),
    });
  }
  private load() {
    this.ready.set(false);
    this.error.set('');
    this.message.set('');
    this.blocks.set([]);
    if (!this.day) return;
    this.busy.set(true);
    forkJoin({ tasks: this.api.tasks(), plan: this.api.plan(this.day) }).subscribe({
      next: ({ tasks, plan }) => {
        this.tasks.set(tasks);
        this.render(plan);
        this.busy.set(false);
        this.ready.set(true);
      },
      error: error => this.fail(error),
    });
  }
  private clearAiRecommendation() {
    this.aiError.set('');
    this.aiRecommendation.set(null);
  }
  private submit(request: Observable<Plan>, message: string) {
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    request.subscribe({
      next: plan => { this.render(plan); this.message.set(message); this.busy.set(false); },
      error: error => this.fail(error),
    });
  }
  private render(plan: Plan | null) {
    this.start = plan ? time(plan.start) : '09:00';
    this.end = plan ? time(plan.end) : '17:00';
    this.blocks.set(plan?.blocks.map(b => ({ taskId: b.taskId, start: time(b.start), end: time(b.end) })) ?? []);
  }
  private moveFocusToTaskCard() {
    const location = this.focusLocation();
    if (!location || location.kind === 'activeTask') return;
    this.focusLocation.set({ kind: 'activeTask', taskId: location.taskId, taskTitle: this.taskTitle(location.taskId) });
    this.focusRequest.set(null);
  }
  private restoreFocusLocation() {
    try {
      const timer = restoreTimer(appStorage().getItem(timerStorageKey));
      if (timer.id) this.focusLocation.set({ kind: 'activeTask', taskId: timer.taskId, taskTitle: timer.taskTitle });
    } catch {
      this.error.set('Could not restore the saved timer. A new timer is ready.');
    }
  }
  private fail(error: unknown) { this.error.set(apiError(error)); this.busy.set(false); }
}
