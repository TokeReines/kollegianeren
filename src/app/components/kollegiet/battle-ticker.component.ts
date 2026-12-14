import {Component, computed, inject, input} from '@angular/core';
import {toObservable, toSignal} from '@angular/core/rxjs-interop';
import {RouterLink} from '@angular/router';
import {switchMap} from 'rxjs';
import {MatIconModule} from '@angular/material/icon';
import {Battle, scoreboard} from '../../interfaces/kollegiet';
import {AuthService} from '../../services/auth.service';
import {KollegietService} from '../../services/kollegiet.service';
import {LeagueService} from '../../services/league.service';
import {TranslatePipe} from '../../translate.pipe';
import {KitchenChipComponent} from './kitchen-chip.component';
import {liveBoard} from './live-board';

// One live battle between kitchens, as a chip in the buy page's "Lige nu" row: its name and the
// top three kitchens, with a pop when one moves. A tap opens the battle in Kollegiet, where the gym
// taps are. Only for kitchens in the battle, so only their tablets listen.
@Component({
  selector: 'app-battle-ticker',
  imports: [RouterLink, MatIconModule, KitchenChipComponent, TranslatePipe],
  template: `
    <a class="now-chip" [routerLink]="['/kollegiet/battle', battle().id]">
      <span class="now-dot" aria-hidden="true"></span>
      <mat-icon>{{ icon() }}</mat-icon>
      <b>{{ battle().title }}</b>
      @for (r of rows().slice(0, 3); track r.kitchenId) {
        <span class="row" [class.mine]="r.kitchenId === me()" [class.bump]="live.bumped().has(r.kitchenId)"
              [attr.aria-label]="('KOL_RANK' | translate) + ' ' + r.rank + ': ' + kollegiet.card(r.kitchenId).name + ', ' + r.score + ' ' + (unit() | translate)">
          @if (r.rank === 1 && r.score > 0) { <span aria-hidden="true">🏆</span> }
          <app-kitchen-chip [kitchenId]="r.kitchenId" [iconOnly]="true" />
          <b aria-hidden="true">{{ r.score }}</b>
        </span>
      }
    </a>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .row { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px 2px 2px; border-radius: 14px; --chip-size: 24px;
      background: var(--mat-sys-surface-container); transition: background-color 300ms; }
    .row b { font: var(--mat-sys-label-large); font-variant-numeric: tabular-nums; }
    .row.mine { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .row.bump { background: var(--mat-sys-tertiary); color: var(--mat-sys-on-tertiary); }
  `,
})
export class BattleTickerComponent {
  private readonly league = inject(LeagueService);
  protected readonly kollegiet = inject(KollegietService);
  private readonly auth = inject(AuthService);
  readonly battle = input.required<Battle>();

  private readonly id = computed(() => this.battle().id);
  private readonly tallies = toSignal(toObservable(this.id).pipe(switchMap(id => this.league.tallies(id))), {initialValue: null});
  protected readonly rows = computed(() => scoreboard(this.battle(), this.tallies() ?? [], this.league.now()));
  protected readonly live = liveBoard(this.rows, computed(() => this.tallies() ? this.id() : ''), r => r.kitchenId);
  protected readonly me = computed(() => this.auth.membership()?.kitchenId ?? '');
  protected readonly icon = computed(() => LeagueService.metricIcon(this.battle().metric));
  // What the number counts: øl, spisende, besøg...
  protected readonly unit = computed(() => 'KOL_UNIT_' + this.battle().metric);

}
