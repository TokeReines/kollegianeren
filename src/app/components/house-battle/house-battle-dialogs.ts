import {Component, computed, inject, signal} from '@angular/core';
import {FormsModule, NonNullableFormBuilder, ReactiveFormsModule, Validators} from '@angular/forms';
import {toSignal} from '@angular/core/rxjs-interop';
import {Timestamp} from 'firebase/firestore';
import {map} from 'rxjs';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {MatButtonModule} from '@angular/material/button';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MatChipsModule} from '@angular/material/chips';
import {MatDatepickerModule} from '@angular/material/datepicker';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {HOUSE_WHO, HouseBattleFields, HouseCategory, HouseWho} from '../../interfaces/house-battle';
import {BATTLE_MAX_DAYS, TITLE_MAX} from '../../interfaces/kollegiet';
import {atTime} from '../../interfaces/meal';
import {PRODUCT_CATEGORIES} from '../../interfaces/product';
import {User, byRoom} from '../../interfaces/user';
import {ProductService} from '../../services/product.service';
import {UserService} from '../../services/user.service';
import {TranslatePipe} from '../../translate.pipe';
import {notBlank} from '../../validators';
import {DIALOG_STYLES, hhmm} from '../kollegiet/dialogs';

const PICK_STYLES = `
  .room { color: var(--mat-sys-on-surface-variant); margin-right: 4px; }
`;

