import {Component, computed, inject, input} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {DatePipe, DecimalPipe} from '@angular/common';
import {map} from 'rxjs';
import {MatDialog} from '@angular/material/dialog';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatIconModule} from '@angular/material/icon';
import {MatTooltipModule} from '@angular/material/tooltip';
import {GuestRow, PARTY_GUESTS_MAX, Party, PartyGuest, canClose, guestMessage, hostGroups, isSettled, partyState, partySums} from '../../interfaces/party';
import {User, byRoom} from '../../interfaces/user';
import {AuthService} from '../../services/auth.service';
import {Notify} from '../../services/notify.service';
import {PartyService} from '../../services/party.service';
import {TranslateService} from '../../services/translate.service';
import {UsageService} from '../../services/usage.service';
import {UserService} from '../../services/user.service';
import {TranslatePipe} from '../../translate.pipe';
import {Confirm} from '../confirm-dialog/confirm-dialog.component';
import {ResidentAvatarComponent} from '../shared/resident-avatar.component';
import {GuestDialogComponent, PartyDialogComponent, PartyDialogData, PartyDialogResult} from './party-dialogs';

// One party: its guests under their hosts, what each has bought, and settling it afterwards. Anyone
// adds guests and reads the amounts; marking paid, moving a guest to the host's bill and closing
// the party are the treasurer's.
@Component({
  selector: 'app-party-card',
  imports: [DatePipe, DecimalPipe, MatButtonModule, MatCardModule, MatIconModule, MatTooltipModule, TranslatePipe, ResidentAvatarComponent],
  template: `
    @let p = party();
    @let s = sums();
    <mat-card appearance="outlined" class="party" [class.live]="state() === 'live'">
      <header>
        <mat-icon class="icon">celebration</mat-icon>
        <div class="head">
          <b>{{ p.title }}</b>
          <span class="hint">{{ p.from.toDate() | date:'EEE d/M HH:mm' }} {{ "KOL_UNTIL" | translate }} {{ p.to.toDate() | date:'EEE d/M HH:mm' }}</span>
        </div>
        <span class="state" [attr.data-state]="state()">{{ "KOL_STATE_" + state() | translate }}</span>
      </header>

      @for (g of groups(); track g.hostId) {
        <section>
          <h4>{{ "PARTY_HOST" | translate }}:
            @if (g.host) { <span class="room">{{ g.host.room }}</span> {{ g.host.name }} } @else { {{ "PARTY_HOST_GONE" | translate }} }
          </h4>
          @for (r of g.guests; track r.id) {
            <div class="guest">
              <app-resident-avatar [resident]="r" [size]="28" />
              <span class="name">{{ r.name }}</span>
              <span class="units">{{ r.units }} {{ "PIECES" | translate }}</span>
              <span class="kr">{{ r.kr | number:'1.2-2' }} kr.</span>
              <!-- One button at the end of every line: undo the settling, copy the message, or remove a guest who bought nothing. -->
              <span class="end">
                @if (r.settled) {
                  @if (auth.canManage()) {
                    <button mat-icon-button (click)="undo(r)" [matTooltip]="'PARTY_UNDO_SETTLED' | translate" [attr.aria-label]="('PARTY_UNDO_SETTLED' | translate) + ': ' + r.name">
                      <mat-icon>undo</mat-icon>
                    </button>
                  }
                } @else if (r.kr > 0) {
                  <button mat-icon-button (click)="copy(r)" [matTooltip]="'PARTY_COPY_MESSAGE' | translate" [attr.aria-label]="('PARTY_COPY_MESSAGE' | translate) + ': ' + r.name">
                    <mat-icon>content_copy</mat-icon>
                  </button>
                } @else {
                  <button mat-icon-button (click)="removeGuest(r)" [matTooltip]="'PARTY_REMOVE_GUEST' | translate" [attr.aria-label]="('PARTY_REMOVE_GUEST' | translate) + ': ' + r.name">
                    <mat-icon>person_remove</mat-icon>
                  </button>
                }
              </span>
              @if (r.settled || r.kr > 0) {
                <div class="below">
                  @if (r.settled; as done) {
                    <span class="chip" [attr.data-how]="done.how">
                      <mat-icon>{{ done.how === 'paid' ? 'check' : 'person' }}</mat-icon> {{ "PARTY_SETTLED_" + done.how | translate }}
                    </span>
                    @if (!settled(r)) {
                      <span class="chip warn" [matTooltip]="'PARTY_CHANGED_HINT' | translate">{{ r.open > 0 ? '+' : '' }}{{ r.open | number:'1.2-2' }} kr.</span>
                    }
                  } @else {
                    <span class="chip open">{{ "PARTY_OPEN" | translate }}</span>
                    @if (auth.canManage()) {
                      <button mat-stroked-button (click)="toHost(r, g.host)" [disabled]="!g.host" [matTooltip]="'PARTY_TO_HOST_HINT' | translate">{{ "PARTY_TO_HOST" | translate }}</button>
                      <button mat-flat-button (click)="paid(r)">{{ "PARTY_PAID" | translate }}</button>
                    }
                  }
                </div>
              }
            </div>
          }
        </section>
      } @empty {
        <p class="hint none">{{ "PARTY_NO_GUESTS" | translate }}</p>
      }

      @if (s.kr > 0) {
        <div class="sums">
          <span>{{ "PARTY_SUM_BOUGHT" | translate }} <b>{{ s.kr | number:'1.2-2' }} kr.</b></span>
          <span>{{ "PARTY_SUM_PAID" | translate }} <b>{{ s.paid | number:'1.2-2' }} kr.</b></span>
          @if (s.moved > 0) {
            <span>{{ "PARTY_SUM_MOVED" | translate }} <b>{{ s.moved | number:'1.2-2' }} kr.</b></span>
          }
          <span [class.missing]="s.open > 0">{{ "PARTY_SUM_OPEN" | translate }} <b>{{ s.open | number:'1.2-2' }} kr.</b></span>
        </div>
      }

      <div class="footer">
        <!-- A guest added after the party is over would never stand on the buy page. -->
        @if (s.guests < guestsMax && state() !== 'ended') {
          <button mat-button (click)="addGuest()"><mat-icon>person_add</mat-icon> {{ "PARTY_ADD_GUEST" | translate }}</button>
        }
        <button mat-button (click)="edit()"><mat-icon>schedule</mat-icon> {{ "PARTY_EDIT_SHORT" | translate }}</button>
        <span class="spacer"></span>
        @if (unused()) {
          <button mat-button (click)="remove()"><mat-icon>delete</mat-icon> {{ "DELETE" | translate }}</button>
        } @else if (auth.canManage()) {
          <button mat-button (click)="close()" [disabled]="!closable()" [matTooltip]="(closable() ? 'PARTY_CLOSE_HINT' : 'PARTY_CLOSE_NOT_YET') | translate">
            <mat-icon>task_alt</mat-icon> {{ "PARTY_CLOSE" | translate }}
          </button>
        }
      </div>
    </mat-card>
  `,
  styles: `
    .party { padding: 12px 12px 8px 16px; display: flex; flex-direction: column; gap: 8px; }
    .party.live { border-color: var(--mat-sys-tertiary); box-shadow: inset 0 0 0 1px var(--mat-sys-tertiary); }
    header { display: flex; align-items: center; gap: 12px; }
    .icon { color: var(--mat-sys-tertiary); }
    .head { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .hint { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); margin: 0; }
    .none { padding: 8px 0; }
    .state { font: var(--mat-sys-label-medium); padding: 2px 10px; border-radius: 12px; background: var(--mat-sys-surface-container-high); }
    .state[data-state=live] { background: var(--mat-sys-tertiary); color: var(--mat-sys-on-tertiary); }
    section { display: flex; flex-direction: column; gap: 2px; }
    h4 { margin: 4px 0 0; font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface-variant); }
    .room { font-variant-numeric: tabular-nums; }
    .guest { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto auto 40px; grid-template-areas: "avatar name units kr end" "below below below below below";
      align-items: center; column-gap: 10px; padding: 2px 4px 2px 8px; border-radius: 10px; }
    .guest:nth-child(even) { background: var(--mat-sys-surface-container-low); }
    .guest app-resident-avatar { grid-area: avatar; font: var(--mat-sys-label-medium); font-weight: 700;
      background: var(--mat-sys-tertiary-container); color: var(--mat-sys-on-tertiary-container); }
    .name { grid-area: name; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .units { grid-area: units; color: var(--mat-sys-on-surface-variant); font-variant-numeric: tabular-nums; }
    .kr { grid-area: kr; font: var(--mat-sys-title-medium); font-variant-numeric: tabular-nums; min-width: 76px; text-align: right; }
    .end { grid-area: end; height: 40px; }
    .below { grid-area: below; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; padding: 0 0 6px 38px; }
    .below .chip:last-of-type { margin-right: auto; }
    .chip { display: inline-flex; align-items: center; gap: 4px; font: var(--mat-sys-label-medium); padding: 2px 10px; border-radius: 12px;
      background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface-variant); white-space: nowrap; }
    .chip mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .chip[data-how] { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .chip.warn { background: var(--mat-sys-error-container); color: var(--mat-sys-on-error-container); }
    .sums { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 8px; border-radius: 10px; background: var(--mat-sys-surface-container);
      font: var(--mat-sys-body-medium); }
    .sums b { font-variant-numeric: tabular-nums; }
    .missing b { color: var(--mat-sys-error); }
    .footer { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    .spacer { flex: 1; }
    /* A phone: the count goes under the name, so the name has the room. */
    @media (max-width: 520px) {
      .party { padding: 12px 8px 8px 12px; }
      .guest { grid-template-columns: 28px minmax(0, 1fr) auto 40px; grid-template-areas: "avatar name kr end" "avatar units kr end" "below below below below"; column-gap: 8px; }
      .name { align-self: end; }
      .units { align-self: start; font: var(--mat-sys-body-small); }
      .kr { min-width: 0; }
      .below { padding-left: 0; }
    }
  `,
})
export class PartyCardComponent {
  private readonly parties = inject(PartyService);
  private readonly notify = inject(Notify);
  private readonly i18n = inject(TranslateService);
  private readonly confirm = inject(Confirm);
  private readonly dialog = inject(MatDialog);
  private readonly usage = inject(UsageService);
  protected readonly auth = inject(AuthService);
  readonly party = input.required<Party>();
  // The kitchen's MobilePay number, for the message to a guest.
  readonly mobilePay = input('');

