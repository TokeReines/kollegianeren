import {Component, inject, signal} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {Router} from '@angular/router';
import {MatButtonModule} from '@angular/material/button';
import {MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {firstValueFrom} from 'rxjs';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatIconModule} from '@angular/material/icon';
import {MatInputModule} from '@angular/material/input';
import {LOCK_CODE} from '../../interfaces/lock';
import {AuthService} from '../../services/auth.service';
import {TranslateService} from '../../services/translate.service';
import {UsageService} from '../../services/usage.service';
import {TranslatePipe} from '../../translate.pipe';
import {Confirm} from '../confirm-dialog/confirm-dialog.component';

// The code is typed as dots, but not as a password field: browsers would offer to save it as the
// login's password, which it is not.
const CODE_STYLE = `.code input { -webkit-text-security: disc; letter-spacing: 4px; font-variant-numeric: tabular-nums; }`;

// Asks for the lock's code (twice), then locks the screen to buying and leaves any management page.
export function openLock(dialog: MatDialog) {
  return dialog.open(LockDialogComponent, {width: '400px', maxWidth: '94vw'});
}

@Component({
  selector: 'app-lock-dialog',
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslatePipe],
  template: `
    <form (ngSubmit)="lock()">
      <h2 mat-dialog-title>{{ "LOCK" | translate }}</h2>
      <mat-dialog-content>
        <p class="hint">{{ "LOCK_TEXT" | translate }}</p>
        <!-- The lock is for an evening; a screen that stays in the kitchen wants a login of its own. -->
        <div class="tip">
          <mat-icon>tablet_mac</mat-icon>
          <span>{{ "LOCK_TABLET_TIP" | translate }}</span>
          <button mat-button type="button" (click)="toAccess()">{{ "LOCK_TABLET_TIP_LINK" | translate }}</button>
        </div>
        <mat-form-field class="full code">
          <mat-label>{{ "LOCK_CODE" | translate }}</mat-label>
          <input matInput name="code" inputmode="numeric" autocomplete="off" maxlength="8" [(ngModel)]="code" cdkFocusInitial>
          <mat-hint>{{ "LOCK_CODE_HINT" | translate }}</mat-hint>
        </mat-form-field>
        <mat-form-field class="full code">
          <mat-label>{{ "LOCK_CODE_AGAIN" | translate }}</mat-label>
          <input matInput name="again" inputmode="numeric" autocomplete="off" maxlength="8" [(ngModel)]="again">
        </mat-form-field>
        @if (again() && again() !== code()) { <p class="error" role="alert">{{ "LOCK_CODE_DIFFERENT" | translate }}</p> }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>{{ "CANCEL" | translate }}</button>
        <button mat-flat-button type="submit" [disabled]="!valid()"><mat-icon>lock</mat-icon> {{ "LOCK_DO" | translate }}</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .hint { color: var(--mat-sys-on-surface-variant); margin-top: 0; }
    .full { width: 100%; }
    .error { color: var(--mat-sys-error); margin: 0; }
    .tip { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding: 10px 6px 10px 12px; margin-bottom: 16px;
      border-radius: 12px; background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container);
      font: var(--mat-sys-body-medium); }
    .tip span { flex: 1; min-width: 200px; }
    .tip button { margin-left: auto; }
    ${CODE_STYLE}
  `,
})
export class LockDialogComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly usage = inject(UsageService);
  private readonly ref = inject(MatDialogRef<LockDialogComponent>);
  protected readonly code = signal('');
  protected readonly again = signal('');

  protected toAccess() {
    this.ref.close();
    void this.router.navigateByUrl('/access');
  }

  protected valid() {
    return LOCK_CODE.test(this.code()) && this.again() === this.code();
  }

  protected async lock() {
    if (!this.valid()) {
      return;
    }
    await this.auth.lock(this.code());
    this.usage.act('lock');
    this.ref.close(true);
    if (this.router.url !== '/') {
      void this.router.navigateByUrl('/');
    }
  }
}

// On a locked screen, asks for the lock's code before something the guests should not do on their
// own, like adding a guest (who could then drink on a host's bill). Unlocked: just yes.
export async function lockCodeOk(dialog: MatDialog, auth: AuthService): Promise<boolean> {
  if (!auth.locked()) {
    return true;
  }
  const ref = dialog.open<UnlockDialogComponent, UnlockData, boolean>(UnlockDialogComponent, {width: '400px', maxWidth: '94vw', data: {check: true}});
  return !!(await firstValueFrom(ref.afterClosed()));
}

interface UnlockData {
  // Only check the code, and leave the screen locked.
  check?: boolean;
}

// Asks for the lock's code to open the screen. A forgotten code: log out, and in again with the
// login's own email and password.
@Component({
  selector: 'app-unlock-dialog',
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslatePipe],
  template: `
    <form (ngSubmit)="unlock()">
      <h2 mat-dialog-title>{{ (check ? "LOCK_CODE" : "LOCK_OPEN_TITLE") | translate }}</h2>
      <mat-dialog-content>
        <p class="hint">{{ (check ? "LOCK_CHECK_TEXT" : "LOCK_OPEN_TEXT") | translate }}</p>
        <mat-form-field class="full code">
          <mat-label>{{ "LOCK_CODE" | translate }}</mat-label>
          <input matInput name="code" inputmode="numeric" autocomplete="off" maxlength="8" [(ngModel)]="code" cdkFocusInitial>
        </mat-form-field>
        @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
        @if (!check) {
          <button mat-button type="button" class="forgot" (click)="forgot()">{{ "LOCK_FORGOT" | translate }}</button>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>{{ "CANCEL" | translate }}</button>
        <button mat-flat-button type="submit" [disabled]="busy() || !code()">
          @if (check) { {{ "OK" | translate }} } @else { <mat-icon>lock_open</mat-icon> {{ "LOCK_OPEN" | translate }} }
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .hint { color: var(--mat-sys-on-surface-variant); margin-top: 0; }
    .full { width: 100%; }
    .error { color: var(--mat-sys-error); margin: 0 0 8px; }
    .forgot { margin-left: -12px; }
    ${CODE_STYLE}
  `,
})
export class UnlockDialogComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly usage = inject(UsageService);
  private readonly confirm = inject(Confirm);
  private readonly i18n = inject(TranslateService);
  private readonly ref = inject(MatDialogRef<UnlockDialogComponent>);
  protected readonly check = !!inject<UnlockData | null>(MAT_DIALOG_DATA, {optional: true})?.check;
  protected readonly code = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected async unlock() {
    const wait = this.auth.lockWait();
    if (wait > 0) {
      this.error.set(this.i18n.t('LOCK_WAIT').replace('{s}', String(Math.ceil(wait / 1000))));
      return;
    }
    this.busy.set(true);
    const ok = await this.auth.unlock(this.code(), !this.check);
    this.busy.set(false);
    if (ok) {
      if (!this.check) {
        this.usage.act('unlock');
      }
      this.ref.close(true);
      return;
    }
    this.code.set('');
    const after = this.auth.lockWait();
    this.error.set(after > 0 ? this.i18n.t('LOCK_WAIT').replace('{s}', String(Math.ceil(after / 1000))) : this.i18n.t('LOCK_WRONG'));
  }

  protected async forgot() {
    const ok = await this.confirm.ask({title: this.i18n.t('LOCK_FORGOT'), message: this.i18n.t('LOCK_FORGOT_TEXT'), confirm: this.i18n.t('LOG_OUT')});
    if (ok) {
      this.ref.close();
      await this.auth.logout();
      await this.router.navigate(['login']);
    }
  }
}
