import {Component, computed, inject, input, signal} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {DatePipe} from '@angular/common';
import {RouterLink} from '@angular/router';
import {map} from 'rxjs';
import {MatDialog} from '@angular/material/dialog';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatIconModule} from '@angular/material/icon';
import {HouseBattle, HouseCategory, houseBoard, houseState} from '../../interfaces/house-battle';
import {User, byRoom} from '../../interfaces/user';
import {AuthService} from '../../services/auth.service';
import {HouseBattleService} from '../../services/house-battle.service';
import {LeagueService} from '../../services/league.service';
import {Notify} from '../../services/notify.service';
import {TranslateService} from '../../services/translate.service';
import {UserService} from '../../services/user.service';
import {TranslatePipe} from '../../translate.pipe';
import {Confirm} from '../confirm-dialog/confirm-dialog.component';
import {ResidentAvatarComponent} from '../shared/resident-avatar.component';
import {HouseSignUpData, HouseSignUpDialogComponent} from './house-battle-dialogs';

const SHOWN = 8;

export function houseIcon(category: HouseCategory): string {
  return {all: 'local_bar', beer: 'sports_bar', cider: 'local_bar', soda: 'local_drink', water: 'water_drop', wine: 'wine_bar',
    spirits: 'liquor', snack: 'cookie', other: 'category'}[category];
}

// One battle inside the kitchen: what counts, when, who is in, the standings, and signing up.
@Component({
  selector: 'app-house-battle-card',
  imports: [DatePipe, RouterLink, MatButtonModule, MatCardModule, MatIconModule, TranslatePipe, ResidentAvatarComponent],
  template: `
    <mat-card appearance="outlined" class="battle" [class.live]="state() === 'live'" [id]="'house-' + battle().id">
      <header>
        <mat-icon class="metric">{{ icon() }}</mat-icon>
        <div class="head">
          <b>{{ battle().title }}</b>
          <span class="hint">
            {{ (battle().category === 'all' ? 'HOUSE_CATEGORY_all' : 'CATEGORY_' + battle().category) | translate }} ·
            {{ "HOUSE_WHO_" + battle().who | translate }} ·
            {{ battle().from.toDate() | date:'EEE d/M HH:mm' }} {{ "KOL_UNTIL" | translate }} {{ battle().to.toDate() | date:'EEE d/M HH:mm' }}
          </span>
        </div>
        <span class="state" [attr.data-state]="state()">{{ "KOL_STATE_" + state() | translate }}</span>
      </header>
      <ol class="rows">
        @for (r of shown(); track r.userId) {
          <li [class.first]="r.rank === 1 && r.score > 0">
            <span class="rank">{{ r.rank === 1 && r.score > 0 ? '🏆' : r.rank }}</span>
            <app-resident-avatar [resident]="r.resident" [size]="28" />
            <span class="name">{{ r.resident.name }}</span>
            <span class="score">{{ r.score }}</span>
          </li>
        } @empty {
          <li class="hint">{{ "HOUSE_EMPTY_" + battle().who | translate }}</li>
        }
      </ol>
      <div class="actions">
        @if (battle().who === 'open' && state() !== 'ended') {
          <button mat-flat-button (click)="signUp()"><mat-icon>how_to_reg</mat-icon> {{ "HOUSE_SIGN_UP" | translate }}</button>
        }
        @if (rows().length > shownMax) {
          <button mat-button (click)="all.set(!all())">
            {{ all() ? ("HOUSE_FEWER" | translate) : "+" + (rows().length - shownMax) + " " + ("HOUSE_MORE" | translate) }}
          </button>
        }
        <span class="spacer"></span>
        @if (state() !== 'upcoming') {
          <a mat-button [routerLink]="['/kollegiet/battle/house', battle().id]"><mat-icon>tv</mat-icon> {{ "KOL_BIG_SCREEN" | translate }}</a>
        }
        @if (state() !== 'ended') {
          <button mat-button (click)="callOff()"><mat-icon>close</mat-icon> {{ "KOL_CALL_OFF" | translate }}</button>
        } @else if (auth.canManage()) {
          <button mat-button (click)="callOff()"><mat-icon>delete</mat-icon> {{ "HOUSE_REMOVE" | translate }}</button>
        }
      </div>
    </mat-card>
  `,
  styles: `
    .battle { padding: 12px 12px 8px 16px; display: flex; flex-direction: column; gap: 8px; }
    .battle.live { border-color: var(--mat-sys-tertiary); box-shadow: inset 0 0 0 1px var(--mat-sys-tertiary); }
    header { display: flex; align-items: center; gap: 12px; }
    .metric { color: var(--mat-sys-tertiary); }
    .head { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .hint { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); margin: 0; }
    .state { font: var(--mat-sys-label-medium); padding: 2px 10px; border-radius: 12px; background: var(--mat-sys-surface-container-high); }
    .state[data-state=live] { background: var(--mat-sys-tertiary); color: var(--mat-sys-on-tertiary); }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
    li { display: flex; align-items: center; gap: 10px; padding: 4px 8px; border-radius: 10px; }
    li.first { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .rank { width: 28px; text-align: center; font: var(--mat-sys-title-medium); }
    .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .score { font: var(--mat-sys-title-large); font-variant-numeric: tabular-nums; }
    li.first .score { font-weight: 700; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .spacer { flex: 1; }
  `,
})
export class HouseBattleCardComponent {
  private readonly house = inject(HouseBattleService);
  private readonly league = inject(LeagueService);
  private readonly notify = inject(Notify);
  private readonly i18n = inject(TranslateService);
  private readonly confirm = inject(Confirm);
  private readonly dialog = inject(MatDialog);
  protected readonly auth = inject(AuthService);
  readonly battle = input.required<HouseBattle>();