  private readonly residents = toSignal(inject(UserService).listActive().pipe(map(list => list.sort(byRoom))), {initialValue: [] as User[]});
  protected readonly state = computed(() => partyState(this.party(), this.parties.now()));
  protected readonly groups = computed(() => hostGroups(this.party(), this.residents()));
  protected readonly sums = computed(() => partySums(this.party()));
  protected readonly guestsMax = PARTY_GUESTS_MAX;
  protected readonly settled = isSettled;
  // Nobody has bought anything: anyone may delete it. Otherwise the treasurer closes it, once
  // it is over and every guest is settled.
  protected readonly unused = computed(() => Object.keys(this.party().tally ?? {}).length === 0);
  protected readonly closable = computed(() => this.state() === 'ended' && canClose(this.party()));

  private t(key: string) {
    return this.i18n.t(key);
  }

  protected addGuest() {
    this.dialog.open<GuestDialogComponent, Party, PartyGuest>(GuestDialogComponent, {width: '520px', maxWidth: '94vw', data: this.party()})
      .afterClosed().subscribe(guest => guest && this.parties.addGuest(this.party(), guest).catch(this.notify.error));
  }

  protected edit() {
    this.dialog.open<PartyDialogComponent, PartyDialogData, PartyDialogResult>(PartyDialogComponent, {width: '520px', maxWidth: '94vw', data: {party: this.party()}})
      .afterClosed().subscribe(result => result && this.parties.update(this.party(), result.fields).catch(this.notify.error));
  }