// A new battle inside the kitchen: what counts, when, and who is in it.
@Component({
  selector: 'app-house-battle-dialog',
  imports: [FormsModule, ReactiveFormsModule, MatDialogModule, MatButtonModule, MatButtonToggleModule, MatChipsModule, MatDatepickerModule,
    MatFormFieldModule, MatInputModule, MatSelectModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ "HOUSE_NEW" | translate }}</h2>
    <form mat-dialog-content [formGroup]="form" (ngSubmit)="save()" id="house-form">
      <mat-form-field class="first">
        <mat-label>{{ "KOL_NAME" | translate }}</mat-label>
        <input matInput formControlName="title" [maxlength]="titleMax" autocomplete="off" [placeholder]="'HOUSE_TITLE_HINT' | translate">
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ "HOUSE_CATEGORY" | translate }}</mat-label>
        <mat-select formControlName="category">
          <mat-option value="all">{{ "HOUSE_CATEGORY_all" | translate }}</mat-option>
          @for (c of categories(); track c) {
            <mat-option [value]="c">{{ "CATEGORY_" + c | translate }}</mat-option>
          }
        </mat-select>
        <mat-hint>{{ "HOUSE_CATEGORY_HINT" | translate }}</mat-hint>
      </mat-form-field>
      <div class="when">
        <mat-form-field>
          <mat-label>{{ "KOL_STARTS" | translate }}</mat-label>
          <input matInput [matDatepicker]="from" [min]="today" formControlName="fromDay" readonly (click)="from.open()">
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
      <div class="who">
        <span class="label">{{ "HOUSE_WHO" | translate }}</span>
        <mat-button-toggle-group [value]="who()" (change)="who.set($event.value)" hideSingleSelectionIndicator>
          @for (w of whos; track w) {
            <mat-button-toggle [value]="w">{{ "HOUSE_WHO_" + w | translate }}</mat-button-toggle>
          }
        </mat-button-toggle-group>
        <span class="label">{{ "HOUSE_WHO_HINT_" + who() | translate }}</span>
        @if (who() === 'chosen') {
          <mat-chip-listbox multiple [(ngModel)]="picked" [ngModelOptions]="{standalone: true}" [attr.aria-label]="'HOUSE_PICK' | translate">
            @for (r of residents(); track r.id) {
              <mat-chip-option [value]="r.id"><span class="room">{{ r.room }}</span>{{ r.name }}</mat-chip-option>
            }
          </mat-chip-listbox>
        }
      </div>
    </form>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button type="submit" form="house-form" [disabled]="form.invalid || (who() === 'chosen' && picked().length < 2)">
        {{ "HOUSE_START_SHORT" | translate }}
      </button>
    </mat-dialog-actions>
  `,
  styles: DIALOG_STYLES + PICK_STYLES + `.error { color: var(--mat-sys-error); margin: 0; }`,
})
export class HouseBattleDialogComponent {
  private readonly ref = inject<MatDialogRef<HouseBattleDialogComponent, HouseBattleFields>>(MatDialogRef);
  private readonly products = toSignal(inject(ProductService).listActive(), {initialValue: []});
  protected readonly residents = toSignal(inject(UserService).listActive().pipe(map(list => list.sort(byRoom))), {initialValue: [] as User[]});
  // The categories the kitchen has something in the fridge of.
  protected readonly categories = computed(() => PRODUCT_CATEGORIES.filter(c => this.products().some(p => p.category === c)));
  protected readonly whos = HOUSE_WHO;
  protected readonly titleMax = TITLE_MAX;
  protected readonly today = new Date(new Date().setHours(0, 0, 0, 0));
  protected readonly error = signal('');
  protected readonly who = signal<HouseWho>('all');
  protected readonly picked = signal<string[]>([]);
  // From now until two at night, the classic.
  private readonly start = new Date();
  private readonly end = new Date(new Date(this.start).setHours(26, 0, 0, 0));
  protected readonly form = inject(NonNullableFormBuilder).group({
    title: ['', [Validators.required, notBlank, Validators.maxLength(TITLE_MAX)]],
    category: ['all' as HouseCategory],
    fromDay: [new Date(this.start.getFullYear(), this.start.getMonth(), this.start.getDate()) as Date | null, Validators.required],
    fromTime: [hhmm(this.start), Validators.required],
    toDay: [new Date(this.end.getFullYear(), this.end.getMonth(), this.end.getDate()) as Date | null, Validators.required],
    toTime: [hhmm(this.end), Validators.required],
  });

  protected save() {
    const v = this.form.getRawValue();
    const who = this.who();
    if (this.form.invalid || !v.fromDay || !v.toDay || (who === 'chosen' && this.picked().length < 2)) {
      return;
    }
    const from = atTime(v.fromDay, v.fromTime), to = atTime(v.toDay, v.toTime);
    if (to <= from || to.getTime() <= Date.now() || to.getTime() - from.getTime() > BATTLE_MAX_DAYS * 864e5) {
      this.error.set('HOUSE_BAD_TIME');
      return;
    }
    this.ref.close({
      title: v.title.trim(), category: v.category, who, participants: who === 'chosen' ? this.picked() : [],
      // Starting now: a little back, so the first sale counts whatever the tablet's clock says.
      from: Timestamp.fromMillis(from.getTime() <= Date.now() ? Date.now() - 30e3 : from.getTime()), to: Timestamp.fromDate(to),
    });
  }
}

export interface HouseSignUpData {
  title: string;
  residents: User[];
  // Already in.
  participants: string[];
}

// Who is in an open battle: tap to sign up, tap again to leave.
@Component({
  selector: 'app-house-sign-up-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatChipsModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ "HOUSE_SIGN_UP_TITLE" | translate }}</h2>
    <div mat-dialog-content>
      <p class="label">{{ data.title }}. {{ "HOUSE_SIGN_UP_HINT" | translate }}</p>
      <mat-chip-listbox multiple [(ngModel)]="picked" [attr.aria-label]="'HOUSE_PICK' | translate">
        @for (r of data.residents; track r.id) {
          <mat-chip-option [value]="r.id"><span class="room">{{ r.room }}</span>{{ r.name }}</mat-chip-option>
        }
      </mat-chip-listbox>
    </div>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button type="button" (click)="ref.close(picked())">{{ "SAVE" | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: DIALOG_STYLES + PICK_STYLES,
})
export class HouseSignUpDialogComponent {
  protected readonly data = inject<HouseSignUpData>(MAT_DIALOG_DATA);
  protected readonly ref = inject<MatDialogRef<HouseSignUpDialogComponent, string[]>>(MatDialogRef);
  protected readonly picked = signal<string[]>(this.data.participants.filter(id => this.data.residents.some(r => r.id === id)));
}
