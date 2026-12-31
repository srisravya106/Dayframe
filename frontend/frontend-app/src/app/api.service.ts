import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, isDevMode } from '@angular/core';
import { defer, Observable, of, throwError } from 'rxjs';
import { appStorage } from './app-storage';
import { BrowserStore, LocalDataError } from './local-store';
import type {
  DashboardData, FocusSession, Plan, PlanBlock, Priority, Task, TaskInput, TaskStatus,
  TaskUpdateInput,
} from './local-store';

export type {
  DashboardData, FocusSession, Plan, PlanBlock, Priority, Task, TaskInput, TaskStatus,
  TaskUpdateInput,
} from './local-store';

export interface RankedTask {
  taskId: string;
  reason: string;
  tradeoff: string;
  suggestedFocusMinutes: number;
  firstAction: string;
}
export interface AiScheduledTask extends RankedTask { tradeoffBlock: boolean }
export interface AiDecisionReason { taskId: string; reason: string; tradeoff: string }
export interface AiNeedsInputTask extends AiDecisionReason { missingInformation: string[] }
export interface AiPlanRecommendation {
  workload: {
    capacityMinutes: number;
    estimatedDemandMinutes: number;
    availableCapacityMinutes: number;
    overloadMinutes: number;
    status: 'capacity_available' | 'balanced' | 'overloaded';
  };
  doToday: AiScheduledTask[];
  doNext: RankedTask[];
  postpone: AiDecisionReason[];
  needsInput: AiNeedsInputTask[];
  ranking: RankedTask[];
  plan: Plan;
  deferred: { taskId: string; reason: string }[];
  explanation: string;
}

export function apiError(error: unknown): string {
  if (error instanceof LocalDataError) return error.message;
  if (error instanceof HttpErrorResponse) {
    if (typeof error.error?.error === 'string') return error.error.error;
    if (!error.status) return 'Cannot reach the local API. Check that the backend is running.';
  }
  return 'The request could not be completed. Please try again.';
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly useBackendApi = isDevMode();
  private get store() { return new BrowserStore(appStorage()); }

  private result<T>(operation: () => T): Observable<T> {
    return defer(() => of(operation()));
  }

  private choose<T>(request: () => Observable<T>, local: () => T): Observable<T> {
    return this.useBackendApi ? request() : this.result(local);
  }

  tasks() {
    return this.choose(() => this.http.get<Task[]>('/api/tasks'), () => this.store.tasks());
  }
  dashboard(day: string) {
    return this.choose(
      () => this.http.get<DashboardData>('/api/dashboard', { params: { day } }),
      () => this.store.dashboard(day),
    );
  }
  plan(day: string) {
    return this.choose(() => this.http.get<Plan | null>(`/api/plans/${day}`), () => this.store.plan(day));
  }
  recommendPlan(day: string, start: number, end: number): Observable<AiPlanRecommendation> {
    if (this.useBackendApi) {
      return this.http.post<AiPlanRecommendation>('/api/ai/plan', { day, start, end });
    }
    return throwError(() => new LocalDataError('AI recommendations are only enabled in local development.'));
  }
  generatePlan(day: string, start: number, end: number) {
    return this.choose(
      () => this.http.post<Plan>(`/api/plans/${day}/generate`, { start, end }),
      () => this.store.generatePlan(day, start, end),
    );
  }
  savePlan(plan: Plan) {
    return this.choose(() => this.http.put<Plan>(`/api/plans/${plan.day}`, plan), () => this.store.savePlan(plan));
  }
  deletePlan(day: string) {
    return this.choose(() => this.http.delete<void>(`/api/plans/${day}`), () => this.store.deletePlan(day));
  }
  focusSessions() {
    return this.choose(() => this.http.get<FocusSession[]>('/api/focus-sessions'), () => this.store.focusSessions());
  }
  saveSession(session: FocusSession) {
    return this.choose(
      () => this.http.post<FocusSession>('/api/focus-sessions', session),
      () => this.store.saveSession(session),
    );
  }
  exportData() {
    return this.choose(
      () => this.http.get('/api/data', { responseType: 'blob' }),
      () => new Blob([this.store.exportData()], { type: 'application/json' }),
    );
  }
  importData(backup: unknown) {
    return this.choose(() => this.http.put<void>('/api/data', backup), () => this.store.importData(backup));
  }
  clearData(part?: 'completed-tasks' | 'focus-history') {
    return this.choose(
      () => this.http.delete<void>(part ? `/api/data/${part}` : '/api/data'),
      () => this.store.clearData(part),
    );
  }
  saveTask(task: TaskInput | TaskUpdateInput, id?: string) {
    const payload = {
      title: task.title,
      deadline: task.deadline,
      duration: task.duration,
      priority: task.priority,
      ...('description' in task ? { description: task.description } : {}),
      ...('status' in task ? { status: task.status } : {}),
    };
    return this.choose(
      () => id
        ? this.http.put<Task>(`/api/tasks/${id}`, payload)
        : this.http.post<Task>('/api/tasks', payload),
      () => this.store.saveTask(task, id),
    );
  }
  deleteTask(id: string) {
    return this.choose(() => this.http.delete<void>(`/api/tasks/${id}`), () => this.store.deleteTask(id));
  }
}