  protected removeGuest(row: GuestRow) {
    this.parties.removeGuest(this.party(), row.id).catch(this.notify.error);
  }

  protected copy(row: GuestRow) {
    this.usage.act('accounting-message');
    this.notify.copy(guestMessage(row, this.party().title, this.mobilePay(), k => this.t(k)), this.t('PARTY_MESSAGE_COPIED'));
  }

  protected paid(row: GuestRow) {
    this.parties.setPaid(this.party(), row).catch(this.notify.error);
  }

  protected async toHost(row: GuestRow, host: User | null) {
    if (!host) {
      return;
    }
    const message = this.t('PARTY_TO_HOST_TEXT').replace('{kr}', row.kr.toLocaleString('da-DK', {minimumFractionDigits: 2, maximumFractionDigits: 2}))
      .replace('{guest}', row.name).replace('{host}', host.name);
    if (await this.confirm.ask({title: this.t('PARTY_TO_HOST_TITLE'), message, confirm: this.t('PARTY_TO_HOST'), cancel: this.t('CANCEL')})) {
      this.parties.moveToHost(this.party(), row, host).catch(this.notify.error);
    }
  }

  protected undo(row: GuestRow) {
    this.parties.undoSettled(this.party(), row).catch(this.notify.error);
  }

  protected async remove() {
    if (await this.confirm.ask({title: this.t('PARTY_DELETE_TITLE'), message: this.party().title, confirm: this.t('DELETE'), cancel: this.t('KOL_KEEP'), danger: true})) {
      this.parties.close(this.party()).catch(this.notify.error);
    }
  }

  protected async close() {
    if (await this.confirm.ask({title: this.t('PARTY_CLOSE_TITLE'), message: `${this.party().title}. ${this.t('PARTY_CLOSE_TEXT')}`,
      confirm: this.t('PARTY_CLOSE'), cancel: this.t('KOL_KEEP')})) {
      this.parties.close(this.party()).catch(this.notify.error);
    }
  }
}
