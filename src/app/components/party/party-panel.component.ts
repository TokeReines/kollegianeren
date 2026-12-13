import {Component, computed, inject} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {map} from 'rxjs';
import {MatDialog, MatDialogModule} from '@angular/material/dialog';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {partyState} from '../../interfaces/party';
import {Notify} from '../../services/notify.service';
import {PartyService} from '../../services/party.service';
import {millis} from '../../time';
import {TranslatePipe} from '../../translate.pipe';
import {AccountingService} from '../accounting/accounting.service';
import {PartyCardComponent} from './party-card.component';
import {PartyDialogComponent, PartyDialogData, PartyDialogResult} from './party-dialogs';

// The kitchen's parties with guests, opened from the buy page (the "Fest" button, or a tap on a
// party's strip) and from Regnskab's line of guests: make one, add guests, and settle afterwards.
// On now first, then coming, then the ones not yet closed.
@Component({
  selector: 'app-party-panel',
  imports: [MatDialogModule, MatButtonModule, MatIconModule, TranslatePipe, PartyCardComponent],
  template: `
    <h2 mat-dialog-title>{{ "PARTY_TITLE" | translate }}</h2>
    <div mat-dialog-content>
      <p class="hint">{{ "PARTY_PANEL_INTRO" | translate }}
        @if (mobilePay()) { {{ "PARTY_PAY_TO" | translate }} <b>{{ mobilePay() }}</b>. } @else { {{ "PARTY_NO_NUMBER" | translate }} }
      </p>
      <div class="list">
        @for (p of parties(); track p.id) {
          <app-party-card [party]="p" [mobilePay]="mobilePay()" />
        } @empty {
          <p class="hint none">{{ "PARTY_NONE" | translate }}</p>
        }
      </div>
    </div>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CLOSE" | translate }}</button>
      <button mat-flat-button type="button" (click)="start()"><mat-icon>add</mat-icon> {{ "PARTY_NEW" | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .hint { color: var(--mat-sys-on-surface-variant); margin: 0 0 12px; }
    .hint b { color: var(--mat-sys-on-surface); white-space: nowrap; }
    .none { padding: 16px 0; }
    .list { display: flex; flex-direction: column; gap: 12px; }
  `,
})
export class PartyPanelComponent {
  private readonly party = inject(PartyService);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(Notify);
  // The number guests pay to: the kitchen's, set under Regnskab.
  protected readonly mobilePay = toSignal(inject(AccountingService).settings$.pipe(map(s => s?.mobilePay ?? '')), {initialValue: ''});

  protected readonly parties = computed(() => {
    const now = this.party.now();
    const order = {live: 0, upcoming: 1, ended: 2};
    return [...this.party.parties()].sort((a, b) => order[partyState(a, now)] - order[partyState(b, now)] || millis(b.to) - millis(a.to));
  });

  protected start() {
    this.dialog.open<PartyDialogComponent, PartyDialogData, PartyDialogResult>(PartyDialogComponent, {width: '560px', maxWidth: '94vw', data: {}})
      .afterClosed().subscribe(result => result && this.party.create(result.fields, result.guests).catch(this.notify.error));
  }
}
