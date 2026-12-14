import {inject} from '@angular/core';
import {CanActivateFn, Router} from '@angular/router';
import {combineLatest, map, take} from 'rxjs';
import {AuthService} from '../services/auth.service';
import {MakerService} from '../services/maker.service';

// Signed in with a kitchen login (the anonymous sessions of resident links do not count).
export const authGuard: CanActivateFn = () => {
  const router = inject(Router);
  return inject(AuthService).user$.pipe(
    take(1),
    map(user => user && !user.isAnonymous ? true : router.createUrlTree(['/login'])),
  );
};

// Management pages; a tablet login, one with no kitchen (the maker's), or a screen locked to buying
// is sent to the buy page. The rules enforce the first two regardless.
export const manageGuard: CanActivateFn = () => {
  const router = inject(Router);
  const auth = inject(AuthService);
  return combineLatest([auth.kitchen$, auth.locked$]).pipe(
    take(1),
    map(([m, locked]) => m && m.role !== 'tablet' && !locked ? true : router.createUrlTree(['/'])),
  );
};

// A screen locked to buying ("Lås til køb", AuthService.locked) reaches the buy page and nothing
// else, typed address or not.
export const lockedGuard: CanActivateFn = (_route, state) => {
  const router = inject(Router);
  const path = state.url.split(/[?#]/)[0];
  return path === '/' || path === '' ? true : inject(AuthService).locked$.pipe(
    take(1),
    map(locked => locked ? router.createUrlTree(['/']) : true),
  );
};

// The maker's admin page. The rules keep its data to admins regardless.
export const adminGuard: CanActivateFn = () => {
  const router = inject(Router);
  return inject(MakerService).isAdmin$.pipe(
    take(1),
    map(admin => admin ? true : router.createUrlTree(['/'])),
  );
};
