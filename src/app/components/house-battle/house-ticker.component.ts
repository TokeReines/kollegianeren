import {Component, computed, inject, input, output} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {MatIconModule} from '@angular/material/icon';
import {HouseBattle, houseBoard} from '../../interfaces/house-battle';
import {UserService} from '../../services/user.service';
import {TranslatePipe} from '../../translate.pipe';
import {ResidentAvatarComponent} from '../shared/resident-avatar.component';
import {houseIcon} from './house-battle-card.component';
import {liveBoard} from '../kollegiet/live-board';

const SHOWN = 6;

// A live battle inside the kitchen on the buy page, to look at: the top of the standings in a
// line, and a pop when someone moves. A tap opens the kitchen's battles (HouseBattlesPanelComponent).
@Component({
  selector: 'app-house-ticker',
  imports: [MatIconModule, ResidentAvatarComponent, TranslatePipe],
  template: `
    <div class="ticker" role="button" tabindex="0" (click)="opened.emit()" (keydown.enter)="opened.emit()"
         [attr.aria-label]="('HOUSE_TITLE' | translate) + ': ' + battle().title">
      <span class="title">
        <mat-icon>{{ icon() }}</mat-icon>
        <b>{{ battle().title }}</b>
      </span>
      <ol class="rows">
        @for (r of rows(); track r.userId) {
          <li [class.bump]="live.bumped().has(r.userId)" [attr.aria-label]="('KOL_RANK' | translate) + ' ' + r.rank + ': ' + r.resident.name + ', ' + r.score">
            @if (r.rank === 1 && r.score > 0) {
              <span class="cup" aria-hidden="true">🏆</span>
            } @else {
              <span class="rank" aria-hidden="true">{{ r.rank }}</span>
            }
            <app-resident-avatar [resident]="r.resident" [size]="24" />
            <span aria-hidden="true">{{ r.resident.name }}</span>
            <span class="score" aria-hidden="true"><b>{{ r.score }}</b></span>
          </li>
        } @empty {
          <li class="none">{{ "HOUSE_EMPTY_" + battle().who | translate }}</li>
        }
      </ol>
    </div>
  `,
  styles: `
    :host { display: block; flex: 1; min-width: 0; }
    .ticker { display: flex; align-items: center; gap: 12px; padding: 4px 8px 4px 12px; border-radius: 14px; min-height: 40px; box-sizing: border-box;
      background: var(--mat-sys-surface-container); border: 1px solid var(--mat-sys-tertiary); min-width: 0; cursor: pointer; }
    .title { display: flex; align-items: center; gap: 6px; white-space: nowrap; min-width: 0; flex: 0 1 auto; }
    .title b { overflow: hidden; text-overflow: ellipsis; }
    .title mat-icon { color: var(--mat-sys-tertiary); }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; gap: 6px; overflow-x: auto; min-width: 0; flex: 1; scrollbar-width: none; }
    li { display: flex; align-items: center; gap: 6px; padding: 2px 10px 2px 4px; border-radius: 16px; white-space: nowrap;
      background: var(--mat-sys-surface-container-high); transition: background-color 300ms; }
    li.bump { background: var(--mat-sys-tertiary); color: var(--mat-sys-on-tertiary); }
    li.none { background: none; color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); }
    .rank { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center;
      font: var(--mat-sys-label-medium); background: var(--mat-sys-surface); border: 1px solid var(--mat-sys-outline-variant); }
    .cup { flex: none; width: 22px; text-align: center; }
    .score { padding-left: 8px; border-left: 1px solid var(--mat-sys-outline-variant); }
    .score b { font: var(--mat-sys-label-large); font-variant-numeric: tabular-nums; }
    @media (max-width: 760px) { .title b { display: none; } .ticker { gap: 8px; } }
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
