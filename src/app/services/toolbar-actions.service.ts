import {Injectable, TemplateRef, signal} from '@angular/core';

// A page's own actions in the top app bar (M3: the trailing actions are the page's). The page
// hands over a template of buttons while it is shown, and takes it back when it goes; the
// buttons run in the page's own context. Used by the buy page for Fest and Battle.
@Injectable({providedIn: 'root'})
export class ToolbarActions {
  readonly template = signal<TemplateRef<unknown> | null>(null);
}
