import {Routes} from '@angular/router';
import {adminGuard, authGuard, lockedGuard, manageGuard} from './guards/auth.guard';
import {HomeComponent} from './components/home/home.component';
import {BuyPageComponent} from './components/buy-page/buy-page.component';

// The buy page is what tablets open all day, so it ships in the main bundle; everything else
// loads when first visited.
export const routes: Routes = [
  {path: 'login', canActivate: [lockedGuard], loadComponent: () => import('./components/login/login.component').then(m => m.LoginComponent)},
  {path: 'register', canActivate: [lockedGuard], loadComponent: () => import('./components/register/register.component').then(m => m.RegisterComponent)},
  {path: 'privacy', canActivate: [lockedGuard], loadComponent: () => import('./components/privacy/privacy.component').then(m => m.PrivacyComponent)},
  {path: 'me/:token', canActivate: [lockedGuard], loadComponent: () => import('./components/resident-view/resident-view.component').then(m => m.ResidentViewComponent)},
  // A battle full screen, for a TV at a party: outside the shell, no menu or top bar.
  {path: 'battle/:id', canActivate: [authGuard, lockedGuard], loadComponent: () => import('./components/house-battle/house-scoreboard.component').then(m => m.HouseScoreboardComponent)},
  {path: 'kollegiet/battle/:id', canActivate: [authGuard, lockedGuard], loadComponent: () => import('./components/kollegiet/scoreboard.component').then(m => m.ScoreboardComponent)},
  {
    path: '', component: HomeComponent, canActivate: [authGuard], canActivateChild: [authGuard, lockedGuard],
    children: [
      {path: '', component: BuyPageComponent},
      {path: 'products', canActivate: [manageGuard], loadComponent: () => import('./components/products/products.component').then(m => m.ProductsComponent)},
      {path: 'users', canActivate: [manageGuard], loadComponent: () => import('./components/users/users.component').then(m => m.UsersComponent)},
      {path: 'accounting', canActivate: [manageGuard], loadComponent: () => import('./components/accounting/accounting.component').then(m => m.AccountingComponent)},
      {path: 'access', canActivate: [manageGuard], loadComponent: () => import('./components/access/access.component').then(m => m.AccessComponent)},
      {path: 'food-club', loadComponent: () => import('./components/food-club/food-club.component').then(m => m.FoodClubComponent)},
      {path: 'stats', loadComponent: () => import('./components/stats/stats.component').then(m => m.StatsComponent)},
      {path: 'kollegiet', loadComponent: () => import('./components/kollegiet/kollegiet.component').then(m => m.KollegietComponent)},
      {path: 'aktuelt', loadComponent: () => import('./components/aktuelt/aktuelt.component').then(m => m.AktueltComponent)},
      {path: 'maker', redirectTo: 'aktuelt'},
      {path: 'admin', canActivate: [adminGuard], loadComponent: () => import('./components/admin/admin.component').then(m => m.AdminComponent)},
      {path: 'inbox', canActivate: [adminGuard], loadComponent: () => import('./components/maker-inbox/maker-inbox.component').then(m => m.MakerInboxComponent)},
    ],
  },
  {path: '**', redirectTo: ''},
];
