import {Component, computed, inject, model, signal} from '@angular/core';
import {AbstractControl, FormsModule, NonNullableFormBuilder, ReactiveFormsModule, ValidationErrors, Validators} from '@angular/forms';
import {toSignal} from '@angular/core/rxjs-interop';
import {Timestamp} from 'firebase/firestore';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {MatButtonModule} from '@angular/material/button';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MatChipsModule} from '@angular/material/chips';
import {MatDatepickerModule} from '@angular/material/datepicker';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {
  BADGES, BATTLE_MAX_DAYS, BIO_MAX, Badge, LENDS_MAX, LEND_MAX, EVENT_KINDS, KEvent, KITCHEN_COLOURS, LIVE_HOURS_MAX, KITCHEN_EMOJIS, KitchenColour, METRICS, Metric,
  Profile, REASON_MAX, TITLE_MAX,
} from '../../interfaces/kollegiet';
import {atTime} from '../../interfaces/meal';
import {lacksBeer} from '../../interfaces/product';
import {ProductService} from '../../services/product.service';
import {notBlank} from '../../validators';
import {AuthService} from '../../services/auth.service';
import {EventFields, KollegietService} from '../../services/kollegiet.service';
import {BattleFields} from '../../services/league.service';
import {TranslatePipe} from '../../translate.pipe';
import {KitchenChipComponent} from './kitchen-chip.component';

const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const DIALOG_STYLES = `
  form { display: flex; flex-direction: column; gap: 12px; }
  .first { margin-top: 8px; }
  .when { display: grid; grid-template-columns: 3fr 2fr; gap: 12px; }
  .label { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); }
  .who { display: flex; flex-direction: column; gap: 8px; }
  mat-button-toggle-group { align-self: flex-start; }
`;

// Who gets it: everyone, or a few kitchens. Shared by events and battles.
@Component({
  selector: 'app-invite-picker',
  imports: [FormsModule, MatButtonToggleModule, MatFormFieldModule, MatSelectModule, TranslatePipe, KitchenChipComponent],
  template: `
    <div class="who">
      <span class="label">{{ "KOL_WHO" | translate }}</span>
      <mat-button-toggle-group [value]="invited() === 'all'" (change)="invited.set($event.value ? 'all' : [])" hideSingleSelectionIndicator>
        <mat-button-toggle [value]="true">{{ "KOL_ALL_KITCHENS" | translate }}</mat-button-toggle>
        <mat-button-toggle [value]="false">{{ "KOL_SOME_KITCHENS" | translate }}</mat-button-toggle>
      </mat-button-toggle-group>
      @if (invited() !== 'all') {
        <mat-form-field>
          <mat-label>{{ "KOL_PICK_KITCHENS" | translate }}</mat-label>
          <mat-select multiple [(ngModel)]="invited">
            @for (k of others(); track k.id) {
              <mat-option [value]="k.id"><app-kitchen-chip [kitchenId]="k.id" /></mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
    </div>
  `,
  styles: DIALOG_STYLES,
})
export class InvitePickerComponent {
  private readonly kollegiet = inject(KollegietService);
  readonly invited = model.required<'all' | string[]>();
  protected readonly others = computed(() => this.kollegiet.cards().filter(c => c.id !== this.kollegiet.kitchenId));
}

const someone = (invited: 'all' | string[]) => invited === 'all' || invited.length > 0;

export interface EventDialogData {
  event: KEvent | null;
}

// A new event may start at most an hour ago (firestore.rules): today at a time long gone is
// refused, so it is said here, before the rest is filled in.
function startsSoonEnough(g: AbstractControl): ValidationErrors | null {
  const {day, time} = g.value as {day: Date | null, time: string};
  return day && time && atTime(day, time).getTime() < Date.now() - 55 * 60e3 ? {past: true} : null;
}

