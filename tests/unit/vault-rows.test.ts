import { afterEach, expect, it, vi } from 'vitest';
import type { ConfiguredLink } from '../../src/lib/types';
import { renderVaultRows } from '../../src/features/vault/vault-rows';

class MockEl extends EventTarget {
  tagName: string;
  className = '';
  id = '';
  textContent = '';
  type = '';
  value = '';
  name = '';
  htmlFor = '';
  maxLength = 0;
  checked = false;
  hidden = false;
  scrollTop = 0;
  parentElement: MockEl | null = null;
  children: MockEl[] = [];
  dataset: Record<string, string> = {};
  private attrs = new Map<string, string>();
  private doc: MockDoc;

  constructor(tag: string, doc: MockDoc) {
    super();
    this.tagName = tag.toUpperCase();
    this.doc = doc;
  }

  classList = {
    contains: (c: string) => this.className.split(/\s+/).includes(c),
    add: (c: string) => { if (!this.classList.contains(c)) this.className = `${this.className} ${c}`.trim(); },
    remove: (c: string) => { this.className = this.className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
    toggle: (c: string) => {
      if (this.classList.contains(c)) { this.classList.remove(c); return false; }
      this.classList.add(c); return true;
    },
  };

  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  removeAttribute(k: string) { this.attrs.delete(k); }
  hasAttribute(k: string) { return this.attrs.has(k); }
  toggleAttribute(k: string, force?: boolean) {
    const next = force ?? !this.attrs.has(k);
    if (next) this.attrs.set(k, ''); else this.attrs.delete(k);
    return next;
  }

  append(...nodes: MockEl[]) {
    for (const n of nodes) {
      n.remove();
      n.parentElement = this;
      this.children.push(n);
    }
  }

  insertBefore(node: MockEl, ref: MockEl | null) {
    if (this.doc.activeElement && node.contains(this.doc.activeElement)) this.doc.activeElement = null;
    node.remove();
    node.parentElement = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx < 0) this.children.push(node);
    else this.children.splice(idx, 0, node);
  }

  remove() {
    if (!this.parentElement) return;
    const i = this.parentElement.children.indexOf(this);
    if (i >= 0) this.parentElement.children.splice(i, 1);
    this.parentElement = null;
  }

  contains(target: unknown): boolean {
    let cur = target as MockEl | null;
    while (cur) { if (cur === this) return true; cur = cur.parentElement; }
    return false;
  }

  closest(sel: string): MockEl | null {
    let cur: MockEl | null = this;
    while (cur) { if (cur.matches(sel)) return cur; cur = cur.parentElement; }
    return null;
  }

  focus() { this.doc.activeElement = this; }

  matches(sel: string): boolean {
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    const parts = sel.match(/(\.[a-zA-Z0-9_-]+|\[[^\]]+\]|^[a-zA-Z0-9_-]+)/g) ?? [];
    return parts.every((p) => {
      if (p.startsWith('.')) return this.classList.contains(p.slice(1));
      if (p.startsWith('[')) {
        const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(p);
        if (!m) return false;
        const [, k, v] = m;
        const actual = k.startsWith('data-') ? this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] : this.getAttribute(k);
        return v === undefined ? actual !== undefined && actual !== null : actual === v;
      }
      return this.tagName === p.toUpperCase();
    });
  }

  querySelectorAll(sel: string): MockEl[] {
    const out: MockEl[] = [];
    const walk = (n: MockEl) => {
      for (const c of n.children) {
        if (c.matches(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(sel: string): MockEl | null { return this.querySelectorAll(sel)[0] ?? null; }
}

class MockDoc extends EventTarget {
  activeElement: MockEl | null = null;
  documentElement = { dataset: {}, hasAttribute: () => false };
  createElement(tag: string) { return new MockEl(tag, this); }
  createElementNS(_ns: string, tag: string) { return new MockEl(tag, this); }
}

const sampleLinks = (): ConfiguredLink[] => [
  { id: 'card-a', group: 'message', title: 'Discord', subtitle: '@ta13', url: 'https://discord.com', visible: true, order: 0 },
  { id: 'card-b', group: 'message', title: 'Email', subtitle: 'hi@ta13.online', url: 'mailto:hi@ta13.online', visible: true, order: 1 },
  { id: 'card-c', group: 'follow', title: 'GitHub', subtitle: '@tarek', url: 'https://github.com', visible: true, order: 2 },
];

afterEach(() => { vi.unstubAllGlobals(); });

function mount() {
  const doc = new MockDoc();
  vi.stubGlobal('document', doc);
  const drawer = doc.createElement('div');
  drawer.id = 'adminVault';
  drawer.scrollTop = 180;
  const container = doc.createElement('div');
  drawer.append(container);

  let links = sampleLinks();
  const ac = new AbortController();
  const render = () => renderVaultRows(container as unknown as HTMLElement, {
    getLinks: () => links,
    commitLinks: (next) => { links = next; render(); },
  }, ac.signal);

  render();
  return { doc, drawer, container, getLinks: () => links };
}

it('preserves open editor, unsaved draft, focus, and scroll on visibility toggle', () => {
  const { doc, drawer, container } = mount();
  const rowA = container.querySelector('.vault-row[data-id="card-a"]')!;
  const rowB = container.querySelector('.vault-row[data-id="card-b"]')!;

  rowA.querySelector('.btn-plain')!.dispatchEvent(new Event('click'));
  const titleInput = rowA.querySelector('input[data-field="title"]')!;
  titleInput.value = 'Unsaved Discord Draft';

  const switchB = rowB.querySelector('input[role="switch"]')!;
  switchB.focus();
  switchB.checked = false;
  switchB.dispatchEvent(new Event('change'));

  expect(container.querySelector('.vault-row[data-id="card-a"]')).toBe(rowA);
  expect(rowA.querySelector('.edit-fields')!.classList.contains('active')).toBe(true);
  expect(titleInput.value).toBe('Unsaved Discord Draft');
  expect(rowB.hasAttribute('data-off')).toBe(true);
  expect(rowB.querySelector('.row-handle')!.textContent).toBe('Hidden');
  expect(doc.activeElement).toBe(switchB);
  expect(drawer.scrollTop).toBe(180);
});

it('moves row in place on position arrow press without closing editor or losing draft and focus', () => {
  const { doc, drawer, container, getLinks } = mount();
  const rowA = container.querySelector('.vault-row[data-id="card-a"]')!;
  rowA.querySelector('.btn-plain')!.dispatchEvent(new Event('click'));
  const subInput = rowA.querySelector('input[data-field="sub"]')!;
  subInput.value = '@unsaved-handle';

  const nextBtn = rowA.querySelector('.move[data-dir="next"]')!;
  nextBtn.focus();
  nextBtn.dispatchEvent(new Event('click'));

  const messageRows = container.querySelector('.vault-list[data-group="message"]')!.children;
  expect(messageRows.map((r) => r.dataset.id)).toEqual(['card-b', 'card-a']);
  expect(getLinks().slice(0, 2).map((l) => l.id)).toEqual(['card-b', 'card-a']);
  expect(rowA.querySelector('.edit-fields')!.classList.contains('active')).toBe(true);
  expect(subInput.value).toBe('@unsaved-handle');
  expect(nextBtn.getAttribute('aria-disabled')).toBe('true');
  expect(rowA.querySelector('.move[data-dir="prev"]')!.getAttribute('aria-disabled')).toBeNull();
  expect(doc.activeElement).toBe(nextBtn);
  expect(drawer.scrollTop).toBe(180);
});
