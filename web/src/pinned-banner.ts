// SPDX-License-Identifier: GPL-3.0-only
// A banner pinned at the top of the window (D-1503): the factory sounds' offer when a connected FM-1 has older ones
// ("Newer factory sounds (27 → 28)" with Update / Not now). Unlike a toast (toast.ts: one at a time, the next replaces
// it, gone after a few seconds) nothing else writes to it and it has no timer: it stays until the user chooses. Its action
// leaves it up, so the caller can show the install's progress and result in it (say), closed with its Close button.

export class PinnedBanner {
  readonly el: HTMLElement;
  private readonly msg: HTMLElement;
  private readonly act: HTMLButtonElement;
  private readonly later: HTMLButtonElement;
  private run: (() => void) | null = null;

  constructor(root: HTMLElement = document.body) {
    this.el = document.createElement('div');
    this.el.className = 'pinned-banner';
    this.el.setAttribute('role', 'alert');
    this.el.hidden = true;
    this.msg = document.createElement('span');
    this.act = document.createElement('button');
    this.act.type = 'button';
    this.act.className = 'primary';
    this.act.onclick = () => {
      const run = this.run;
      this.run = null;
      if (run) run();
      else this.hide();
    };
    this.later = document.createElement('button');
    this.later.type = 'button';
    this.later.textContent = 'Not now';
    this.later.onclick = () => this.hide();
    this.el.append(this.msg, this.act, this.later);
    root.append(this.el);
  }

  get shown(): boolean { return !this.el.hidden; }
  get text(): string { return this.msg.textContent ?? ''; }

  /** `text` with `action` and Not now; `action` runs `run` and leaves the banner up (say then shows how it went) */
  offer(text: string, action: string, run: () => void): void {
    this.run = run;
    this.show(text, action, true);
  }

  /** `text` alone while something runs (`done` false: no buttons), or its result with a Close button */
  say(text: string, done: boolean): void {
    this.run = null;
    this.show(text, done ? 'Close' : null, false);
  }

  hide(): void {
    this.run = null;
    this.el.hidden = true;
  }

  private show(text: string, action: string | null, later: boolean): void {
    this.msg.textContent = text;
    this.act.textContent = action ?? '';
    this.act.hidden = !action;
    this.later.hidden = !later;
    this.el.hidden = false;
  }
}
