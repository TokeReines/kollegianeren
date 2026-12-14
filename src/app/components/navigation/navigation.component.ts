import {Component, computed, inject} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {RouterLink, RouterLinkActive, RouterOutlet} from '@angular/router';
import {map} from 'rxjs';
import {MatBadgeModule} from '@angular/material/badge';
import {MatIconModule} from '@angular/material/icon';
import {MatListModule} from '@angular/material/list';
import {MatSidenavModule} from '@angular/material/sidenav';
import {AuthService} from '../../services/auth.service';
import {MakerService} from '../../services/maker.service';
import {NoticeService} from '../../services/notice.service';
import {SidenavService} from '../../services/sidenav.service';
import {TranslatePipe} from '../../translate.pipe';

interface NavItem {
  path: string;
  icon: string;
  label: string;
  exact?: boolean;
  badge?: number;
  // Greyed out and not a link: the screen is locked to buying.
  locked?: boolean;
}

// Phones get the menu as a slide-over; wider screens a Material 3 navigation rail.
@Component({
  selector: 'app-navigation',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, MatBadgeModule, MatIconModule, MatListModule, MatSidenavModule, TranslatePipe],
  templateUrl: './navigation.component.html',
  styleUrl: './navigation.component.scss',
})
export class NavigationComponent {
  private readonly auth = inject(AuthService);
  private readonly maker = inject(MakerService);
  private readonly notices = inject(NoticeService);
  protected readonly sidenav = inject(SidenavService);

  private readonly kitchenUnread = toSignal(this.maker.unreadForKitchen(), {initialValue: 0});
  private readonly makerUnread = toSignal(this.maker.inbox().pipe(map(threads => threads.reduce((n, t) => n + t.unread, 0))), {initialValue: 0});

  // One list for both layouts. Tablets only buy, so the management pages are hidden from them
  // (the guards and rules enforce it regardless).
  protected readonly items = computed<NavItem[]>(() => {
    const manage = this.auth.canManage();
    const items: NavItem[] = [
      {path: '/', icon: 'sports_bar', label: 'MENU_BEERSYSTEM', exact: true},
      ...(manage ? [{path: '/products', icon: 'inventory_2', label: 'MENU_PRODUCTS'}] : []),
      {path: '/food-club', icon: 'restaurant', label: 'MENU_FOOD_CLUB'},
      ...(manage ? [{path: '/users', icon: 'people', label: 'MENU_RESIDENTS'}] : []),
      {path: '/kollegiet', icon: 'groups', label: 'MENU_KOLLEGIET', badge: this.notices.kollegietBadge()},
      ...(manage ? [{path: '/accounting', icon: 'receipt_long', label: 'MENU_ACCOUNTING'}] : []),
      {path: '/stats', icon: 'insights', label: 'MENU_STATS'},
      {path: '/aktuelt', icon: 'campaign', label: 'MENU_AKTUELT', badge: this.kitchenUnread()},
      ...(manage ? [{path: '/access', icon: 'key', label: 'MENU_ACCESS'}] : []),
      ...(this.maker.isAdmin() ? [
        {path: '/inbox', icon: 'inbox', label: 'MENU_INBOX', badge: this.makerUnread()},
        {path: '/admin', icon: 'admin_panel_settings', label: 'MENU_ADMIN'},
      ] : []),
    ];
    // Locked to buying ("Lås til køb"): the buy page only; the rest is there, greyed out, so the
    // screen still looks like the kitchen's, but goes nowhere (lockedGuard stops typed links too).
    return this.auth.locked() ? items.map(i => i.path === '/' ? i : {...i, badge: 0, locked: true}) : items;
  });

  protected openedChange(open: boolean) {
    if (this.sidenav.narrow()) {
      this.sidenav.phoneMenuOpen.set(open);
    }
  }
}
