import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatNativeDateModule } from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { ApiService, apiError, type Task, type TaskInput, type TaskStatus, type TaskUpdateInput } from './api.service';

type TaskDraft = TaskInput & Partial<Pick<Task, 'description' | 'status'>>;

const blank = (): TaskDraft => ({ title: '', deadline: null, duration: 30, priority: 'medium' });
const priorities = { high: 0, medium: 1, low: 2 };

function dateFromDeadline(deadline: string | null) {
  if (!deadline) return null;
  const [year, month, day] = deadline.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

function deadlineFromDate(date: Date | null) {
  if (!date || !Number.isFinite(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

@Component({
  imports: [FormsModule, MatButtonModule, MatDatepickerModule, MatFormFieldModule, MatInputModule, MatNativeDateModule, MatSelectModule],
  template: `
    <h1>Task Manager</h1>
    <p>Capture work and study tasks, then decide what to do next.</p>
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    @if (message()) { <p class="success" role="status">{{ message() }}</p> }
    <form class="panel" (ngSubmit)="save()" #form="ngForm">
      <h2>{{ editing ? 'Edit task' : 'New task' }}</h2>
      <mat-form-field><mat-label>Title</mat-label><input matInput name="title" [(ngModel)]="draft.title" maxlength="100" required></mat-form-field>
      <div class="grid">
        <mat-form-field>
          <mat-label>Deadline</mat-label>
          <input matInput [matDatepicker]="deadlinePicker" name="deadline" [ngModel]="deadlineDate" (ngModelChange)="changeDeadline($event)">
          <mat-datepicker-toggle matIconSuffix [for]="deadlinePicker"></mat-datepicker-toggle>
          <mat-datepicker #deadlinePicker></mat-datepicker>
        </mat-form-field>
        <mat-form-field><mat-label>Estimated minutes</mat-label><input matInput type="number" name="duration" [(ngModel)]="draft.duration" min="1" max="1440" step="1"></mat-form-field>
        <mat-form-field><mat-label>Priority</mat-label><mat-select name="priority" [(ngModel)]="draft.priority">
          <mat-option value="high">High</mat-option><mat-option value="medium">Medium</mat-option><mat-option value="low">Low</mat-option>
        </mat-select></mat-form-field>
        @if (editing) {
          <mat-form-field><mat-label>Description</mat-label><textarea matInput name="description" [(ngModel)]="draft.description" maxlength="2000"></textarea></mat-form-field>
          <mat-form-field><mat-label>Status</mat-label><mat-select name="status" [(ngModel)]="draft.status">
            @for (option of statusOptions; track option.value) {
              <mat-option [value]="option.value">{{ option.label }}</mat-option>
            }
          </mat-select></mat-form-field>
        }
      </div>
      <div class="actions">
        <button mat-flat-button type="submit" [disabled]="form.invalid || busy() || !loaded()">{{ editing ? 'Save changes' : 'Add task' }}</button>
        @if (editing) { <button mat-button type="button" (click)="cancel()">Cancel</button> }
      </div>
    </form>
    <div class="grid">
      <mat-form-field><mat-label>Filter by status</mat-label><mat-select [value]="filter()" (selectionChange)="filter.set($event.value)">
        <mat-option value="all">All</mat-option>
        @for (option of statusOptions; track option.value) {
          <mat-option [value]="option.value">{{ option.label }}</mat-option>
        }
      </mat-select></mat-form-field>
      <mat-form-field><mat-label>Sort by</mat-label><mat-select [value]="sort()" (selectionChange)="sort.set($event.value)">
        <mat-option value="createdAt">Newest created</mat-option>
        <mat-option value="deadline">Deadline</mat-option><mat-option value="priority">Priority</mat-option><mat-option value="duration">Duration</mat-option><mat-option value="title">Title</mat-option>
      </mat-select></mat-form-field>
    </div>
    @for (task of visible(); track task.id) {
      <article class="panel task-card" [class.task-card--completed]="task.status === 'completed'">
        <div class="task-card__heading">
          <h3>{{ task.title }}</h3>
          <label class="task-completion" [class.task-completion--done]="task.status === 'completed'">
            <input type="checkbox" [checked]="task.status === 'completed'" [disabled]="busy()"
              [attr.aria-label]="task.status === 'completed' ? 'Reopen task: ' + task.title : 'Mark task complete: ' + task.title"
              (change)="toggle(task)">
            <span>{{ task.status === 'completed' ? 'Completed' : 'Mark complete' }}</span>
          </label>
        </div>
        @if (task.description) { <p>{{ task.description }}</p> }
        <p>{{ task.priority }} priority · {{ task.duration }} min · {{ task.deadline || 'No deadline' }} · {{ task.status }}</p>
        <div class="actions">
          <button mat-button [disabled]="busy()" (click)="edit(task)">Edit</button>
          <button mat-button [disabled]="busy()" (click)="remove(task)">Delete</button>
        </div>
      </article>
    } @empty {
      @if (loaded()) { <p>No tasks match this view.</p> }
      @else if (!error()) { <p role="status">Loading tasks...</p> }
    }
  `,
})
export class TaskManager implements OnInit {
  private readonly api = inject(ApiService);
  protected readonly tasks = signal<Task[]>([]);
  protected readonly loaded = signal(false);
  protected readonly error = signal('');
  protected readonly message = signal('');
  protected readonly busy = signal(false);
  protected readonly statusOptions: ReadonlyArray<{ value: TaskStatus; label: string }> = [
    { value: 'pending', label: 'Pending' },
    { value: 'in-progress', label: 'In progress' },
    { value: 'completed', label: 'Completed' },
  ];
  protected readonly filter = signal<TaskStatus | 'all'>('all');
  protected readonly sort = signal('createdAt');
  protected draft: TaskDraft = blank();
  protected deadlineDate: Date | null = null;
  protected editing: string | undefined;
  protected readonly visible = computed(() => this.tasks().filter(t =>
      this.filter() === 'all' || t.status === this.filter())
    .sort((a, b) => {
      switch (this.sort()) {
        case 'createdAt': return b.createdAt.localeCompare(a.createdAt);
        case 'priority': return priorities[a.priority] - priorities[b.priority];
        case 'duration': return a.duration - b.duration;
        case 'title': return a.title.localeCompare(b.title);
        default: return (a.deadline ?? '9999-99-99').localeCompare(b.deadline ?? '9999-99-99');
      }
    }));

  ngOnInit() {
    this.api.tasks().subscribe({
      next: tasks => { this.tasks.set(tasks); this.loaded.set(true); },
      error: error => this.error.set(apiError(error)),
    });
  }
  protected edit(task: Task) {
    this.editing = task.id;
    this.deadlineDate = dateFromDeadline(task.deadline);
    this.draft = {
      title: task.title, description: task.description, deadline: task.deadline, duration: task.duration,
      priority: task.priority, status: task.status,
    };
  }
  protected changeDeadline(date: Date | null) {
    this.deadlineDate = date;
    this.draft.deadline = deadlineFromDate(date);
  }
  protected cancel() { this.editing = undefined; this.draft = blank(); this.deadlineDate = null; }
  protected save() {
    const input: TaskInput | TaskUpdateInput = this.editing
      ? { ...this.draft, description: this.draft.description ?? '', status: this.draft.status ?? 'pending' }
      : { title: this.draft.title, priority: this.draft.priority, deadline: this.draft.deadline, duration: this.draft.duration };
    this.persist(input, this.editing, true, this.editing ? 'Task updated.' : 'Task created.');
  }
  protected toggle(task: Task) {
    const status = task.status === 'completed' ? 'pending' : 'completed';
    this.persist({
      title: task.title, priority: task.priority, deadline: task.deadline, duration: task.duration,
      description: task.description, status,
    }, task.id, false, status === 'completed' ? 'Task completed.' : 'Task reopened.');
  }
  protected remove(task: Task) {
    if (!confirm(`Delete "${task.title}"?`)) return;
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    this.api.deleteTask(task.id).subscribe({
      next: () => {
        this.tasks.update(tasks => tasks.filter(item => item.id !== task.id));
        if (this.editing === task.id) this.cancel();
        this.message.set('Task deleted.');
        this.busy.set(false);
      },
      error: error => this.failed(error),
    });
  }
  private persist(task: TaskInput | TaskUpdateInput, id?: string, clear = false, successMessage = 'Task saved.') {
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    this.api.saveTask(task, id).subscribe({
      next: updated => {
        this.tasks.update(tasks => id ? tasks.map(item => item.id === id ? updated : item) : [...tasks, updated]);
        if (clear) this.cancel();
        this.message.set(successMessage);
        this.busy.set(false);
      },
      error: error => this.failed(error),
    });
  }
  private failed(error: unknown) { this.message.set(''); this.error.set(apiError(error)); this.busy.set(false); }
}
