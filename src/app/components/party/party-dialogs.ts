import {Component, computed, inject, signal} from '@angular/core';
import {FormsModule, NonNullableFormBuilder, ReactiveFormsModule, Validators} from '@angular/forms';
import {toSignal} from '@angular/core/rxjs-interop';
import {Timestamp} from 'firebase/firestore';
import {map} from 'rxjs';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {MatButtonModule} from '@angular/material/button';
import {MatDatepickerModule} from '@angular/material/datepicker';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatIconModule} from '@angular/material/icon';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {atTime} from '../../interfaces/meal';
import {GUEST_NAME_MAX, PARTY_GUESTS_MAX, PARTY_TITLE_MAX, Party, PartyFields, PartyGuest, badTimes, guestName} from '../../interfaces/party';
import {User, byRoom} from '../../interfaces/user';
import {UserService} from '../../services/user.service';
import {TranslatePipe} from '../../translate.pipe';
import {notBlank} from '../../validators';
import {DIALOG_STYLES, hhmm} from '../kollegiet/dialogs';

const GUEST_STYLES = `
  .add { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) auto; gap: 8px; align-items: start; }
  .add button { margin-top: 8px; }
  .room { color: var(--mat-sys-on-surface-variant); margin-right: 4px; }
  .error { color: var(--mat-sys-error); margin: 0; }
  @media (max-width: 520px) { .add { grid-template-columns: minmax(0, 1fr); } .add button { margin-top: 0; justify-self: start; } }
`;

export interface PartyDialogData {
  // Given: its name and times are changed. Not given: a new party, with its first guests.
  party?: Party;
}

export interface PartyDialogResult {
  fields: PartyFields;
  guests: PartyGuest[];
}

