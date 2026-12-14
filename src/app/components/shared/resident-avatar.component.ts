import {Component, computed, effect, input, signal} from '@angular/core';
import {clUrl} from '../../services/cloudinary.service';

// "Anna Hansen" -> "AH", "Beboer 230" -> "B2".
// The first letter or digit of the first and the last word: "<b>Emil</b> 🍺" is "B", not half an emoji.
export function initials(name: string): string {
  const firsts = String(name ?? '').trim().split(/\s+/).map(w => w.match(/[\p{L}\p{N}]/u)?.[0]).filter((c): c is string => !!c);
  if (!firsts.length) {
    return '?';
  }
  return (firsts[0] + (firsts.length > 1 ? firsts[firsts.length - 1] : '')).toUpperCase();
}

// A stable colour tone (0-2) per name, so the same resident always gets the same colour.
export function tone(name: string): number {
  let h = 0;
  for (const c of String(name || '')) {
    h = (h * 31 + c.charCodeAt(0)) >>> 0;
  }
  return h % 3;
}

// The pastel behind a drawn avatar, picked from its seed: light, so the black line drawing reads in
// both themes.
export const AVATAR_BACKGROUNDS = ['b6e3f4', 'c0aede', 'd1d4f9', 'ffd5dc', 'ffdfbf', 'c1f0c1'];

export function avatarBackground(seed: string): string {
  let h = 0;
  for (const c of String(seed || '')) {
    h = (h * 31 + c.charCodeAt(0)) >>> 0;
  }
  return AVATAR_BACKGROUNDS[h % AVATAR_BACKGROUNDS.length];
}

// Drawn avatars (DiceBear "Notionists", CC0, by Zoish), one per seed: the resident's id, so the same
// resident always has the same face and nobody's is guessed from their name. Drawn in the browser;
// the drawing code loads the first time one is needed, not with the app. Kept for the session.
const drawn = new Map<string, string>();
const drawing = new Map<string, Promise<string>>();

function draw(seed: string): Promise<string> {
  let p = drawing.get(seed);
  if (!p) {
    p = Promise.all([import('@dicebear/core'), import('@dicebear/notionists')])
      .then(([{createAvatar}, notionists]) => createAvatar(notionists, {seed, radius: 50, backgroundColor: [avatarBackground(seed)]}).toDataUri())
      .then(uri => {
        drawn.set(seed, uri);
        return uri;
      });
    p.catch(() => drawing.delete(seed));
    drawing.set(seed, p);
  }
  return p;
}

// A resident's photo in a circle; without one a drawn avatar (initials while it is drawn, or if it
// cannot be), on a colour picked from their name.
@Component({
  selector: 'app-resident-avatar',
  template: `
    @if (src()) {
      <img [src]="src()" alt="" loading="lazy">
    } @else if (face()) {
      <img [src]="face()" alt="">
    } @else {
      <span aria-hidden="true">{{ letters() }}</span>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      justify-content: center;
      width: var(--size);
      height: var(--size);
      border-radius: 50%;
      overflow: hidden;
      font: var(--mat-sys-title-medium);
      font-weight: 700;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    :host([data-tone="1"]) {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    :host([data-tone="2"]) {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  `,
  host: {'[style.--size.px]': 'size()', '[attr.data-tone]': 'src() || face() ? null : colour()'},
})
export class ResidentAvatarComponent {
  readonly resident = input.required<{name: string, id?: string, image?: string, clId?: string}>();
  readonly size = input(48);
  // What picks the drawn face: the resident's id by default, the name for one without (a guest).
  readonly seed = input<string>();
  private readonly seedValue = computed(() => this.seed() || this.resident().id || this.resident().name || '?');
  protected readonly face = signal<string | null>(null);

  constructor() {
    effect(() => {
      const seed = this.seedValue();
      if (this.src()) {
        return;
      }
      this.face.set(drawn.get(seed) ?? null);
      if (!drawn.has(seed)) {
        draw(seed).then(uri => this.seedValue() === seed && this.face.set(uri), () => undefined);
      }
    });
  }
  protected readonly src = computed(() => {
    const {clId, image} = this.resident();
    const px = this.size() * 2;
    return clId ? clUrl(clId, `c_fill,g_face,q_60,w_${px},h_${px},r_max`) : image || '';
  });
  protected readonly letters = computed(() => initials(this.resident().name));
  protected readonly colour = computed(() => tone(this.resident().name));
}