  private readonly residents = toSignal(inject(UserService).listActive().pipe(map(list => list.sort(byRoom))), {initialValue: [] as User[]});
  protected readonly state = computed(() => houseState(this.battle(), this.league.now()));
  protected readonly rows = computed(() => houseBoard(this.battle(), this.residents()));
  protected readonly all = signal(false);
  protected readonly shownMax = SHOWN;
  protected readonly shown = computed(() => this.all() ? this.rows() : this.rows().slice(0, SHOWN));
  protected readonly icon = computed(() => houseIcon(this.battle().category));

  protected signUp() {
    const battle = this.battle();
    this.dialog.open<HouseSignUpDialogComponent, HouseSignUpData, string[]>(HouseSignUpDialogComponent, {
      width: '520px', maxWidth: '94vw', data: {title: battle.title, residents: this.residents(), participants: battle.participants},
    }).afterClosed().subscribe(picked => {
      if (!picked) {
        return;
      }
      const known = new Set(this.residents().map(r => r.id));
      const add = picked.filter(id => !battle.participants.includes(id));
      const drop = battle.participants.filter(id => known.has(id) && !picked.includes(id));
      Promise.all([
        add.length ? this.house.signUp(battle, add) : null,
        drop.length ? this.house.leave(battle, drop) : null,
      ]).catch(this.notify.error);
    });
  }

  protected async callOff() {
    const t = (k: string) => this.i18n.t(k);
    const ended = this.state() === 'ended';
    if (await this.confirm.ask({title: t(ended ? 'HOUSE_REMOVE_TITLE' : 'KOL_CALL_OFF_TITLE'), message: `${this.battle().title}. ${t('HOUSE_CALL_OFF_TEXT')}`,
      confirm: t(ended ? 'HOUSE_REMOVE' : 'KOL_CALL_OFF'), cancel: t('KOL_KEEP'), danger: true})) {
      this.house.callOff(this.battle()).catch(this.notify.error);
    }
  }
}
