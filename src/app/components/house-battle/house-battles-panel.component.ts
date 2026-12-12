import {Component, computed, inject} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {NavigationStart, Router} from '@angular/router';
import {MatDialog, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {filter} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {HouseBattleFields, houseState} from '../../interfaces/house-battle';
import {HouseBattleService} from '../../services/house-battle.service';
import {Notify} from '../../services/notify.service';
import {millis} from '../../time';
import {TranslatePipe} from '../../translate.pipe';
import {HouseBattleCardComponent} from './house-battle-card.component';
import {HouseBattleDialogComponent} from './house-battle-dialogs';

// The kitchen's own battles, opened from the buy page (the button by "Seneste køb", or a tap on a
// live strip): start one, sign up, the big screen, calling off. On now first, then coming, then
// the last week's.
@Component({
  selector: 'app-house-battles-panel',
  imports: [MatDialogModule, MatButtonModule, MatIconModule, TranslatePipe, HouseBattleCardComponent],
  template: `
    <h2 mat-dialog-title>{{ "HOUSE_TITLE" | translate }}</h2>
    <div mat-dialog-content>
      <p class="hint">{{ "HOUSE_INTRO" | translate }}</p>
      <div class="list">
        @for (b of battles(); track b.id) {
          <app-house-battle-card [battle]="b" />
        } @empty {
          <p class="hint none">{{ "HOUSE_NONE" | translate }}</p>
        }
      </div>
    </div>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CLOSE" | translate }}</button>
      <button mat-flat-button type="button" (click)="start()"><mat-icon>add</mat-icon> {{ "HOUSE_START" | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .hint { color: var(--mat-sys-on-surface-variant); margin: 0 0 12px; }
    .none { padding: 16px 0; }
    .list { display: flex; flex-direction: column; gap: 12px; }
  `,
})
export class HouseBattlesPanelComponent {
  private readonly house = inject(HouseBattleService);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(Notify);

  // The big screen link on a card leaves the buy page: the panel goes with it.
  constructor() {
    const ref = inject(MatDialogRef<HouseBattlesPanelComponent>);
    inject(Router).events.pipe(filter(e => e instanceof NavigationStart), takeUntilDestroyed()).subscribe(() => ref.close());
  }

  protected readonly battles = computed(() => {
    const now = this.house.now();
    const order = {live: 0, upcoming: 1, ended: 2};
    return [...this.house.battles()].sort((a, b) => order[houseState(a, now)] - order[houseState(b, now)] || millis(b.to) - millis(a.to));
  });

  protected start() {
    this.dialog.open<HouseBattleDialogComponent, undefined, HouseBattleFields>(HouseBattleDialogComponent, {width: '520px', maxWidth: '94vw'})
      .afterClosed().subscribe(fields => fields && this.house.create(fields).catch(this.notify.error));
  }
}