// A new event (open kitchen, party, dinner) or editing one. Closes with its fields.
@Component({
  selector: 'app-event-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatButtonModule, MatDatepickerModule, MatFormFieldModule, MatInputModule,
    MatSelectModule, TranslatePipe, InvitePickerComponent],
  template: `
    <h2 mat-dialog-title>{{ (data.event ? "KOL_EVENT_EDIT" : "KOL_EVENT_NEW") | translate }}</h2>
    <form mat-dialog-content [formGroup]="form" (ngSubmit)="save()" id="event-form">
      <mat-form-field class="first">
        <mat-label>{{ "KOL_EVENT_KIND" | translate }}</mat-label>
        <mat-select formControlName="kind">
          @for (k of kinds; track k) {
            <mat-option [value]="k">{{ "KOL_EVENT_" + k | translate }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ "KOL_NAME" | translate }}</mat-label>
        <input matInput formControlName="title" [maxlength]="titleMax" autocomplete="off">
      </mat-form-field>
      <div class="when">
        <mat-form-field>
          <mat-label>{{ "FOOD_DATE" | translate }}</mat-label>
          <input matInput [matDatepicker]="picker" [min]="today" formControlName="day" readonly (click)="picker.open()">
          <mat-datepicker-toggle matIconSuffix [for]="picker" />
          <mat-datepicker #picker />
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ "KOL_TIME" | translate }}</mat-label>
          <input matInput type="time" formControlName="time">
        </mat-form-field>
      </div>
      @if (form.hasError('past')) {
        <p class="label past" role="alert">{{ "KOL_EVENT_PAST" | translate }}</p>
      }
      <mat-form-field>
        <mat-label>{{ "KOL_EVENT_HOURS" | translate }}</mat-label>
        <mat-select formControlName="hours">
          @for (h of hourOptions; track h) {
            <mat-option [value]="h">{{ h }} {{ "KOL_HOURS" | translate }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ "KOL_PLACE" | translate }}</mat-label>
        <input matInput formControlName="place" maxlength="80" autocomplete="off">
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ "KOL_EVENT_TEXT" | translate }}</mat-label>
        <textarea matInput formControlName="text" rows="3" maxlength="1000"></textarea>
      </mat-form-field>
      <app-invite-picker [(invited)]="invited" />
    </form>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button type="submit" form="event-form" [disabled]="form.invalid || !someone(invited())">{{ (data.event ? "SAVE" : "KOL_INVITE") | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: DIALOG_STYLES + `.past { color: var(--mat-sys-error); margin: 0; }`,
})
export class EventDialogComponent {
  protected readonly data = inject<EventDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<EventDialogComponent, EventFields>>(MatDialogRef);
  protected readonly kinds = EVENT_KINDS;
  protected readonly hourOptions = [1, 2, 3, 4, 6, 8, 12, 24, 48];
  protected readonly titleMax = TITLE_MAX;
  protected readonly today = new Date(new Date().setHours(0, 0, 0, 0));
  private readonly start = this.data.event?.startsAt.toDate() ?? null;
  protected readonly form = inject(NonNullableFormBuilder).group({
    kind: [this.data.event?.kind ?? 'openKitchen'],
    title: [this.data.event?.title ?? '', [Validators.required, notBlank, Validators.maxLength(TITLE_MAX)]],
    day: [this.start as Date | null, Validators.required],
    time: [this.start ? hhmm(this.start) : '21:00', Validators.required],
    hours: [this.data.event ? Math.round((this.data.event.endsAt.toMillis() - this.data.event.startsAt.toMillis()) / 3.6e6) : 4],
    place: [this.data.event?.place ?? '', Validators.maxLength(80)],
    text: [this.data.event?.text ?? '', Validators.maxLength(1000)],
  }, {validators: this.data.event ? [] : [startsSoonEnough]});

  protected readonly invited = signal<'all' | string[]>(this.data.event?.invited ?? 'all');
  protected readonly someone = someone;

  protected save() {
    const v = this.form.getRawValue();
    const invited = this.invited();
    if (this.form.invalid || !v.day || !someone(invited)) {
      return;
    }
    const start = atTime(v.day, v.time);
    this.ref.close({
      kind: v.kind, title: v.title.trim(), text: v.text.trim(), place: v.place.trim(), invited,
      startsAt: Timestamp.fromDate(start), endsAt: Timestamp.fromMillis(start.getTime() + v.hours * 3.6e6),
    });
  }
}

export interface BattleDialogData {
  // Challenging one kitchen from its profile.
  against: string | null;
}

// A new battle: what is counted, when, and against whom.
@Component({
  selector: 'app-battle-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatButtonModule, MatDatepickerModule, MatFormFieldModule, MatInputModule,
    MatSelectModule, TranslatePipe, InvitePickerComponent],
  template: `
    <h2 mat-dialog-title>{{ "KOL_BATTLE_NEW" | translate }}</h2>
    <form mat-dialog-content [formGroup]="form" (ngSubmit)="save()" id="battle-form">
      <mat-form-field class="first">
        <mat-label>{{ "KOL_METRIC" | translate }}</mat-label>
        <mat-select formControlName="metric">
          @for (m of metrics; track m) {
            <mat-option [value]="m">{{ "KOL_METRIC_" + m | translate }}</mat-option>
          }
        </mat-select>
        @if (form.controls.metric.value === 'beer' && lacksBeer()) {
          <mat-hint class="warn">{{ "KOL_METRIC_NO_BEER" | translate }}</mat-hint>
        } @else {
          <mat-hint>{{ "KOL_METRIC_HINT_" + form.controls.metric.value | translate }}</mat-hint>
        }
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ "KOL_NAME" | translate }}</mat-label>
        <input matInput formControlName="title" [maxlength]="titleMax" autocomplete="off" [placeholder]="'KOL_BATTLE_TITLE_HINT' | translate">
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
      <app-invite-picker [(invited)]="invited" />
    </form>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button type="submit" form="battle-form" [disabled]="form.invalid || !someone(invited())">{{ "KOL_CHALLENGE" | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: DIALOG_STYLES + `.error, .warn { color: var(--mat-sys-error); margin: 0; }`,
})
export class BattleDialogComponent {
  // Most beers counts the products set as beer: say so before a kitchen with none challenges.
  private readonly products = toSignal(inject(ProductService).list(), {initialValue: []});
  protected readonly lacksBeer = computed(() => lacksBeer(this.products()));
  protected readonly data = inject<BattleDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<BattleDialogComponent, BattleFields>>(MatDialogRef);
  protected readonly metrics = METRICS;
  protected readonly titleMax = TITLE_MAX;
  protected readonly today = new Date(new Date().setHours(0, 0, 0, 0));
  protected readonly error = signal('');
  // Tonight from now until two at night, the classic.
  private readonly start = new Date(Date.now() + 5 * 60e3);
  private readonly end = new Date(new Date(this.start).setHours(26, 0, 0, 0));
  protected readonly form = inject(NonNullableFormBuilder).group({
    metric: ['beer' as Metric],
    title: ['', [Validators.required, notBlank, Validators.maxLength(TITLE_MAX)]],
    fromDay: [new Date(this.start.getFullYear(), this.start.getMonth(), this.start.getDate()) as Date | null, Validators.required],
    fromTime: [hhmm(this.start), Validators.required],
    toDay: [new Date(this.end.getFullYear(), this.end.getMonth(), this.end.getDate()) as Date | null, Validators.required],
    toTime: [hhmm(this.end), Validators.required],
  });

