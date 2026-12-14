import {Component, computed, input, output} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {PARTY_GUESTS_MAX, Party} from '../../interfaces/party';
import {TranslatePipe} from '../../translate.pipe';

// A party that is on, as a strip above the buy page: its name and how many guests.
// A tap opens the kitchen's parties (PartyPanelComponent); "Tilføj gæst" goes straight to a new guest.
// On a screen locked to buying it only says so: its guests are on the buy page, and that is all.
@Component({
  selector: 'app-party-strip',
  imports: [MatIconModule, TranslatePipe],
  template: `
    <div class="strip" [class.locked]="locked()" [attr.role]="locked() ? null : 'button'" [attr.tabindex]="locked() ? null : 0"
         (click)="!locked() && opened.emit()" (keydown.enter)="!locked() && opened.emit()"
         [attr.aria-label]="('PARTY_TITLE' | translate) + ': ' + party().title">
      <mat-icon>celebration</mat-icon>
      <b>{{ party().title }}</b>
      <span class="live">{{ "KOL_STATE_live" | translate }}</span>
      <span class="hint">{{ count() }} {{ (count() === 1 ? "PARTY_GUEST_ONE" : "PARTY_GUEST_MANY") | translate }}</span>
      @if (count() < guestsMax && !locked()) {
      <button type="button" class="add" (click)="$event.stopPropagation(); addGuest.emit()" (keydown.enter)="$event.stopPropagation()"
              [attr.aria-label]="'PARTY_ADD_GUEST' | translate">
        <mat-icon>person_add</mat-icon> <span class="wide">{{ "PARTY_ADD_GUEST" | translate }}</span>
      </button>
      }
    </div>
  `,
  styles: `
    :host { display: block; flex: 1; min-width: 0; }
    .strip { display: flex; align-items: center; gap: 10px; padding: 4px 12px; border-radius: 14px; min-height: 40px; box-sizing: border-box;
      background: var(--mat-sys-surface-container); border: 1px solid var(--mat-sys-tertiary); min-width: 0; cursor: pointer; }
    .strip.locked { cursor: default; }
    mat-icon { color: var(--mat-sys-tertiary); flex: none; }
    b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
    .live { font: var(--mat-sys-label-medium); padding: 2px 10px; border-radius: 12px; background: var(--mat-sys-tertiary); color: var(--mat-sys-on-tertiary); }
    .hint { flex: 1; min-width: 0; color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .add { display: flex; align-items: center; gap: 6px; color: var(--mat-sys-primary); font: var(--mat-sys-label-large); white-space: nowrap;
      background: none; border: 0; padding: 6px 8px; margin: -6px -8px -6px 0; border-radius: 12px; cursor: pointer; }
    .add:hover { background: var(--mat-sys-surface-container-highest); }
    .add mat-icon { color: inherit; }
    @media (max-width: 520px) { .wide { display: none; } }
  `,
})
export class PartyStripComponent {
  readonly party = input.required<Party>();
  readonly locked = input(false);
  readonly opened = output<void>();
  readonly addGuest = output<void>();
  protected readonly guestsMax = PARTY_GUESTS_MAX;
  protected readonly count = computed(() => Object.keys(this.party().guests ?? {}).length);
}
