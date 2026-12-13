// Types of open-page.mjs.

export interface OpenPageOptions {
  /** Opens the page; false when nothing could. */
  open?: (page: string) => boolean;
  /** Removes the page's folder once its code is dead. */
  forget?: (dir: string) => void;
}
export function openPage(address: string, dir: string, options?: OpenPageOptions): { page: string; opened: boolean };