  protected readonly invited = signal<'all' | string[]>(this.data.against ? [this.data.against] : 'all');
  protected readonly someone = someone;

  protected save() {
    const v = this.form.getRawValue();
    const invited = this.invited();
    if (this.form.invalid || !v.fromDay || !v.toDay || !someone(invited)) {
      return;
    }
    const from = atTime(v.fromDay, v.fromTime), to = atTime(v.toDay, v.toTime);
    if (to <= from || to.getTime() - from.getTime() > BATTLE_MAX_DAYS * 864e5) {
      this.error.set('KOL_BATTLE_BAD_TIME');
      return;
    }
    this.ref.close({
      title: v.title.trim(), metric: v.metric, invited,
      // Starting "now" is a few minutes ahead, as the rules want.
      from: Timestamp.fromMillis(Math.max(from.getTime(), Date.now() + 60e3)), to: Timestamp.fromDate(to),
    });
  }
}

export interface BadgeResult {
  to: string;
  // null: a high-five.
  badge: Badge | null;
  reason: string;
}

// A badge for another kitchen, with why. Opened without a kitchen (the board), it asks which
// kitchen first and has a high-five too.
@Component({
  selector: 'app-badge-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatChipsModule, MatFormFieldModule, MatInputModule, MatSelectModule, TranslatePipe, KitchenChipComponent],
  template: `
    @if (fixedTo) {
      <h2 mat-dialog-title>{{ "KOL_BADGE_GIVE" | translate }} <app-kitchen-chip [kitchenId]="fixedTo" /></h2>
    } @else {
      <h2 mat-dialog-title>{{ "KOL_GIVE_KUDOS" | translate }}</h2>
    }
    <div mat-dialog-content class="content">
      @if (!fixedTo) {
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>{{ "KOL_TO" | translate }}</mat-label>
          <mat-select [(ngModel)]="to">
            @for (k of others(); track k.id) {
              <mat-option [value]="k.id"><app-kitchen-chip [kitchenId]="k.id" /></mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      <mat-chip-listbox [(ngModel)]="badge" [attr.aria-label]="'KOL_BADGE' | translate">
        @if (!fixedTo) {
          <mat-chip-option value="highfive">🙌 {{ "KOL_HIGHFIVE" | translate }}</mat-chip-option>
        }
        @for (b of badges; track b) {
          <mat-chip-option [value]="b">{{ "KOL_BADGE_ICON_" + b | translate }} {{ "KOL_BADGE_" + b | translate }}</mat-chip-option>
        }
      </mat-chip-listbox>
      @if (badge() !== 'highfive') {
        <mat-form-field>
          <mat-label>{{ "KOL_BADGE_REASON" | translate }}</mat-label>
          <input matInput [(ngModel)]="reason" [maxlength]="reasonMax" autocomplete="off">
          <mat-hint align="end">{{ reason().length }}/{{ reasonMax }}</mat-hint>
        </mat-form-field>
      }
    </div>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button [disabled]="!ready()" (click)="give()">
        {{ (badge() === 'highfive' ? "KOL_HIGHFIVE_SEND" : "KOL_BADGE_SEND") | translate }}
      </button>
    </mat-dialog-actions>
  `,
  // Room above the first field for its label, inside the scrolling content.
  styles: `.content { display: flex; flex-direction: column; gap: 16px; } .content > :first-child { margin-top: 8px; }`,
})
export class BadgeDialogComponent {
  protected readonly fixedTo = inject<string | null>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<BadgeDialogComponent, BadgeResult>>(MatDialogRef);
  private readonly kollegiet = inject(KollegietService);
  private readonly auth = inject(AuthService);
  protected readonly others = computed(() => this.kollegiet.cards().filter(c => c.id !== this.auth.membership()?.kitchenId));
  protected readonly badges = BADGES;
  protected readonly reasonMax = REASON_MAX;
  protected readonly to = signal(this.fixedTo ?? '');
  protected readonly badge = signal<Badge | 'highfive' | null>(null);
  protected readonly reason = signal('');
  protected readonly ready = computed(() => !!this.to() && !!this.badge() && (this.badge() === 'highfive' || !!this.reason().trim()));

