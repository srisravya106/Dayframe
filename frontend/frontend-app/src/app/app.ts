import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { pages } from './app.routes';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <header class="shell-header">
      <a class="brand" routerLink="/">Dayframe</a>
      <nav aria-label="Main navigation">
        @for (item of navigation; track item.path) {
          <a [routerLink]="['/', item.path]" routerLinkActive="current" ariaCurrentWhenActive="page"
             [routerLinkActiveOptions]="{ exact: true }">{{ item.label }}</a>
        }
      </nav>
    </header>
    <main class="shell-main"><router-outlet /></main>
  `,
})
export class App {
  protected readonly navigation = pages;
}
