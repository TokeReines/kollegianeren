import {Injectable, inject} from '@angular/core';
import {addDoc, deleteDoc, doc, query, setDoc, updateDoc, where} from 'firebase/firestore';
import {Observable} from 'rxjs';
import {User, UserFields} from '../interfaces/user';
import {AuthService} from './auth.service';
import {kitchenCollection, watchInKitchen} from './kitchen-data';
import {UsageService} from './usage.service';

// Residents of the signed-in kitchen (the `users` collection).
@Injectable({providedIn: 'root'})
export class UserService {
  private readonly usage = inject(UsageService);
  private readonly auth = inject(AuthService);

  private users() {
    return kitchenCollection(this.auth.currentKitchenId, 'users');
  }

  list(): Observable<User[]> {
    return watchInKitchen<User>(this.auth.kitchenId$, kid => kitchenCollection(kid, 'users'));
  }

  // Only the residents the buy page shows: moved-out residents stay in the list for accounting.
  listActive(): Observable<User[]> {
    return watchInKitchen<User>(this.auth.kitchenId$, kid => query(kitchenCollection(kid, 'users'), where('active', '==', true)));
  }

  // An id for a resident not saved yet: the new-resident dialog draws its face from it (seed), and
  // add() saves under it, so the face does not change once saved.
  newId(): string {
    return doc(this.users()).id;
  }

  add(user: UserFields & {id?: string}) {
    this.usage.act('resident-add');
    const {id, ...fields} = user;
    const data = {...fields, kitchen: this.auth.currentKitchenId};
    return id ? setDoc(doc(this.users(), id), data) : addDoc(this.users(), data);
  }

  update(user: User, fields: Partial<UserFields>) {
    this.usage.act('resident-edit');
    return updateDoc(doc(this.users(), user.id), fields);
  }

  delete(user: User) {
    this.usage.act('resident-delete');
    return deleteDoc(doc(this.users(), user.id));
  }
}
