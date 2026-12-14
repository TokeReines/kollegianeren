import {Component, ElementRef, inject, signal, viewChild} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {FormsModule} from '@angular/forms';
import {map} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatIconModule} from '@angular/material/icon';
import {MatInputModule} from '@angular/material/input';
import {AuthService} from '../../services/auth.service';
import {Notify} from '../../services/notify.service';
import {TranslatePipe} from '../../translate.pipe';
import {AccountingService} from './accounting.service';

// The kitchen's MobilePay number, which the messages to residents and to party guests ask them to
// pay to: shown where money is asked for (Regnskab, the parties), and changed right there by the
// treasurer or the owner.
@Component({
  selector: 'app-mobilepay',
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslatePipe],
  template: `
    @if (editing()) {
      <form class="edit" (ngSubmit)="save()">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>{{ "ACCOUNTING_MOBILEPAY" | translate }}</mat-label>
          <input #field matInput name="number" [(ngModel)]="draft" inputmode="numeric" maxlength="20" autocomplete="off" (keydown.escape)="editing.set(false)">
        </mat-form-field>
        <button mat-flat-button type="submit">{{ "SAVE" | translate }}</button>
        <button mat-button type="button" (click)="editing.set(false)">{{ "CANCEL" | translate }}</button>
      </form>
    } @else {
      <div class="show" [class.missing]="!number()">
        <mat-icon>smartphone</mat-icon>
        <span class="text">
          <span class="label">{{ "MOBILEPAY_LABEL" | translate }}</span>
          @if (number()) { <b>{{ number() }}</b> } @else { <span>{{ "MOBILEPAY_NONE" | translate }}</span> }
        </span>
        @if (canEdit()) {
          <button mat-button (click)="edit()">{{ (number() ? "EDIT" : "MOBILEPAY_SET") | translate }}</button>
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .show { display: inline-flex; align-items: center; gap: 12px; padding: 6px 6px 6px 14px; border-radius: 14px;
      background: var(--mat-sys-surface-container); }
    .show > mat-icon { color: var(--mat-sys-primary); }
    .show.missing { background: var(--mat-sys-error-container); color: var(--mat-sys-on-error-container); }
    .show.missing > mat-icon { color: inherit; }
    .text { display: flex; flex-direction: column; line-height: 1.25; }
    .label { font: var(--mat-sys-label-medium); color: var(--mat-sys-on-surface-variant); }
    .show.missing .label { color: inherit; }
    b { font: var(--mat-sys-title-medium); font-variant-numeric: tabular-nums; }
    .edit { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .edit mat-form-field { width: 170px; }
  `,
})
export class MobilePayComponent {
  private readonly accounting = inject(AccountingService);
  private readonly notify = inject(Notify);
  protected readonly canEdit = inject(AuthService).canManage;
  protected readonly number = toSignal(this.accounting.settings$.pipe(map(s => s?.mobilePay ?? '')), {initialValue: ''});
  protected readonly editing = signal(false);
  protected readonly draft = signal('');
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  protected edit() {
    this.draft.set(this.number());
    this.editing.set(true);
    setTimeout(() => this.field()?.nativeElement.focus());
  }

  protected save() {
    const value = this.draft().trim();
    this.editing.set(false);
    if (value !== this.number()) {
      this.accounting.saveMobilePay(value).catch(this.notify.error);
    }
  }
}