  protected give() {
    const badge = this.badge();
    if (this.ready() && badge) {
      this.ref.close({to: this.to(), badge: badge === 'highfive' ? null : badge, reason: badge === 'highfive' ? '' : this.reason().trim()});
    }
  }
}

export interface PollResult {
  title: string;
  opensAt: Date;
  closesAt: Date;
}

// A vote, started by the kitchen: one a month.
@Component({
  selector: 'app-poll-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ "KOL_POLL_NEW" | translate }}</h2>
    <div mat-dialog-content class="content">
      <p class="hint">{{ "KOL_POLL_INTRO" | translate }}</p>
      <mat-form-field>
        <mat-label>{{ "KOL_POLL_TITLE" | translate }}</mat-label>
        <input matInput [(ngModel)]="title" [maxlength]="titleMax" autocomplete="off"
               [placeholder]="'KOL_POLL_TITLE_HINT' | translate">
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ "KOL_POLL_DAYS" | translate }}</mat-label>
        <mat-select [(ngModel)]="days">
          @for (d of dayOptions; track d) {
            <mat-option [value]="d">{{ d }} {{ (d === 1 ? "KOL_DAY" : "KOL_DAYS") | translate }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
    </div>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button [disabled]="!title().trim()" (click)="start()">{{ "KOL_POLL_START" | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: `.content { display: flex; flex-direction: column; gap: 8px; padding-top: 8px; } .hint { margin: 0 0 8px; color: var(--mat-sys-on-surface-variant); }`,
})
export class PollDialogComponent {
  private readonly ref = inject<MatDialogRef<PollDialogComponent, PollResult>>(MatDialogRef);
  protected readonly titleMax = TITLE_MAX;
  protected readonly dayOptions = [1, 3, 7, 14, 31];
  protected readonly title = signal('');
  protected readonly days = signal(7);

  protected start() {
    const now = new Date();
    this.ref.close({title: this.title().trim(), opensAt: now, closesAt: new Date(now.getTime() + this.days() * 864e5)});
  }
}

export type ProfileFields = Pick<Profile, 'emoji' | 'colour' | 'bio'> & {name: string, lends: string[]};

// The kitchen as the others see it: its name (the same everywhere), emoji, colour and bio. The one
// place to change the kitchen; Adgang is only logins and invitations.

// The kitchen's own emoji, colour and a line about it.
@Component({
  selector: 'app-profile-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ "KOL_PROFILE_EDIT" | translate }}</h2>
    <div mat-dialog-content class="content">
      <mat-form-field class="name">
        <mat-label>{{ "KOL_PROFILE_NAME" | translate }}</mat-label>
        <input matInput [(ngModel)]="name" maxlength="40" autocomplete="off">
      </mat-form-field>
      <span class="label">{{ "KOL_PROFILE_EMOJI" | translate }}</span>
      <div class="pick">
        @for (e of emojis; track e) {
          <button type="button" class="swatch" [class.on]="emoji() === e" (click)="emoji.set(e)" [attr.aria-pressed]="emoji() === e">{{ e }}</button>
        }
      </div>
      <span class="label">{{ "KOL_PROFILE_COLOUR" | translate }}</span>
      <div class="pick">
        @for (c of colours; track c) {
          <button type="button" class="swatch colour" [attr.data-colour]="c" [class.on]="colour() === c" (click)="colour.set(c)"
                  [attr.aria-pressed]="colour() === c" [attr.aria-label]="c"></button>
        }
      </div>
      <mat-form-field>
        <mat-label>{{ "KOL_PROFILE_BIO" | translate }}</mat-label>
        <textarea matInput [(ngModel)]="bio" rows="3" [maxlength]="bioMax"></textarea>
        <mat-hint align="end">{{ bio().length }}/{{ bioMax }}</mat-hint>
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ "KOL_PROFILE_LENDS" | translate }}</mat-label>
        <textarea matInput [(ngModel)]="lends" rows="3" [placeholder]="'KOL_PROFILE_LENDS_EXAMPLE' | translate"></textarea>
        @if (lendProblem()) {
          <mat-hint class="problem">{{ lendProblem() | translate }}</mat-hint>
        } @else {
          <mat-hint>{{ "KOL_PROFILE_LENDS_HINT" | translate }}</mat-hint>
        }
      </mat-form-field>
    </div>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button [disabled]="!name().trim() || !!lendProblem()" (click)="save()">{{ "SAVE" | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .name { margin-top: 8px; }
    .content { display: flex; flex-direction: column; gap: 8px; padding-top: 8px; }
    .label { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); }
    .problem { color: var(--mat-sys-error); }
    .pick { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
    .swatch { width: 40px; height: 40px; border-radius: 50%; border: 2px solid transparent; font-size: 20px; cursor: pointer;
      background: var(--mat-sys-surface-container-high); color: inherit; }
    .swatch.on { border-color: var(--mat-sys-primary); }
    .colour[data-colour=purple] { background: #7e57c2; } .colour[data-colour=blue] { background: #1e88e5; }
    .colour[data-colour=teal] { background: #00897b; } .colour[data-colour=green] { background: #43a047; }
    .colour[data-colour=lime] { background: #c0ca33; } .colour[data-colour=amber] { background: #ffb300; }
    .colour[data-colour=orange] { background: #fb8c00; } .colour[data-colour=red] { background: #e53935; }
    .colour[data-colour=pink] { background: #d81b60; } .colour[data-colour=grey] { background: var(--mat-sys-outline); }
  `,
})
export class ProfileDialogComponent {
  private readonly current = inject<ProfileFields>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ProfileDialogComponent, ProfileFields>>(MatDialogRef);
  protected readonly name = signal(this.current.name);
  protected readonly emojis = KITCHEN_EMOJIS;
  protected readonly colours = KITCHEN_COLOURS;
  protected readonly bioMax = BIO_MAX;
  protected readonly emoji = signal(this.current.emoji);
  protected readonly colour = signal<KitchenColour>(this.current.colour);
  protected readonly bio = signal(this.current.bio);
  // One thing a line.
  protected readonly lends = signal(this.current.lends.join('\n'));
  private readonly lendLines = computed(() => [...new Set(this.lends().split('\n').map(l => l.trim()).filter(Boolean))]);
  // Said while typing, instead of cutting a long line off when saving.
  protected readonly lendProblem = computed(() => this.lendLines().some(l => l.length > LEND_MAX) ? 'KOL_PROFILE_LENDS_TOO_LONG'
    : this.lendLines().length > LENDS_MAX ? 'KOL_PROFILE_LENDS_TOO_MANY' : '');

  protected save() {
    const lends = this.lendLines().map(l => l.slice(0, LEND_MAX)).slice(0, LENDS_MAX);
    this.ref.close({name: this.name().trim(), emoji: this.emoji(), colour: this.colour(), bio: this.bio().trim(), lends});
  }
}

export interface LiveCallResult {
  title: string;
  place: string;
  hours: number;
}

// "Kom over nu": a call to every kitchen to come to the party, right now. Filled in already, so
// it is one tap at 1 at night.
@Component({
  selector: 'app-live-call-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatInputModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>📣 {{ "KOL_LIVE_CALL" | translate }}</h2>
    <div mat-dialog-content class="content">
      <p class="hint">{{ "KOL_LIVE_INTRO" | translate }}</p>
      <mat-form-field>
        <mat-label>{{ "KOL_LIVE_WHAT" | translate }}</mat-label>
        <input matInput [(ngModel)]="title" [maxlength]="titleMax" autocomplete="off">
      </mat-form-field>
      <mat-form-field>
        <mat-label>{{ "KOL_PLACE" | translate }}</mat-label>
        <input matInput [(ngModel)]="place" maxlength="80" autocomplete="off">
      </mat-form-field>
      <div class="hours">
        <span>{{ "KOL_LIVE_HOURS" | translate }}</span>
        <mat-button-toggle-group [(ngModel)]="hours" hideSingleSelectionIndicator [attr.aria-label]="'KOL_LIVE_HOURS' | translate">
          @for (h of hourOptions; track h) {
            <mat-button-toggle [value]="h">{{ h }} {{ (h === 1 ? "KOL_HOUR" : "KOL_HOURS") | translate }}</mat-button-toggle>
          }
        </mat-button-toggle-group>
      </div>
    </div>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button [disabled]="!title().trim()" (click)="send()">📣 {{ "KOL_LIVE_SEND" | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content { display: flex; flex-direction: column; gap: 12px; }
    .hint { margin: 8px 0 0; color: var(--mat-sys-on-surface-variant); }
    .hours { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  `,
})
export class LiveCallDialogComponent {
  private readonly ref = inject<MatDialogRef<LiveCallDialogComponent, LiveCallResult>>(MatDialogRef);
  private readonly data = inject<{title: string, place: string}>(MAT_DIALOG_DATA);
  protected readonly titleMax = TITLE_MAX;
  protected readonly hourOptions = Array.from({length: LIVE_HOURS_MAX}, (_, n) => n + 1);
  protected readonly title = signal(this.data.title);
  protected readonly place = signal(this.data.place);
  protected readonly hours = signal(2);

  protected send() {
    if (this.title().trim()) {
      this.ref.close({title: this.title().trim(), place: this.place().trim(), hours: this.hours()});
    }
  }
}

export interface BorrowData {
  kitchen: string;
  // The question, filled in with the thing asked for.
  text: string;
}

// Asking another kitchen to borrow something: a note on the board for that kitchen, ready to send.
@Component({
  selector: 'app-borrow-dialog',
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>🤝 {{ "KOL_BORROW_TITLE" | translate }} {{ data.kitchen }}</h2>
    <div mat-dialog-content class="content">
      <p class="hint">{{ "KOL_BORROW_HINT" | translate }}</p>
      <mat-form-field subscriptSizing="dynamic">
        <mat-label>{{ "KOL_WRITE" | translate }}</mat-label>
        <textarea matInput [(ngModel)]="text" rows="3" maxlength="1000"></textarea>
      </mat-form-field>
    </div>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close type="button">{{ "CANCEL" | translate }}</button>
      <button mat-flat-button [disabled]="!text().trim()" [mat-dialog-close]="text().trim()">{{ "MAKER_SEND" | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content { display: flex; flex-direction: column; gap: 12px; padding-top: 4px; }
    .hint { margin: 0; color: var(--mat-sys-on-surface-variant); }
  `,
})
export class BorrowDialogComponent {
  protected readonly data = inject<BorrowData>(MAT_DIALOG_DATA);
  protected readonly text = signal(this.data.text);
}
