import {Component, computed, input, output} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {Party} from '../../interfaces/party';
import {TranslatePipe} from '../../translate.pipe';

// A party that is on, as a chip in the buy page's "Lige nu" row: its name and how many guests.
// A tap opens the kitchen's parties (PartyPanelComponent), where guests are added: one way, like the
// battle chips. On a screen locked to buying it only says so: its guests are on the buy page, and that is all.
@Component({
  selector: 'app-party-strip',
  imports: [MatIconModule, TranslatePipe],
  template: `
    <div class="now-chip" [class.still]="locked()" [attr.role]="locked() ? null : 'button'" [attr.tabindex]="locked() ? null : 0"
         (click)="!locked() && opened.emit()" (keydown.enter)="!locked() && opened.emit()"
         [attr.aria-label]="('PARTY_TITLE' | translate) + ': ' + party().title">
      <span class="now-dot" aria-hidden="true"></span>
      <mat-icon>celebration</mat-icon>
      <b>{{ party().title }}</b>
      <span class="sub">{{ count() }} {{ (count() === 1 ? "PARTY_GUEST_ONE" : "PARTY_GUEST_MANY") | translate }}</span>
    </div>
  `,
  styles: `:host { display: block; min-width: 0; }`,
})
export class PartyStripComponent {
  readonly party = input.required<Party>();
  readonly locked = input(false);
  readonly opened = output<void>();
  protected readonly count = computed(() => Object.keys(this.party().guests ?? {}).length);
}
