// Whether the device is locked to buying for the signed-in login ("Lås til køb", AuthService.lock):
// the lock belongs to the login that set it, so another login on the device is not locked by it.
export function lockedFor(stored: string | null, uid: string | null | undefined): boolean {
  return !!stored && !!uid && stored === uid;
}
