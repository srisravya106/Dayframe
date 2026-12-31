import { type Route, type Routes } from '@angular/router';

export const pages: (Route & { path: string; label: string })[] = [
  { path: '', label: 'Dashboard', pathMatch: 'full', loadComponent: () => import('./dashboard').then(m => m.Dashboard) },
  { path: 'tasks', label: 'Tasks', loadComponent: () => import('./task-manager').then(m => m.TaskManager) },
  { path: 'planner', label: 'Planner', loadComponent: () => import('./daily-planner').then(m => m.DailyPlanner) },
  { path: 'settings', label: 'Settings', loadComponent: () => import('./settings').then(m => m.Settings) },
];

export const routes: Routes = [
  ...pages,
  { path: 'insights', redirectTo: '', pathMatch: 'full' },
  { path: 'focus', redirectTo: 'planner', pathMatch: 'full' },
  { path: '**', redirectTo: '' },
];
