import {Component, computed, inject, input, output} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {MatIconModule} from '@angular/material/icon';
import {HouseBattle, houseBoard} from '../../interfaces/house-battle';
import {UserService} from '../../services/user.service';
import {TranslatePipe} from '../../translate.pipe';
import {ResidentAvatarComponent} from '../shared/resident-avatar.component';
import {houseIcon} from './house-battle-card.component';
import {liveBoard} from '../kollegiet/live-board';

const SHOWN = 3;

// A live battle inside the kitchen, as a chip in the buy page's "Lige nu" row: its name and the top
// three, with a pop when someone moves. A tap opens the kitchen's battles (HouseBattlesPanelComponent).
@Component({
  selector: 'app-house-ticker',
  imports: [MatIconModule, ResidentAvatarComponent, TranslatePipe],
  template: `
    <div class="now-chip" role="button" tabindex="0" (click)="opened.emit()" (keydown.enter)="opened.emit()"
         [attr.aria-label]="('HOUSE_TITLE' | translate) + ': ' + battle().title">
      <span class="now-dot" aria-hidden="true"></span>
      <mat-icon>{{ icon() }}</mat-icon>
      <b>{{ battle().title }}</b>
      @for (r of rows(); track r.userId) {
        <span class="row" [class.bump]="live.bumped().has(r.userId)"
              [attr.aria-label]="('KOL_RANK' | translate) + ' ' + r.rank + ': ' + r.resident.name + ', ' + r.score">
          @if (r.rank === 1 && r.score > 0) { <span aria-hidden="true">🏆</span> }
          <app-resident-avatar [resident]="r.resident" [size]="24" />
          <b aria-hidden="true">{{ r.score }}</b>
        </span>
      } @empty {
        <span class="sub">{{ "HOUSE_EMPTY_" + battle().who | translate }}</span>
      }
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .row { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px 2px 2px; border-radius: 14px;
      background: var(--mat-sys-surface-container); transition: background-color 300ms; }
    .row b { font: var(--mat-sys-label-large); font-variant-numeric: tabular-nums; }
    .row.bump { background: var(--mat-sys-tertiary); color: var(--mat-sys-on-tertiary); }
  `,
})
export class HouseTickerComponent {
  readonly battle = input.required<HouseBattle>();
  // A tap anywhere on the strip: the buy page opens the kitchen's battles.
  readonly opened = output<void>();
  private readonly residents = toSignal(inject(UserService).listActive(), {initialValue: null});
  private readonly board = computed(() => houseBoard(this.battle(), this.residents() ?? []));
  protected readonly rows = computed(() => this.board().slice(0, SHOWN));
  protected readonly live = liveBoard(this.board, computed(() => this.residents() ? this.battle().id : ''), r => r.userId);
  protected readonly icon = computed(() => houseIcon(this.battle().category));
}
