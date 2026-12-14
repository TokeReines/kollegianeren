import {Component, DestroyRef, TemplateRef, computed, effect, inject, signal, untracked, viewChild} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {DatePipe, DecimalPipe} from '@angular/common';
import {map} from 'rxjs';
import {RouterLink} from '@angular/router';
import {MatBadgeModule} from '@angular/material/badge';
import {MatBottomSheet} from '@angular/material/bottom-sheet';
import {MatDialog} from '@angular/material/dialog';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {Product, fitsStock, isLowStock, stockLeft} from '../../interfaces/product';
import {GuestBuyer, PARTY_GUESTS_MAX, Party, PartyGuest, guestKey} from '../../interfaces/party';
import {User, byRoom} from '../../interfaces/user';
import {ProductService} from '../../services/product.service';
import {PurchaseService} from '../../services/purchase.service';
import {UserService} from '../../services/user.service';
import {Notify} from '../../services/notify.service';
import {TranslateService} from '../../services/translate.service';
import {TranslatePipe} from '../../translate.pipe';
import {ProductPictureComponent} from '../shared/product-picture.component';
import {ResidentAvatarComponent} from '../shared/resident-avatar.component';
import {HistoryBottomSheetComponent} from './history-bottom-sheet/history-bottom-sheet.component';
import {describeSale, productOrder} from './basket';
import {KEvent, isInvited, isLiveNow} from '../../interfaces/kollegiet';
import {AuthService} from '../../services/auth.service';
import {KollegietService} from '../../services/kollegiet.service';
import {LeagueService} from '../../services/league.service';
import {BattleTickerComponent} from '../kollegiet/battle-ticker.component';
import {HouseTickerComponent} from '../house-battle/house-ticker.component';
import {PartyStripComponent} from '../party/party-strip.component';
import {HouseBattleService} from '../../services/house-battle.service';
import {PartyService} from '../../services/party.service';
import {ToolbarActions} from '../../services/toolbar-actions.service';
import {KitchenChipComponent} from '../kollegiet/kitchen-chip.component';
import {WhoIsComingComponent} from '../kollegiet/who-is-coming.component';

// Someone chosen to buy: a resident, or a guest at a party that is on.
interface Buyer {
  id: string;
  name: string;
  user?: User;
  // A guest buys on their host's bill.
  guest?: {guest: GuestBuyer, host: User};
}

// How long the confirmation of a purchase stays in the bar.
const CONFIRM_MS = 4000;
// A half-made choice is cleared after this long without a tap, so the next one at the fridge
// does not take over someone else's product or residents.
const IDLE_MS = 60_000;

// The tablet's screen: tap a product (again for more), tap one or more residents, buy. Every
// chosen resident gets that many. Tapping another product switches to it; right-click or
// long-press takes one off. A wrong purchase is taken back under "Seneste køb".
@Component({
  selector: 'app-buy-page',
  imports: [DatePipe, DecimalPipe, MatBadgeModule, MatButtonModule, MatIconModule, TranslatePipe, ProductPictureComponent, ResidentAvatarComponent,
    BattleTickerComponent, HouseTickerComponent, KitchenChipComponent, PartyStripComponent, RouterLink, WhoIsComingComponent],
  templateUrl: './buy-page.component.html',
  styleUrl: './buy-page.component.scss',
  // Any touch (a tap, or scrolling to find oneself) counts as still being here.
  host: {'(pointerdown)': 'restartIdle()'},
})
export class BuyPageComponent {
  private readonly purchaseService = inject(PurchaseService);
  private readonly notify = inject(Notify);
  private readonly i18n = inject(TranslateService);
  private readonly bottomSheet = inject(MatBottomSheet);
  private readonly dialog = inject(MatDialog);

  private readonly allProducts = toSignal(inject(ProductService).listActive(), {initialValue: []});
  // Most bought first. The order is fixed when the page opens (and when products are added or
  // removed), so tiles do not jump around while people are tapping.
  private readonly productIds = computed(() => this.allProducts().map(p => p.id).sort().join());
  private readonly order = computed(() => {
    this.productIds();
    return untracked(() => productOrder(this.allProducts()));
  });
  protected readonly products = computed(() => {
    const byId = new Map(this.allProducts().map(p => [p.id, p]));
    return this.order().map(id => byId.get(id)).filter((p): p is Product => !!p);
  });
  protected readonly residents = toSignal(inject(UserService).listActive().pipe(map(list => list.sort(byRoom))), {initialValue: []});

