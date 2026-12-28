import { useEffect, useRef } from 'preact/hooks';

interface RefLike<T> {
  current: T | null;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface TrapEntry {
  container: HTMLElement;
  close: () => void;
}

const trapStack: TrapEntry[] = [];

function isolateBackground(container: HTMLElement): HTMLElement[] {
  const isolated: HTMLElement[] = [];
  let child: HTMLElement = container;
  let parent = container.parentElement;
  while (parent) {
    if (parent.tagName !== 'HTML' && parent.tagName !== 'HEAD') {
      for (const sibling of Array.from(parent.children)) {
        if (sibling === child || !(sibling instanceof HTMLElement)) continue;
        const tag = sibling.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'TEMPLATE') {
          continue;
        }
        if (sibling.inert) continue;
        sibling.inert = true;
        isolated.push(sibling);
      }
    }
    child = parent;
    parent = parent.parentElement;
  }
  return isolated;
}

export function useFocusTrap<T extends HTMLElement>(
  containerRef: RefLike<T>,
  active: boolean,
  onEscape?: () => void,
): void {
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const entry: TrapEntry = {
      container,
      close: () => escapeRef.current?.(),
    };
    trapStack.push(entry);
    const isolated = isolateBackground(container);

    const getFocusable = (): HTMLElement[] =>
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => {
          if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') {
            return false;
          }
          if (element.closest('[inert]')) return false;
          if (
            typeof element.checkVisibility === 'function' &&
            !element.checkVisibility()
          ) {
            return false;
          }
          return true;
        },
      );

    const initial =
      container.querySelector<HTMLElement>('[data-autofocus]') ??
      getFocusable()[0] ??
      container;
    initial.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (trapStack[trapStack.length - 1] !== entry) return;
      if (event.key === 'Escape') {
        if (escapeRef.current) {
          event.preventDefault();
          event.stopPropagation();
          escapeRef.current();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = focusable[0] as HTMLElement;
      const last = focusable[focusable.length - 1] as HTMLElement;
      const activeElement =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (event.shiftKey) {
        if (!activeElement || activeElement === first || !container.contains(activeElement)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!activeElement || activeElement === last || !container.contains(activeElement)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const index = trapStack.indexOf(entry);
      if (index >= 0) trapStack.splice(index, 1);
      for (const element of isolated.reverse()) {
        if (element.isConnected) element.inert = false;
      }
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [active, containerRef]);
}
