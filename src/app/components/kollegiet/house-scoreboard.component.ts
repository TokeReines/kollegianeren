import {Component, computed, effect, inject, signal, untracked} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {ActivatedRoute, Router} from '@angular/router';
import {interval, map} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {houseBoard, houseState} from '../../interfaces/house-battle';
import {HouseBattleService} from '../../services/house-battle.service';
import {NavHistory} from '../../services/nav-history.service';
import {UserService} from '../../services/user.service';
import {millis} from '../../time';
import {TranslatePipe} from '../../translate.pipe';
import {ResidentAvatarComponent} from '../shared/resident-avatar.component';
import {houseIcon} from './house-battle-card.component';
import {clockText, liveBoard} from './live-board';

// A battle inside the kitchen full screen, for the TV at a party: the residents in it with big
// counters, who just moved, the lead changing hands, and confetti when it is over. Looks like the
// scoreboard between kitchens (its styles).
@Component({
  selector: 'app-house-scoreboard',
  imports: [MatButtonModule, MatIconModule, TranslatePipe, ResidentAvatarComponent],
  template: `
    <div class="screen">
      <button mat-icon-button class="back" (click)="back()" [attr.aria-label]="'BACK' | translate"><mat-icon>arrow_back</mat-icon></button>
      @if (battle(); as b) {
        <header>
          <mat-icon class="metric">{{ icon() }}</mat-icon>
          <div>
            <h1>{{ b.title }}</h1>
            <p class="sub">{{ (b.category === 'all' ? 'HOUSE_CATEGORY_all' : 'CATEGORY_' + b.category) | translate }}</p>
          </div>
          <div class="clock">
            <span class="label">{{ "KOL_CLOCK_" + state() | translate }}</span>
            @if (state() !== 'ended') {
              <span class="time">{{ countdown() }}</span>
            }
          </div>
        </header>

        @if (leader(); as name) {
          <div class="lead">{{ name }} {{ "KOL_TAKES_LEAD" | translate }}</div>
        }

        <ol class="rows">
          @for (r of rows(); track r.userId) {
            <li [class.bump]="live.bumped().has(r.userId)" [class.winner]="state() === 'ended' && r.rank === 1 && r.score > 0">
              <span class="rank">{{ r.rank === 1 && r.score > 0 ? '🏆' : r.rank }}</span>
              <span class="who house"><app-resident-avatar [resident]="r.resident" [size]="56" /> <b>{{ r.resident.name }}</b></span>
              <span class="bar"><span class="fill" [style.width]="width(r.score)"></span></span>
              <span class="burst"></span>
              <span class="score">{{ r.score }}</span>
            </li>
          } @empty {
            <p class="empty">{{ "HOUSE_EMPTY_" + b.who | translate }}</p>
          }
        </ol>

        <div class="toasts" aria-live="polite">
          @for (x of live.bumps(); track x.at + x.id) {
            <span class="toast">{{ name(x.id) }} +{{ x.n }}</span>
          }
        </div>
      } @else {
        <p class="empty">{{ "KOL_BATTLE_GONE" | translate }}</p>
      }

      @if (confetti()) {
        <div class="confetti" aria-hidden="true">
          @for (p of pieces; track $index) {
            <i [style.left.%]="p.left" [style.animation-delay.s]="p.delay" [style.background]="'hsl(' + p.hue + ' 80% 60%)'"></i>
          }
        </div>
      }
    </div>
  `,
  styleUrl: './scoreboard.component.scss',
  styles: `.who.house { display: flex; align-items: center; gap: 12px; min-width: 0; } .who.house b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
})
export class HouseScoreboardComponent {
  private readonly house = inject(HouseBattleService);
  private readonly router = inject(Router);
  private readonly history = inject(NavHistory);
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map(p => p.get('id') ?? '')), {initialValue: ''});
  private readonly residents = toSignal(inject(UserService).listActive(), {initialValue: null});

  protected readonly battle = computed(() => this.house.battles().find(b => b.id === this.id()) ?? null);
  // Every second, for the countdown.
  private readonly clock = toSignal(interval(1000).pipe(map(() => Date.now())), {initialValue: Date.now()});
  protected readonly state = computed(() => {
    const b = this.battle();
    return b ? houseState(b, this.clock()) : null;
  });
  protected readonly rows = computed(() => {
    const b = this.battle();
    return b ? houseBoard(b, this.residents() ?? []) : [];
  });
  protected readonly max = computed(() => Math.max(1, ...this.rows().map(r => r.score)));
  protected readonly live = liveBoard(this.rows, computed(() => this.residents() && this.battle() ? this.id() : ''), r => r.userId);
  protected readonly leader = computed(() => {
    const id = this.live.leadChange();
    return id ? this.name(id) : null;
  });
  protected readonly icon = computed(() => houseIcon(this.battle()?.category ?? 'all'));
  protected readonly confetti = signal(false);
  protected readonly pieces = Array.from({length: 60}, (_, i) => ({left: (i * 37) % 100, delay: (i % 12) * 0.25, hue: (i * 47) % 360}));

  protected readonly countdown = computed(() => {
    const b = this.battle();
    return b ? clockText((this.state() === 'upcoming' ? millis(b.from) : millis(b.to)) - this.clock()) : '';
  });

  constructor() {
    // Confetti when it ends while the screen is on, and for a minute on a fresh look at the result.
    let wasLive = false;
    effect(() => {
      const state = this.state();
      untracked(() => {
        if (state === 'live') {
          wasLive = true;
        } else if (state === 'ended' && (wasLive || this.clock() - millis(this.battle()?.to) < 60e3)) {
          wasLive = false;
          this.confetti.set(true);
          setTimeout(() => this.confetti.set(false), 8000);
        }
      });
    });
  }

  protected name(userId: string): string {
    return this.residents()?.find(r => r.id === userId)?.name ?? '';
  }

  protected width(score: number) {
    return `${Math.max(4, 100 * score / this.max())}%`;
  }

  // Back to the page it was opened from; to Kollegiet's battles when there is none.
  protected back() {
    const previous = this.history.previous;
    if (previous && !previous.startsWith('/kollegiet/battle/')) {
      this.router.navigateByUrl(previous);
    } else {
      this.router.navigate(['/kollegiet'], {queryParams: {tab: 'battles'}});
    }
  }
}