  private readonly productId = signal<string | null>(null);
  protected readonly amount = signal(0);
  // In the order they were tapped, which is the order they are named in afterwards.
  private readonly buyerIds = signal<string[]>([]);
  protected readonly product = computed(() => this.allProducts().find(p => p.id === this.productId()) ?? null);
  // Guests at the parties that are on (interfaces/party.ts): above the residents, while it lasts.
  private readonly party = inject(PartyService);
  protected readonly liveParties = this.party.live;
  // Each with their host, whose bill they buy on; a guest whose host has moved out is not shown.
  protected readonly guests = computed(() => this.party.guests().flatMap(g => {
    const host = this.residents().find(u => u.id === g.hostId);
    return host ? [{...g, host, key: guestKey(g.partyId, g.guestId)}] : [];
  }));
  protected readonly buyers = computed(() => this.buyerIds().map((id): Buyer | null => {
    const user = this.residents().find(u => u.id === id);
    const guest = user ? undefined : this.guests().find(g => g.key === id);
    return user ? {id, name: user.name, user} : guest ? {id, name: guest.name, guest: {guest, host: guest.host}} : null;
  }).filter((b): b is Buyer => !!b));
  protected readonly perPerson = computed(() => (this.product()?.price ?? 0) * this.amount());
  protected readonly withGuests = computed(() => this.buyers().some(b => b.guest));

  // A short confirmation of the last purchase.
  protected readonly confirmation = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  // Battles the kitchen is in right now (Kollegiet): one strip above the grid, for the one that
  // ends first, and a link to the rest. Only to look at: gym taps are on the Battles tab.
  private readonly league = inject(LeagueService);
  private readonly house = inject(HouseBattleService);
  protected readonly liveBattles = this.league.myLive;
  // Live calls ("Kom over nu", Kollegiet): other kitchens' to this one, and this kitchen's own.
  // The events listener is already open for the strip and the bell.
  private readonly kollegiet = inject(KollegietService);
  private readonly auth = inject(AuthService);
  // Locked to buying ("Lås til køb"): buying, and taking back the last minute's purchases, is all.
  protected readonly locked = this.auth.locked;
  private readonly allEvents = toSignal(this.kollegiet.noticeEvents$, {initialValue: []});
  protected readonly me = computed(() => this.auth.membership()?.kitchenId ?? '');
  // The time itself too, not only the app's minute clock: an ended call goes at once.
  private readonly liveNow = computed(() => this.allEvents().filter(e => isLiveNow(e, Math.max(this.league.now(), Date.now()))));
  // One bar, however many calls: the newest one not said no to, and how many more there are.
  private readonly liveCalls = computed(() => this.liveNow()
    .filter(e => isInvited(e, this.me()) && e.rsvp?.[this.me()] !== 'no')
    .sort((a, b) => b.startsAt.toMillis() - a.startsAt.toMillis()));
  protected readonly liveCall = computed(() => this.liveCalls()[0] ?? null);
  protected readonly moreCalls = computed(() => Math.max(0, this.liveCalls().length - 1));
  protected readonly myLiveCall = computed(() => this.liveNow().find(e => e.kitchenId === this.me()) ?? null);

  // "Ikke nu": answers no, so the bar goes and the party sees it.
  protected notNow(e: KEvent) {
    this.kollegiet.rsvp(e, 'no').catch(this.notify.error);
  }

  protected come(e: KEvent) {
    this.kollegiet.rsvp(e, e.rsvp?.[this.me()] === 'yes' ? null : 'yes').catch(this.notify.error);
  }

  // Battles inside the kitchen that are on: a strip each, at most two.
  protected readonly houseBattles = computed(() => [...this.house.live()].sort((a, b) => a.to.toMillis() - b.to.toMillis()).slice(0, 2));
  protected readonly featuredBattle = computed(() =>
    [...this.liveBattles()].sort((a, b) => a.to.toMillis() - b.to.toMillis())[0] ?? null);


  // Fest and Battle are for the whole page, so they go in the top app bar while it is shown.
  private readonly toolbarActions = viewChild.required<TemplateRef<unknown>>('toolbarActions');