// A new party with guests, or another name and other times for one: a longer night.
@Component({
  selector: 'app-party-dialog',
  imports: [FormsModule, ReactiveFormsModule, MatDialogModule, MatButtonModule, MatDatepickerModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatSelectModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ (data.party ? "PARTY_EDIT" : "PARTY_NEW") | translate }}</h2>
    <form mat-dialog-content [formGroup]="form" (ngSubmit)="save()" id="party-form">
      @if (!data.party) {
        <p class="label intro">{{ "PARTY_INTRO" | translate }}</p>
      }
      <mat-form-field class="first">
        <mat-label>{{ "KOL_NAME" | translate }}</mat-label>
        <input matInput formControlName="title" [maxlength]="titleMax" autocomplete="off" [placeholder]="'PARTY_TITLE_HINT' | translate">
      </mat-form-field>
      <div class="when">
        <mat-form-field>
          <mat-label>{{ "KOL_STARTS" | translate }}</mat-label>
          <input matInput [matDatepicker]="from" formControlName="fromDay" readonly (click)="from.open()">
          <mat-datepicker-toggle matIconSuffix [for]="from" />
          <mat-datepicker #from />
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ "KOL_TIME" | translate }}</mat-label>
          <input matInput type="time" formControlName="fromTime">
        </mat-form-field>
      </div>
      <div class="when">
        <mat-form-field>
          <mat-label>{{ "KOL_ENDS" | translate }}</mat-label>
          <input matInput [matDatepicker]="to" [min]="form.controls.fromDay.value" formControlName="toDay" readonly (click)="to.open()">
          <mat-datepicker-toggle matIconSuffix [for]="to" />
          <mat-datepicker #to />
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ "KOL_TIME" | translate }}</mat-label>
          <input matInput type="time" formControlName="toTime">
        </mat-form-field>
      </div>
      @if (error(); as e) {
        <p class="label error">{{ e | translate }}</p>
      }
      @if (!data.party) {
        <div class="who">
          <span class="label">{{ "PARTY_GUESTS" | translate }}</span>
          @for (g of guests(); track $index) {
            <div class="guest">
              <span class="name">{{ g.name }}</span>
              <span class="label">{{ "PARTY_GUEST_OF" | translate }} {{ roomOf(g.hostId) }}</span>
              <button mat-icon-button type="button" (click)="drop($index)" [attr.aria-label]="('PARTY_REMOVE_GUEST' | translate) + ': ' + g.name"><mat-icon>close</mat-icon></button>
            </div>
          }
          <div class="add">
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>{{ "PARTY_GUEST_NAME" | translate }}</mat-label>
              <input matInput [(ngModel)]="name" [ngModelOptions]="{standalone: true}" [maxlength]="nameMax" autocomplete="off"
                     (keydown.enter)="$event.preventDefault(); add()">
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>{{ "PARTY_HOST" | translate }}</mat-label>
              <mat-select [(ngModel)]="hostId" [panelWidth]="null" [ngModelOptions]="{standalone: true}">
                @for (r of residents(); track r.id) {
                  <mat-option [value]="r.id"><span class="room">{{ r.room }}</span> {{ r.name }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <button mat-stroked-button type="button" [disabled]="!canAdd()" (click)="add()"><mat-icon>person_add</mat-icon> {{ "PARTY_ADD" | translate }}</button>
          </div>
          @if (taken()) {
            <span class="label error">{{ "PARTY_NAME_TAKEN" | translate }}</span>
          } @else {
            <span class="label">{{ "PARTY_GUESTS_HINT" | translate }}</span>
          }
        </div>
      }
    </form>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button type="submit" form="party-form" [disabled]="form.invalid">{{ (data.party ? "SAVE" : "PARTY_CREATE") | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: DIALOG_STYLES + GUEST_STYLES + `
    .intro { margin: 0; }
    .guest { display: flex; align-items: center; gap: 8px; padding: 0 4px 0 12px; border-radius: 12px; background: var(--mat-sys-surface-container-high); }
    .guest .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `,
})
export class PartyDialogComponent {
  protected readonly data = inject<PartyDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<PartyDialogComponent, PartyDialogResult>>(MatDialogRef);
  protected readonly residents = toSignal(inject(UserService).listActive().pipe(map(list => list.sort(byRoom))), {initialValue: [] as User[]});
  protected readonly titleMax = PARTY_TITLE_MAX;
  protected readonly nameMax = GUEST_NAME_MAX;
  protected readonly error = signal('');
  // From now until six in the morning, or the party's own times.
  private readonly start = this.data.party?.from.toDate() ?? new Date();
  private readonly end = this.data.party?.to.toDate() ?? new Date(new Date(this.start).setHours(30, 0, 0, 0));
  protected readonly form = inject(NonNullableFormBuilder).group({
    title: [this.data.party?.title ?? '', [Validators.required, notBlank, Validators.maxLength(PARTY_TITLE_MAX)]],
    fromDay: [new Date(this.start.getFullYear(), this.start.getMonth(), this.start.getDate()) as Date | null, Validators.required],
    fromTime: [hhmm(this.start), Validators.required],
    toDay: [new Date(this.end.getFullYear(), this.end.getMonth(), this.end.getDate()) as Date | null, Validators.required],
    toTime: [hhmm(this.end), Validators.required],
  });

  // The first guests of a new party.
  protected readonly guests = signal<PartyGuest[]>([]);
  protected readonly name = signal('');
  protected readonly hostId = signal('');
  private readonly cleanName = computed(() => guestName({guests: Object.fromEntries(this.guests().map((g, i) => [String(i), g]))}, this.name()));
  protected readonly canAdd = computed(() => !!this.cleanName() && !!this.hostId() && this.guests().length < PARTY_GUESTS_MAX);
  protected readonly taken = computed(() => !!this.name().trim() && !this.cleanName());

  protected roomOf(hostId: string): string {
    return this.residents().find(r => r.id === hostId)?.room ?? '';
  }

  // The host stays chosen: the next guest is often the same resident's.
  protected add() {
    const name = this.cleanName();
    if (name && this.canAdd()) {
      this.guests.update(list => [...list, {name, hostId: this.hostId()}]);
      this.name.set('');
    }
  }

  protected drop(index: number) {
    this.guests.update(list => list.filter((_, i) => i !== index));
  }

  protected save() {
    const v = this.form.getRawValue();
    if (this.form.invalid || !v.fromDay || !v.toDay) {
      return;
    }
    const from = atTime(v.fromDay, v.fromTime), to = atTime(v.toDay, v.toTime);
    if (badTimes(from, to)) {
      this.error.set('PARTY_BAD_TIME');
      return;
    }
    // A name typed but not added yet comes along.
    this.add();
    // An untouched start stays exactly what it was.
    const kept = this.data.party && from.getTime() === new Date(this.start).setSeconds(0, 0) ? this.data.party.from : null;
    this.ref.close({
      fields: {
        title: v.title.trim(),
        // Starting now: a little back, so the guests are there whatever the tablet's clock says.
        from: kept ?? Timestamp.fromMillis(from.getTime() <= Date.now() ? Date.now() - 30e3 : from.getTime()),
        to: Timestamp.fromDate(to),
      },
      guests: this.guests(),
    });
  }
}

// One more guest at a party: the name, and the resident who brought them.
@Component({
  selector: 'app-guest-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ "PARTY_ADD_GUEST" | translate }}</h2>
    <div mat-dialog-content>
      <p class="label">{{ party.title }}. {{ "PARTY_ADD_GUEST_HINT" | translate }}</p>
      <div class="add">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>{{ "PARTY_GUEST_NAME" | translate }}</mat-label>
          <input matInput [(ngModel)]="name" [maxlength]="nameMax" autocomplete="off" (keydown.enter)="save()">
        </mat-form-field>
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>{{ "PARTY_HOST" | translate }}</mat-label>
          <mat-select [(ngModel)]="hostId" [panelWidth]="null">
            @for (r of residents(); track r.id) {
              <mat-option [value]="r.id"><span class="room">{{ r.room }}</span> {{ r.name }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
      @if (taken()) {
        <p class="label error">{{ "PARTY_NAME_TAKEN" | translate }}</p>
      }
    </div>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button type="button" [disabled]="!clean() || !hostId()" (click)="save()">{{ "PARTY_ADD" | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: DIALOG_STYLES + GUEST_STYLES + `.add { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); margin-top: 12px; }`,
})
export class GuestDialogComponent {
  protected readonly party = inject<Party>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<GuestDialogComponent, PartyGuest>>(MatDialogRef);
  protected readonly residents = toSignal(inject(UserService).listActive().pipe(map(list => list.sort(byRoom))), {initialValue: [] as User[]});
  protected readonly nameMax = GUEST_NAME_MAX;
  protected readonly name = signal('');
  protected readonly hostId = signal('');
  protected readonly clean = computed(() => guestName(this.party, this.name()));
  protected readonly taken = computed(() => !!this.name().trim() && !this.clean());

  protected save() {
    const name = this.clean();
    if (name && this.hostId()) {
      this.ref.close({name, hostId: this.hostId()});
    }
  }
}
