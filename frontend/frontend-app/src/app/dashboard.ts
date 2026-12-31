import { DatePipe } from '@angular/common';
import { Component, inject, input, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService, apiError, type DashboardData, type Task } from './api.service';
import { localDay } from './local-date';

@Component({
  selector: 'coach-task-list',
  template: `
    <section class="panel">
      <h2>{{ heading() }}</h2>
      <ul>
        @for (task of tasks(); track task.id) {
          <li>{{ task.title }} · {{ task.priority }} priority · {{ task.deadline }} · {{ task.status }}</li>
        }
      </ul>
      @if (!tasks().length) { <p>{{ empty() }}</p> }
    </section>
  `,
})
export class SummaryTasks {
  readonly heading = input.required<string>();
  readonly tasks = input.required<Task[]>();
  readonly empty = input.required<string>();
}

@Component({
  imports: [DatePipe, RouterLink, SummaryTasks],
  template: `
    <h1>Dashboard</h1>
    <p>{{ now | date:'fullDate' }} · <a routerLink="/tasks">Manage tasks</a></p>
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    @else if (data(); as stats) {
      <div class="grid" aria-label="Task and focus statistics">
        <div class="panel"><strong>{{ stats.total }}</strong><br>Total tasks</div>
        <div class="panel"><strong>{{ stats.completed }}</strong><br>Completed</div>
        <div class="panel"><strong>{{ stats.pending }}</strong><br>Pending (including in progress)</div>
        <div class="panel"><strong>{{ stats.focusMinutes }} min</strong><br>Total retained focus time</div>
      </div>
      <div class="grid">
        <coach-task-list heading="Due today" [tasks]="stats.today" empty="No tasks due today." />
        <coach-task-list heading="Overdue" [tasks]="stats.overdue" empty="No overdue tasks." />
      </div>
      <div class="grid" aria-label="Focus highlights">
        <div class="panel"><strong>{{ stats.completedSessions }}</strong><br>Completed focus sessions (30 days)</div>
        <div class="panel"><strong>{{ stats.estimatedMinutes }} min</strong><br>Estimated time across retained tasks</div>
        <div class="panel"><strong>{{ stats.actualMinutes }} min</strong><br>Focus time attributed to tasks</div>
      </div>
      <section class="panel">
        <h2>Focus highlights</h2>
        <ul>@for (note of stats.observations; track note) { <li>{{ note }}</li> }</ul>
      </section>
    } @else { <p role="status">Loading dashboard...</p> }
  `,
})
export class Dashboard implements OnInit {
  private readonly api = inject(ApiService);
  protected readonly now = new Date();
  protected readonly data = signal<DashboardData | null>(null);
  protected readonly error = signal('');

  ngOnInit() {
    this.api.dashboard(localDay(this.now)).subscribe({
      next: data => this.data.set(data), error: error => this.error.set(apiError(error)),
    });
  }
}
