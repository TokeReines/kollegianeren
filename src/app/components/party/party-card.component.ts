import {Component, computed, inject, input} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {DatePipe, DecimalPipe} from '@angular/common';
import {map} from 'rxjs';
import {MatDialog} from '@angular/material/dialog';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatIconModule} from '@angular/material/icon';
import {MatMenuModule} from '@angular/material/menu';
import {MatTooltipModule} from '@angular/material/tooltip';
import {GuestRow, PARTY_GUESTS_MAX, Party, PartyGuest, canClose, guestMessage, hostGroups, isSettled, partyState, partySums, partyUnused, reopenEnd} from '../../interfaces/party';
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
import {lockCodeOk} from '../toolbar/lock';

// One party: its guests under their hosts, what each has bought, and settling it afterwards. Anyone
// adds guests and reads the amounts; marking paid, moving a guest to the host's bill and closing
// the party are the treasurer's.
@Component({
  selector: 'app-party-card',
  imports: [DatePipe, DecimalPipe, MatButtonModule, MatCardModule, MatIconModule, MatMenuModule, MatTooltipModule, TranslatePipe, ResidentAvatarComponent],
  template: `
    @let p = party();
    @let s = sums();
    @let ended = state() === 'ended';
    @let manage = auth.canManage();
    @let locked = auth.locked();
    <mat-card appearance="outlined" class="party" [class.live]="state() === 'live'">
      <header>
        <mat-icon class="icon">celebration</mat-icon>
        <div class="head">
          <b>{{ p.title }}</b>
          @if (ended) {
            <span class="hint">{{ p.from.toDate() | date:'EEE d/M HH:mm' }} {{ "KOL_UNTIL" | translate }} {{ p.to.toDate() | date:'EEE d/M HH:mm' }}</span>
          } @else {
            <!-- No end to guess: it runs until someone stops it, and only stops by itself the next day. -->
            <span class="hint">{{ "PARTY_STARTED" | translate }} {{ p.from.toDate() | date:'EEE d/M HH:mm' }}.
              {{ "PARTY_AUTO_END" | translate }} {{ p.to.toDate() | date:'EEE HH:mm' }}.</span>
          }
        </div>
        <span class="state" [attr.data-state]="state()">{{ "KOL_STATE_" + state() | translate }}</span>
      </header>

      @for (g of groups(); track g.hostId) {
        <section>
          <h4>
            @if (g.host) { <span class="room">{{ g.host.room }}</span> {{ g.host.name }} } @else { {{ "PARTY_HOST_GONE" | translate }} }
          </h4>
          @for (r of g.guests; track r.id) {
            @let bought = r.kr > 0 || !!r.settled;
            <!-- One line a guest: who, what they bought and how it stands, and a menu with the rest. -->
            <div class="guest">
              <app-resident-avatar [resident]="r" [size]="32" />
              <div class="who">
                <span class="name">{{ r.name }}</span>
                <span class="status" [class.ok]="!!r.settled && settled(r)" [class.due]="(ended && !r.settled && r.kr > 0) || (!!r.settled && !settled(r))">
                  @if (!bought) {
                    {{ "PARTY_NOTHING" | translate }}
                  } @else {
                    {{ r.units }} {{ "PIECES" | translate }}
                    @if (r.settled; as done) {
                      · {{ "PARTY_SETTLED_" + done.how | translate }}
                      @if (!settled(r)) { · {{ r.open > 0 ? '+' : '' }}{{ r.open | number:'1.2-2' }} kr. {{ "PARTY_SINCE" | translate }} }
                    } @else if (ended) {
                      · {{ "PARTY_OPEN" | translate }}
                    }
                  }
                </span>
              </div>
              @if (bought) {
                <span class="kr">{{ r.kr | number:'1.2-2' }} kr.</span>
              }
              @if (manage && ended && bought && !r.settled) {
                <!-- On a phone it goes on a line of its own, under the name. -->
                <span class="break"></span>
                <button mat-flat-button class="pay" (click)="paid(r)">{{ "PARTY_MARK_PAID" | translate }}</button>
              }
              <button mat-icon-button class="more" [matMenuTriggerFor]="menu" [attr.aria-label]="('PARTY_MORE' | translate) + ': ' + r.name">
                <mat-icon>more_vert</mat-icon>
              </button>
              <mat-menu #menu="matMenu" xPosition="before">
                @if (r.settled) {
                  @if (manage) {
                    <button mat-menu-item (click)="undo(r)"><mat-icon>undo</mat-icon> {{ "PARTY_UNDO_SETTLED" | translate }}</button>
                  } @else {
                    <span class="menu-note">{{ "PARTY_SETTLED_" + r.settled.how | translate }}</span>
                  }
                } @else if (bought) {
                  <button mat-menu-item (click)="copy(r)"><mat-icon>content_copy</mat-icon> {{ "PARTY_COPY_MESSAGE" | translate }}</button>
                  @if (manage) {
                    <button mat-menu-item (click)="paid(r)"><mat-icon>check</mat-icon> {{ "PARTY_MARK_PAID" | translate }}</button>
                    <button mat-menu-item (click)="toHost(r, g.host)" [disabled]="!g.host">
                      <mat-icon>person</mat-icon> {{ "PARTY_TO_HOST" | translate }}
                    </button>
                  }
                } @else {
                  <button mat-menu-item (click)="removeGuest(r)"><mat-icon>person_remove</mat-icon> {{ "PARTY_REMOVE_GUEST" | translate }}</button>
                }
              </mat-menu>
            </div>
          }
        </section>
      } @empty {
        <p class="hint none">{{ "PARTY_NO_GUESTS" | translate }}</p>
      }

      <!-- While it is on: what has been bought. Afterwards: how much is settled, and what is missing. -->
      @if (s.kr > 0) {
        <div class="sums">
          <span>{{ "PARTY_SUM_BOUGHT" | translate }} <b>{{ s.kr | number:'1.2-2' }} kr.</b> ({{ s.units }} {{ "PIECES" | translate }})</span>
          @if (ended || s.paid > 0 || s.moved > 0) {
            <span>{{ "PARTY_SUM_PAID" | translate }} <b>{{ s.paid | number:'1.2-2' }} kr.</b></span>
            @if (s.moved > 0) {
              <span>{{ "PARTY_SUM_MOVED" | translate }} <b>{{ s.moved | number:'1.2-2' }} kr.</b></span>
            }
            <span [class.missing]="ended && s.open > 0">{{ "PARTY_SUM_OPEN" | translate }} <b>{{ s.open | number:'1.2-2' }} kr.</b></span>
          }
        </div>
      }

      <div class="footer">
        <!-- A guest added after the party is over would never stand on the buy page. -->
        @if (!ended) {
          @if (s.guests < guestsMax) {
            <button mat-button (click)="addGuest()"><mat-icon>person_add</mat-icon> {{ "PARTY_ADD_GUEST" | translate }}</button>
          }
          @if (!locked) {
            <button mat-button (click)="edit()"><mat-icon>edit</mat-icon> {{ "PARTY_RENAME" | translate }}</button>
          }
          <span class="spacer"></span>
          <button mat-flat-button (click)="stop()"><mat-icon>stop_circle</mat-icon> {{ "PARTY_STOP" | translate }}</button>
        } @else {
          @if (canReopen()) {
            <button mat-button (click)="reopen()"><mat-icon>replay</mat-icon> {{ "PARTY_REOPEN" | translate }}</button>
          }
          <span class="spacer"></span>
        }
        @if (unused() && ended) {
          <button mat-button (click)="remove()"><mat-icon>delete</mat-icon> {{ "DELETE" | translate }}</button>
        } @else if (manage && ended) {
          @if (closable()) {
            <button mat-flat-button (click)="close()" [matTooltip]="'PARTY_CLOSE_HINT' | translate"><mat-icon>task_alt</mat-icon> {{ "PARTY_CLOSE" | translate }}</button>
          } @else {
            <span class="hint">{{ "PARTY_CLOSE_NOT_YET" | translate }}</span>
          }
        }
      </div>
    </mat-card>
  `,
  styles: `
    .party { padding: 12px 8px 8px 16px; display: flex; flex-direction: column; gap: 8px; }
    .party.live { border-color: var(--mat-sys-tertiary); box-shadow: inset 0 0 0 1px var(--mat-sys-tertiary); }
    header { display: flex; align-items: center; gap: 12px; padding-right: 8px; }
    .icon { color: var(--mat-sys-tertiary); }
    .head { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .hint { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); margin: 0; }
    .none { padding: 8px 0; }
    .state { font: var(--mat-sys-label-medium); padding: 2px 10px; border-radius: 12px; background: var(--mat-sys-surface-container-high); }
    .state[data-state=live] { background: var(--mat-sys-tertiary); color: var(--mat-sys-on-tertiary); }
    section { display: flex; flex-direction: column; }
    h4 { margin: 8px 0 2px; font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface-variant); }
    .room { font-variant-numeric: tabular-nums; margin-right: 4px; }
    .guest { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 0 0 0 4px; border-top: 1px solid var(--mat-sys-outline-variant); }
    section h4 + .guest { border-top: 0; }
    .who { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .status { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .status.ok { color: var(--mat-sys-primary); }
    .status.due { color: var(--mat-sys-error); }
    .kr { font: var(--mat-sys-title-medium); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .pay { flex: none; }
    .more { flex: none; color: var(--mat-sys-on-surface-variant); }
    .menu-note { display: block; padding: 12px 16px; color: var(--mat-sys-on-surface-variant); }
    .sums { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 8px 12px; margin-right: 8px; border-radius: 10px; background: var(--mat-sys-surface-container);
      font: var(--mat-sys-body-medium); }
    .sums b { font-variant-numeric: tabular-nums; }
    .missing b { color: var(--mat-sys-error); }
    .footer { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding-right: 8px; }
    .spacer { flex: 1; }
    .break { display: none; }
    @media (max-width: 520px) {
      .party { padding-left: 12px; }
      .guest { gap: 8px; flex-wrap: wrap; }
      .break { display: block; order: 9; flex-basis: 100%; height: 0; }
      .pay { order: 10; margin: -6px 0 8px 40px; }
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
  // Nobody has bought anything, or all of it was taken back: anyone may delete it. Otherwise the
  // treasurer closes it, once it is over and every guest is settled.
  protected readonly unused = computed(() => partyUnused(this.party()));
  protected readonly closable = computed(() => this.state() === 'ended' && canClose(this.party()));
  protected readonly canReopen = computed(() => reopenEnd(this.party(), this.parties.now()) !== null);

  private t(key: string) {
    return this.i18n.t(key);
  }

  // On a screen locked to buying, only with the lock's code (see lockCodeOk).
  protected async addGuest() {
    if (!(await lockCodeOk(this.dialog, this.auth))) {
      return;
    }
    this.dialog.open<GuestDialogComponent, Party, PartyGuest>(GuestDialogComponent, {width: '520px', maxWidth: '94vw', data: this.party()})
      .afterClosed().subscribe(guest => guest && this.parties.addGuest(this.party(), guest).catch(this.notify.error));
  }

  protected edit() {
    this.dialog.open<PartyDialogComponent, PartyDialogData, PartyDialogResult>(PartyDialogComponent, {width: '520px', maxWidth: '94vw', data: {party: this.party()}})
      .afterClosed().subscribe(result => result && this.parties.rename(this.party(), result.title).catch(this.notify.error));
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

  // Everyone home: the guests leave the buy page. Asked first, but it can be opened again.
  protected async stop() {
    if (await this.confirm.ask({title: this.t('PARTY_STOP_TITLE'), message: this.t('PARTY_STOP_TEXT'), confirm: this.t('PARTY_STOP'), cancel: this.t('KOL_KEEP')})) {
      this.parties.stop(this.party()).catch(this.notify.error);
    }
  }

  protected reopen() {
    this.parties.reopen(this.party()).catch(this.notify.error);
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
