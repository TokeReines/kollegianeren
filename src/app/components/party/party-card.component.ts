import {Component, LOCALE_ID, computed, inject, input} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {DatePipe, DecimalPipe, formatDate} from '@angular/common';
import {map} from 'rxjs';
import {MatDialog} from '@angular/material/dialog';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatIconModule} from '@angular/material/icon';
import {MatMenuModule} from '@angular/material/menu';
import {MatTooltipModule} from '@angular/material/tooltip';
import {GuestRow, HostGroup, PARTY_GUESTS_MAX, Party, PartyGuest, guestMessage, hasBought, hostGroups, partyStale, partyState, partySums, partySummary,
  reopenEnd} from '../../interfaces/party';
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

// One party: its guests under their hosts, what each has bought on the host's bill, and who has
// paid their host back. For the hosts, to get their money back: a message per guest, and the party
// (or one host's part) as text for a group chat. A screen locked to buying can add guests with the
// code and stop the party, nothing else.
@Component({
  selector: 'app-party-card',
  imports: [DatePipe, DecimalPipe, MatButtonModule, MatCardModule, MatCheckboxModule, MatIconModule, MatMenuModule, MatTooltipModule, TranslatePipe,
    ResidentAvatarComponent],
  template: `
    @let p = party();
    @let s = sums();
    @let ended = state() === 'ended';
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
        @if (!locked) {
          <button mat-icon-button class="more" [matMenuTriggerFor]="partyMenu" [attr.aria-label]="'PARTY_MORE' | translate"><mat-icon>more_vert</mat-icon></button>
          <mat-menu #partyMenu="matMenu" xPosition="before">
            <button mat-menu-item (click)="copySummary()" [disabled]="!s.kr"><mat-icon>content_copy</mat-icon> {{ "PARTY_COPY_SUMMARY" | translate }}</button>
            <button mat-menu-item (click)="edit()"><mat-icon>edit</mat-icon> {{ "PARTY_RENAME" | translate }}</button>
            <button mat-menu-item (click)="remove()"><mat-icon>delete</mat-icon> {{ "PARTY_DELETE" | translate }}</button>
          </mat-menu>
        }
      </header>

      @for (g of groups(); track g.hostId) {
        <section>
          <h4>
            <span class="host">
              @if (g.host) { <span class="room">{{ g.host.room }}</span> {{ g.host.name }} } @else { {{ "PARTY_HOST_GONE" | translate }} }
            </span>
            @if (!locked && g.sums.kr) {
              <button mat-icon-button class="copy" (click)="copySummary(g)" [matTooltip]="'PARTY_COPY_HOST' | translate"
                      [attr.aria-label]="('PARTY_COPY_HOST' | translate) + ': ' + (g.host?.name ?? '')"><mat-icon>content_copy</mat-icon></button>
            }
          </h4>
          @for (r of g.guests; track r.id) {
            @let bought = hasBought(r);
            <!-- One line a guest: who, what they bought on the host's bill, and whether they have paid the host. -->
            <div class="guest">
              <app-resident-avatar [resident]="r" [size]="32" />
              <div class="who">
                <span class="name">{{ r.name }}</span>
                <span class="status" [class.ok]="bought && r.paid">
                  @if (!bought) { {{ "PARTY_NOTHING" | translate }} } @else {
                    {{ r.units }} {{ "PIECES" | translate }}@if (r.paid) { · {{ "PARTY_PAID_ME" | translate }} }
                  }
                </span>
              </div>
              @if (bought) {
                <span class="kr">{{ r.kr | number:'1.2-2' }} kr.</span>
                @if (!locked) {
                  <!-- On a phone just the box, on the same line: the status under the name says "har betalt". -->
                  <mat-checkbox class="pay" [checked]="r.paid" (change)="paid(r, $event.checked)"
                                [aria-label]="('PARTY_HAS_PAID' | translate) + ': ' + r.name"><span class="pay-label">{{ "PARTY_HAS_PAID" | translate }}</span></mat-checkbox>
                }
              }
              @if (!locked) {
                <button mat-icon-button class="more" [matMenuTriggerFor]="menu" [attr.aria-label]="('PARTY_MORE' | translate) + ': ' + r.name">
                  <mat-icon>more_vert</mat-icon>
                </button>
                <mat-menu #menu="matMenu" xPosition="before">
                  @if (bought) {
                    <button mat-menu-item (click)="copy(r)"><mat-icon>content_copy</mat-icon> {{ "PARTY_COPY_MESSAGE" | translate }}</button>
                  } @else {
                    <button mat-menu-item (click)="removeGuest(r)"><mat-icon>person_remove</mat-icon> {{ "PARTY_REMOVE_GUEST" | translate }}</button>
                  }
                </mat-menu>
              }
            </div>
          }
          @if (g.sums.kr && g.guests.length > 1) {
            <p class="host-sum">
              {{ "PARTY_SUM_HOST" | translate }} <b>{{ g.sums.kr | number:'1.2-2' }} kr.</b> ({{ g.sums.units }} {{ "PIECES" | translate }})
              @if (g.sums.owed > 0) { · <span [class.missing]="ended">{{ "PARTY_SUM_OWED" | translate }} <b>{{ g.sums.owed | number:'1.2-2' }} kr.</b></span> }
            </p>
          }
        </section>
      } @empty {
        <p class="hint none">{{ "PARTY_NO_GUESTS" | translate }}</p>
      }

      <!-- What the guests bought on their hosts' bills, and how much of it the hosts have got back. -->
      @if (s.kr) {
        <div class="sums">
          <span>{{ "PARTY_SUM_BOUGHT" | translate }} <b>{{ s.kr | number:'1.2-2' }} kr.</b> ({{ s.units }} {{ "PIECES" | translate }})</span>
          <span>{{ "PARTY_SUM_PAID" | translate }} <b>{{ s.paid | number:'1.2-2' }} kr.</b></span>
          <span [class.missing]="ended && s.owed > 0">{{ "PARTY_SUM_OWED" | translate }} <b>{{ s.owed | number:'1.2-2' }} kr.</b></span>
        </div>
      }
      @if (ended && stale() && !locked) {
        <p class="hint stale"><mat-icon>schedule</mat-icon> {{ "PARTY_STALE" | translate }}</p>
      }

      <div class="footer">
        <!-- A guest added after the party is over would never stand on the buy page. -->
        @if (!ended) {
          @if (s.guests < guestsMax) {
            <button mat-button (click)="addGuest()"><mat-icon>person_add</mat-icon> {{ "PARTY_ADD_GUEST" | translate }}</button>
          }
          <span class="spacer"></span>
          <button mat-flat-button (click)="stop()"><mat-icon>stop_circle</mat-icon> {{ "PARTY_STOP" | translate }}</button>
        } @else {
          @if (canReopen()) {
            <button mat-button (click)="reopen()"><mat-icon>replay</mat-icon> {{ "PARTY_REOPEN" | translate }}</button>
          }
          <span class="spacer"></span>
          @if (!locked && s.kr) {
            <button mat-flat-button (click)="copySummary()"><mat-icon>content_copy</mat-icon> {{ "PARTY_COPY_SUMMARY" | translate }}</button>
          } @else if (!locked) {
            <button mat-button (click)="remove()"><mat-icon>delete</mat-icon> {{ "PARTY_DELETE" | translate }}</button>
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
    h4 { display: flex; align-items: center; gap: 4px; min-height: 32px; margin: 8px 0 2px; font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface-variant); }
    .copy { --mat-icon-button-state-layer-size: 32px; width: 32px; height: 32px; padding: 4px; color: var(--mat-sys-on-surface-variant); }
    .copy mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .host-sum { margin: 0 8px 4px 48px; font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); }
    .host-sum b { color: var(--mat-sys-on-surface); font-variant-numeric: tabular-nums; }
    .stale { display: flex; align-items: center; gap: 6px; }
    .stale mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .room { font-variant-numeric: tabular-nums; margin-right: 4px; }
    .guest { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 0 0 0 4px; border-top: 1px solid var(--mat-sys-outline-variant); }
    section h4 + .guest { border-top: 0; }
    .who { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .status { font: var(--mat-sys-body-small); color: var(--mat-sys-on-surface-variant); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .status.ok { color: var(--mat-sys-primary); }
    .kr { font: var(--mat-sys-title-medium); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .pay { flex: none; }
    .more { flex: none; color: var(--mat-sys-on-surface-variant); }
    .sums { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 8px 12px; margin-right: 8px; border-radius: 10px; background: var(--mat-sys-surface-container);
      font: var(--mat-sys-body-medium); }
    .sums b { font-variant-numeric: tabular-nums; }
    .missing b, .host-sum .missing b { color: var(--mat-sys-error); }
    .footer { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding-right: 8px; }
    .spacer { flex: 1; }
    @media (max-width: 520px) {
      .party { padding-left: 12px; }
      .guest { gap: 4px; }
      .pay-label { display: none; }
      .kr { font: var(--mat-sys-title-small); }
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
  private readonly locale = inject(LOCALE_ID);
  protected readonly auth = inject(AuthService);
  readonly party = input.required<Party>();

  private readonly residents = toSignal(inject(UserService).listActive().pipe(map(list => list.sort(byRoom))), {initialValue: [] as User[]});
  protected readonly state = computed(() => partyState(this.party(), this.parties.now()));
  protected readonly groups = computed(() => hostGroups(this.party(), this.residents()));
  protected readonly sums = computed(() => partySums(this.party()));
  protected readonly stale = computed(() => partyStale(this.party(), this.parties.now()));
  protected readonly guestsMax = PARTY_GUESTS_MAX;
  protected readonly hasBought = hasBought;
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

  protected paid(row: GuestRow, paid: boolean) {
    this.parties.setPaid(this.party(), row.id, paid).catch(this.notify.error);
  }

  // The host's message to one guest.
  protected copy(row: GuestRow) {
    this.usage.act('party-copy');
    this.notify.copy(guestMessage(row, this.party().title, k => this.t(k)), this.t('PARTY_MESSAGE_COPIED'));
  }

  // The party as text: one host's guests, or everyone's.
  protected copySummary(group?: HostGroup<User>) {
    this.usage.act('party-copy');
    const p = this.party(), date = formatDate(p.from.toDate(), 'EEE d/M', this.locale);
    this.notify.copy(partySummary(p.title, date, group ? [group] : this.groups(), k => this.t(k)), this.t('PARTY_SUMMARY_COPIED'));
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

  // The names go with it; what was bought stays on the hosts' bills.
  protected async remove() {
    const message = this.sums().kr ? `${this.party().title}. ${this.t('PARTY_DELETE_TEXT')}` : this.party().title;
    if (await this.confirm.ask({title: this.t('PARTY_DELETE_TITLE'), message, confirm: this.t('DELETE'), cancel: this.t('KOL_KEEP'), danger: true})) {
      this.parties.remove(this.party()).catch(this.notify.error);
    }
  }
}
