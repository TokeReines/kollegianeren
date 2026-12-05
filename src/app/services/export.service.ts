import {Injectable, inject} from '@angular/core';
import {Bytes, Timestamp, addDoc, doc, limit, orderBy, query, serverTimestamp} from 'firebase/firestore';
import {Observable} from 'rxjs';
import {getDoc} from '../read-meter';
import {AuthService} from './auth.service';
import {kitchenCollection, watchInKitchen} from './kitchen-data';

// One "Hent jeres data": asked for in the app, built on tokeserver from the nightly backup
// (ops/exports.js), and kept in Firestore as a zip in parts/ (the free plan has no Cloud Storage).
export interface KitchenExport {
  id: string;
  status: 'queued' | 'working' | 'ready' | 'failed';
  requestedBy: string;
  requestedAt: Timestamp | null;
  startedAt?: Timestamp;
  doneAt?: Timestamp;
  requestedByEmail?: string | null;
  file?: {name: string, size: number, parts: number};
  counts?: {residents: number, products: number, meals: number, purchases: number};
  // ISO times of the first and last purchase in it.
  purchasesFrom?: string | null;
  purchasesTo?: string | null;
  // Every purchase back to the kitchen's first; false while the backup is still fetching older ones.
  complete?: boolean;
  error?: string;
}

// Shown in Adgang; only the newest five are kept (ops/exports.js).
const SHOWN = 10;

@Injectable({providedIn: 'root'})
export class ExportService {
  private readonly auth = inject(AuthService);

  list(): Observable<KitchenExport[]> {
    return watchInKitchen<KitchenExport>(this.auth.kitchenId$, kid =>
      query(kitchenCollection(kid, 'exports'), orderBy('requestedAt', 'desc'), limit(SHOWN)));
  }

  request(): Promise<unknown> {
    return addDoc(kitchenCollection(this.auth.currentKitchenId, 'exports'),
      {status: 'queued', requestedBy: this.auth.user()?.uid, requestedAt: serverTimestamp()});
  }

  // The zip, put together from its parts: a read per part (900 KB each).
  async file(e: KitchenExport): Promise<Blob> {
    const parts = await Promise.all(Array.from({length: e.file?.parts ?? 0}, (_, i) =>
      getDoc(doc(kitchenCollection(this.auth.currentKitchenId, 'exports'), e.id, 'parts', String(i)))));
    const bytes = parts.map(p => (p.get('data') as Bytes).toUint8Array());
    return new Blob(bytes.map(b => b.slice().buffer), {type: 'application/zip'});
  }
}

// Saves a file from the browser.
export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
