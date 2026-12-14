// The browser tab says where you are ("צוערים · CodeKod"), with the unread count
// in front - so a row of open tabs, or the history list, can be told apart.

import { useEffect } from 'react';

const APP = 'CodeKod';
let page: string | null = null;
let count = 0;

function apply() {
  const base = page ? `${page} · ${APP}` : APP;
  document.title = count > 0 ? `(${count > 99 ? '99+' : count}) ${base}` : base;
}

export function setTitleCount(n: number) {
  count = n;
  apply();
}

export function usePageTitle(t: string | null | undefined) {
  useEffect(() => {
    if (!t) return;
    page = t;
    apply();
    return () => {
      if (page === t) {
        page = null;
        apply();
      }
    };
  }, [t]);
}
