import {Component, computed, input, output} from '@angular/core';
import {DatePipe} from '@angular/common';
import {MatIconModule} from '@angular/material/icon';
import {Party} from '../../interfaces/party';
import {TranslatePipe} from '../../translate.pipe';

// A party that is on, as a strip above the buy page: its name, how many guests, when it ends.
// A tap opens the kitchen's parties (PartyPanelComponent), where guests are added.
@Component({
  selector: 'app-party-strip',
  imports: [DatePipe, MatIconModule, TranslatePipe],
  template: `
    <div class="strip" role="button" tabindex="0" (click)="opened.emit()" (keydown.enter)="opened.emit()"
         [attr.aria-label]="('PARTY_TITLE' | translate) + ': ' + party().title">
      <mat-icon>celebration</mat-icon>
      <b>{{ party().title }}</b>
      <span class="live">{{ "KOL_STATE_live" | translate }}</span>
      <span class="hint">{{ count() }} {{ (count() === 1 ? "PARTY_GUEST_ONE" : "PARTY_GUEST_MANY") | translate }} ·
        {{ "PARTY_ENDS" | translate }} {{ party().to.toDate() | date:'HH:mm' }}</span>
      <span class="add"><mat-icon>person_add</mat-icon> <span class="wide">{{ "PARTY_ADD_GUEST" | translate }}</span></span>
    </div>
  `,
  styles: `
    :host { display: block; flex: 1; min-width: 0; }
    .strip { display: flex; align-items: center; gap: 10px; padding: 4px 12px; border-radius: 14px; min-height: 40px; box-sizing: border-box;
      background: var(--mat-sys-surface-container); border: 1px solid var(--mat-sys-tertiary); min-width: 0; cursor: pointer; }
    mat-icon { color: var(--mat-sys-tertiary); flex: none; }
    b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
    .live { font: var(--mat-sys-label-medium); padding: 2px 10px; border-radius: 12px; background: var(--mat-sys-tertiary); color: var(--mat-sys-on-tertiary); }
    .hint { flex: 1; min-width: 0; color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .add { display: flex; align-items: center; gap: 6px; color: var(--mat-sys-primary); font: var(--mat-sys-label-large); white-space: nowrap; }
    .add mat-icon { color: inherit; }
    @media (max-width: 520px) { .wide { display: none; } }
  `,
})
export class PartyStripComponent {
  readonly party = input.required<Party>();
  readonly opened = output<void>();
  protected readonly count = computed(() => Object.keys(this.party().guests ?? {}).length);
}
