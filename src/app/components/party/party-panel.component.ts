import {Component, computed, inject} from '@angular/core';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {filter, map} from 'rxjs';
import {MatDialog, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {NavigationStart, Router} from '@angular/router';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {partyState} from '../../interfaces/party';
import {Notify} from '../../services/notify.service';
import {PartyService} from '../../services/party.service';
import {millis} from '../../time';
import {TranslatePipe} from '../../translate.pipe';
import {AccountingService} from '../accounting/accounting.service';
import {MobilePayComponent} from '../accounting/mobilepay.component';
import {AuthService} from '../../services/auth.service';
import {openLock} from '../toolbar/lock';
import {PartyCardComponent} from './party-card.component';
import {PartyDialogComponent, PartyDialogData, PartyDialogResult} from './party-dialogs';

// The kitchen's parties with guests, opened from the buy page (the "Fest" button, or a tap on a
// party's strip) and from Regnskab's line of guests: make one, add guests, and settle afterwards.
// On now first, then coming, then the ones not yet closed.
@Component({
  selector: 'app-party-panel',
  imports: [MobilePayComponent, MatDialogModule, MatButtonModule, MatIconModule, TranslatePipe, PartyCardComponent],
  template: `
    <h2 mat-dialog-title>{{ "PARTY_TITLE" | translate }}</h2>
    <div mat-dialog-content>
      <p class="hint">{{ "PARTY_PANEL_INTRO" | translate }}</p>
      <!-- Where the guests pay: the kitchen's number, changed right here by the treasurer. -->
      <app-mobilepay class="pay" />
      @if (manage() && live()) {
        <!-- A manager's login on the screen the guests use, while a party is on: offer to lock it to buying. -->
        <div class="lock">
          <mat-icon>lock</mat-icon>
          <span>{{ "PARTY_LOCK_HINT" | translate }}</span>
          <button mat-button type="button" (click)="lock()">{{ "LOCK" | translate }}</button>
        </div>
      }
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
      <!-- Not on a screen locked to buying: a made-up party is a way to drink on someone's bill. -->
      @if (!locked()) {
        <button mat-flat-button type="button" (click)="start()"><mat-icon>add</mat-icon> {{ "PARTY_NEW" | translate }}</button>
      }
    </mat-dialog-actions>
  `,
  styles: `
    .hint { color: var(--mat-sys-on-surface-variant); margin: 0 0 12px; }
    .hint b { color: var(--mat-sys-on-surface); white-space: nowrap; }
    .pay { margin-bottom: 12px; }
    .lock { display: flex; align-items: center; gap: 8px; margin: 0 0 12px; padding: 4px 4px 4px 12px; border-radius: 12px;
      border: 1px solid var(--mat-sys-outline-variant); color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-medium); }
    .lock span { flex: 1; }
    .none { padding: 16px 0; }
    .list { display: flex; flex-direction: column; gap: 12px; }
  `,
})
export class PartyPanelComponent {
  private readonly party = inject(PartyService);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(Notify);
  private readonly ref = inject(MatDialogRef<PartyPanelComponent>);
  private readonly auth = inject(AuthService);
  protected readonly manage = this.auth.canManage;
  protected readonly locked = this.auth.locked;

  // Off to Regnskab (the MobilePay number) or anywhere else: the panel goes with it.
  constructor() {
    inject(Router).events.pipe(filter(e => e instanceof NavigationStart), takeUntilDestroyed()).subscribe(() => this.ref.close());
  }
  // The number guests pay to: the kitchen's, set under Regnskab.
  protected readonly mobilePay = toSignal(inject(AccountingService).settings$.pipe(map(s => s?.mobilePay ?? '')), {initialValue: ''});

  protected readonly live = computed(() => this.party.parties().some(p => partyState(p, this.party.now()) === 'live'));

  protected readonly parties = computed(() => {
    const now = this.party.now();
    const order = {live: 0, upcoming: 1, ended: 2};
    return [...this.party.parties()].sort((a, b) => order[partyState(a, now)] - order[partyState(b, now)] || millis(b.to) - millis(a.to));
  });

  protected lock() {
    openLock(this.dialog);
  }

  protected start() {
    this.dialog.open<PartyDialogComponent, PartyDialogData, PartyDialogResult>(PartyDialogComponent, {width: '560px', maxWidth: '94vw', data: {}})
      // Made: back to the buy page, where the guests now stand, ready to buy.
      .afterClosed().subscribe(result => result && this.party.create(result.title, result.guests).then(() => this.ref.close(), this.notify.error));
  }
}