  constructor() {
    const actions = inject(ToolbarActions).template;
    effect(() => actions.set(this.toolbarActions()));
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      clearTimeout(this.idleTimer);
      actions.set(null);
    });
    // Every change to the choice (from a tap or the keyboard) starts the wait over.
    effect(() => {
      this.productId();
      this.amount();
      this.buyerIds();
      untracked(() => this.restartIdle());
    });
    // A live achievement claimed by this tablet: say it.
    effect(() => {
      const earned = this.league.justEarned();
      if (earned) {
        untracked(() => this.notify.info(`${this.i18n.t('KOL_ACH_ICON_' + earned.code)} ${this.i18n.t('KOL_ACH_UNLOCKED')}: ${this.i18n.t('KOL_ACH_' + earned.code)}`, 6000));
      }
    });
  }

  // A tile with tracked stock says how many are left once it runs low (as "Snart udsolgt" under
  // Products), and "Udsolgt" at 0. Plenty left is not news to anyone at the fridge.
  protected readonly stockLeft = stockLeft;
  protected readonly isLowStock = isLowStock;

  protected amountOf(product: Product): number {
    return product.id === this.productId() ? this.amount() : 0;
  }

  protected isBuyer(id: string) {
    return this.buyerIds().includes(id);
  }

  // "på 217's regning": whose bill a guest buys on.
  protected onBill(room: string): string {
    return this.i18n.t('PARTY_ON_BILL').replace('{room}', room);
  }

  // The room of the resident who brought the guest, and pays: under "Gæster", that says whose guest it is.
  protected hostRoom(guest: GuestBuyer): string {
    return this.residents().find(u => u.id === guest.hostId)?.room ?? '';
  }

  // Another product starts over at one, as before.
  protected addOne(product: Product) {
    const same = product.id === this.productId();
    // Not beyond what is left (every buyer takes the whole amount). Checked before switching, so a
    // product that does not fit leaves the basket as it was.
    if (!fitsStock(product, (same ? this.amount() : 0) + 1, this.buyerIds().length)) {
      this.notify.info(this.onlyLeft(product));
      return;
    }
    if (!same) {
      this.productId.set(product.id);
      this.amount.set(0);
    }
    this.amount.update(n => n + 1);
  }

  protected takeOne(product: Product, event?: Event) {
    event?.preventDefault();
    if (product.id !== this.productId()) {
      return;
    }
    this.amount.update(n => n - 1);
    if (this.amount() <= 0) {
      this.productId.set(null);
    }
  }

  // A resident's id, or a guest's key.
  protected toggleBuyer(id: string, event: Event) {
    event.preventDefault();
    // One more buyer takes the amount once more: there may not be enough for them all.
    const product = this.product();
    if (product && !this.isBuyer(id) && !fitsStock(product, this.amount(), this.buyerIds().length + 1)) {
      this.notify.info(this.onlyLeft(product));
      return;
    }
    this.buyerIds.update(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
  }

  protected restartIdle() {
    clearTimeout(this.idleTimer);
    if (this.productId() !== null || this.buyerIds().length) {
      this.idleTimer = setTimeout(() => this.clear(), IDLE_MS);
    }
  }

  protected clear() {
    this.productId.set(null);
    this.amount.set(0);
    this.buyerIds.set([]);
  }

  protected buy() {
    const product = this.product(), buyers = this.buyers(), amount = this.amount();
    if (!product || !buyers.length || amount < 1) {
      return;
    }
    // Sold meanwhile, on another tablet or by a correction under Products.
    if (!fitsStock(product, amount, buyers.length)) {
      this.notify.info(this.onlyLeft(product));
      return;
    }
    this.purchaseService.sell(product, amount, buyers.flatMap(b => b.user ?? []), buyers.flatMap(b => b.guest ?? [])).catch(this.notify.error);
    const t = (k: string) => this.i18n.t(k);
    this.confirm(describeSale(buyers.map(u => u.name), [[amount, product.name]],
      {and: t('BEERSYSTEM_AND'), bought: t('BEERSYSTEM_BOUGHT'), each: t('BUY_EACH')}));
    this.clear();
  }

  protected openHistory() {
    this.bottomSheet.open(HistoryBottomSheetComponent);
  }

  // The kitchen's own battles: start one, sign up, the big screen. Loaded when first opened, so
  // the buy page stays light.
  protected async openBattles() {
    if (this.locked()) {
      return;
    }
    const {HouseBattlesPanelComponent} = await import('../house-battle/house-battles-panel.component');
    this.dialog.open(HouseBattlesPanelComponent, {width: '560px', maxWidth: '96vw', autoFocus: 'dialog'});
  }

  // The kitchen's parties with guests: make one, add guests, see who owes their host afterwards.
  protected async openParties() {
    if (this.locked()) {
      return;
    }
    const {PartyPanelComponent} = await import('../party/party-panel.component');
    this.dialog.open(PartyPanelComponent, {width: '640px', maxWidth: '96vw', autoFocus: 'dialog'});
  }

  // "Tilføj gæst" on a party's strip: someone just turned up, so straight to their name. Not on a
  // screen locked to buying: a made-up guest would drink on a host's bill.
  protected async addGuest(party: Party) {
    if (Object.keys(party.guests ?? {}).length >= PARTY_GUESTS_MAX || this.locked()) {
      return;
    }
    const {GuestDialogComponent} = await import('../party/party-dialogs');
    this.dialog.open(GuestDialogComponent, {width: '520px', maxWidth: '94vw', data: party})
      .afterClosed().subscribe((guest?: PartyGuest) => guest && this.party.addGuest(party, guest).catch(this.notify.error));
  }

  private onlyLeft(product: Product): string {
    return this.i18n.t('BUY_ONLY_LEFT').replace('{n}', String(stockLeft(product) ?? 0)).replace('{name}', product.name);
  }

  private confirm(text: string) {
    clearTimeout(this.timer);
    this.confirmation.set(text);
    this.timer = setTimeout(() => this.confirmation.set(''), CONFIRM_MS);
  }
}
