import {Component, inject, signal} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {FormsModule} from '@angular/forms';
import {Router} from '@angular/router';
import {map} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatIconModule} from '@angular/material/icon';
import {MatInputModule} from '@angular/material/input';
import {authErrorKey} from '../../interfaces/errors';
import {AuthService} from '../../services/auth.service';
import {UsageService} from '../../services/usage.service';
import {TranslatePipe} from '../../translate.pipe';

// Firebase's answers to a wrong password, which get their own text.
const WRONG_PASSWORD = ['auth/invalid-credential', 'auth/wrong-password'];

// Locks the screen to buying and leaves any management page for the buy page.
export function lockToBuying(auth: AuthService, router: Router) {
  auth.lock();
  if (router.url !== '/') {
    void router.navigateByUrl('/');
  }
}

// Asks for the login's password to open a screen locked to buying.
@Component({
  selector: 'app-unlock-dialog',
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslatePipe],
  template: `
    <form (ngSubmit)="unlock()">
      <h2 mat-dialog-title>{{ "LOCK_OPEN_TITLE" | translate }}</h2>
      <mat-dialog-content>
        <p class="hint">{{ "LOCK_OPEN_TEXT" | translate }}</p>
        <!-- For password managers: which login the password is for. -->
        <input type="email" name="username" autocomplete="username" [value]="email()" hidden>
        <mat-form-field class="full">
          <mat-label>{{ "PASSWORD" | translate }}</mat-label>
          <input matInput type="password" name="password" autocomplete="current-password" [(ngModel)]="password" cdkFocusInitial required>
        </mat-form-field>
        @if (error()) { <p class="error" role="alert">{{ error() | translate }}</p> }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>{{ "CANCEL" | translate }}</button>
        <button mat-flat-button type="submit" [disabled]="busy() || !password()"><mat-icon>lock_open</mat-icon> {{ "LOCK_OPEN" | translate }}</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .hint { color: var(--mat-sys-on-surface-variant); margin-top: 0; }
    .full { width: 100%; }
    .error { color: var(--mat-sys-error); margin: 0; }
  `,
})
export class UnlockDialogComponent {
  private readonly auth = inject(AuthService);
  private readonly ref = inject(MatDialogRef<UnlockDialogComponent>);
  private readonly usage = inject(UsageService);
  protected readonly email = toSignal(this.auth.user$.pipe(map(u => u?.email ?? '')), {initialValue: ''});
  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected async unlock() {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.unlock(this.password());
      this.usage.act('unlock');
      this.ref.close(true);
    } catch (e) {
      const code = (e as {code?: string})?.code ?? '';
      this.error.set(WRONG_PASSWORD.includes(code) ? 'HANDOVER_WRONG_PASSWORD' : authErrorKey(e));
      this.password.set('');
    } finally {
      this.busy.set(false);
    }
  }
}
