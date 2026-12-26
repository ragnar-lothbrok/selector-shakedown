import { describe, expect, it } from 'vitest';
import { MUTATIONS, createRng } from '../src/engine/index.js';
import { isGeneratedId, splitHashedClass } from '../src/engine/names.js';
import { applyMany, example, mutation, one, page } from './helpers.js';

const LIST = `<main><ul>
  <li class="card Card_x9Kd2" id="a" data-testid="card"><h3>Red</h3><button class="btn Btn_a1Bc3">Buy</button></li>
  <li class="card Card_x9Kd2" id="b" data-testid="card"><h3>Green</h3><button class="btn Btn_a1Bc3" title="Green one">Buy</button></li>
  <li class="card Card_x9Kd2" id="c" data-testid="card"><h3>Blue</h3><button class="btn Btn_a1Bc3">Buy</button></li>
</ul></main>`;

describe('names', () => {
  it('tells hashed classes from hand-written ones', () => {
    for (const name of ['css-1k2j3h', 'Button_root__x7Yz9', 'sc-bdVaJa', 'jsx-482913', '_3fGh2']) expect(splitHashedClass(name), name).not.toBeNull();
    for (const name of ['btn', 'btn-primary', 'card-title', 'mt-4', 'grid-cols-12', 'text-gray-500', 'main_action']) expect(splitHashedClass(name), name).toBeNull();
  });
  it('tells generated ids from hand-written ones', () => {
    for (const id of [':r3:', 'ember412', 'field-90817', 'input-x7Yz9']) expect(isGeneratedId(id), id).toBe(true);
    for (const id of ['email', 'add-to-cart', 'line2', 'main']) expect(isGeneratedId(id), id).toBe(false);
  });
});

describe('every mutation', () => {
  it.each(MUTATIONS.map((m) => m.id))('%s keeps the target in the page and is repeatable', (id) => {
    for (const [name, css] of [['shop-listing', 'li:nth-child(2) button'], ['product-page', '#add-to-cart'], ['signup-form', '[name=email]']] as const) {
      for (let i = 0; i < 15; i++) {
        const run = () => {
          const doc = example(name);
          const target = one(doc, css);
          const change = mutation(id).apply({ doc, target, rng: createRng(`repeat:${i}`) });
          expect(doc.body.contains(target)).toBe(true);
          return { change, html: doc.documentElement.outerHTML };
        };
        const before = example(name).documentElement.outerHTML;
        const first = run();
        expect(run()).toEqual(first);
        if (first.change === null) expect(first.html).toBe(before);
        else expect(first.html).not.toBe(before);
      }
    }
  });
  it.each(MUTATIONS.map((m) => m.id))('%s reports nothing to do on a bare page', (id) => {
    const doc = page('<body><i></i></body>');
    const change = mutation(id).apply({ doc, target: one(doc, 'i'), rng: createRng('x') });
    if (['wrap', 'insert-sibling', 'combined'].includes(id)) expect(change).not.toBeNull();
    else expect(change).toBeNull();
  });
});

describe('rehash-classes', () => {
  it('changes the hash everywhere, the same way, and leaves other classes alone', () => {
    for (const { doc, change } of applyMany('rehash-classes', LIST, '#b button', 5)) {
      expect(change).toBe('2 hashed class names changed');
      expect(doc.querySelectorAll('.Card_x9Kd2, .Btn_a1Bc3')).toHaveLength(0);
      expect(doc.querySelectorAll('.btn')).toHaveLength(3);
      const names = [...doc.querySelectorAll('button')].map((b) => b.classList.item(1));
      expect(new Set(names).size).toBe(1);
      expect(names[0]).toMatch(/^Btn_[A-Za-z0-9]{5}$/);
    }
  });
});

describe('regenerate-ids', () => {
  it('changes generated ids, keeps labels attached and leaves other ids alone', () => {
    const html = '<form id="signup"><label for=":r1:">Email</label><input id=":r1:"><p id="hint-90817">x</p><input name="b" aria-describedby="hint-90817"></form>';
    for (const { doc, target } of applyMany('regenerate-ids', html, 'input', 20)) {
      expect(target.getAttribute('id')).not.toBe(':r1:');
      expect((target as HTMLInputElement).labels).toHaveLength(1);
      expect(doc.getElementById('signup')).not.toBeNull();
      expect(one(doc, '[name=b]').getAttribute('aria-describedby')).toBe(one(doc, 'p').id);
    }
  });
});

describe('rename-names', () => {
  it('renames one hand-written name across the page', () => {
    const changes = new Set<string>();
    for (const { doc, change } of applyMany('rename-names', LIST, '#b button')) {
      changes.add(change?.split(' renamed')[0] ?? '');
      const buttons = doc.querySelectorAll('.btn').length;
      expect([0, 3]).toContain(buttons);
      expect(doc.querySelectorAll('.Btn_a1Bc3')).toHaveLength(3);
    }
    expect(changes).toEqual(new Set(['class "btn"', 'class "card"', 'id "b"']));
  });
});

describe('wrap', () => {
  it('adds a parent without breaking lists', () => {
    for (const { doc, target } of applyMany('wrap', LIST, '#b button')) {
      expect(doc.querySelectorAll('div').length).toBeGreaterThan(0);
      expect([...one(doc, 'ul').children].every((el) => el.localName === 'li')).toBe(true);
      expect(target.closest('li')?.id).toBe('b');
    }
  });
});

describe('reorder-siblings', () => {
  it('moves the branch that holds the target and loses nothing', () => {
    for (const { doc, target } of applyMany('reorder-siblings', LIST, '#b button')) {
      const ids = [...doc.querySelectorAll('li')].map((li) => li.id);
      expect([...ids].sort()).toEqual(['a', 'b', 'c']);
      expect(ids.indexOf('b')).not.toBe(1);
      expect(target.closest('li')?.id).toBe('b');
    }
  });
});

describe('insert-sibling', () => {
  it('adds an element without duplicating ids', () => {
    let copies = 0;
    for (const { doc } of applyMany('insert-sibling', LIST, '#b button')) {
      const ids = [...doc.querySelectorAll('[id]')].map((el) => el.id);
      expect(new Set(ids).size).toBe(ids.length);
      const items = doc.querySelectorAll('li').length;
      if (items === 4) copies++;
      expect(items === 4 || doc.querySelector('.notice') !== null).toBe(true);
    }
    expect(copies).toBeGreaterThan(0);
  });
  it('gives a copy its own one-off test ids', () => {
    const html = '<main><p data-testid="one">A</p><p data-testid="two">B</p></main>';
    for (const { doc } of applyMany('insert-sibling', html, '[data-testid=one]')) {
      expect(doc.querySelectorAll('[data-testid=one]')).toHaveLength(1);
      expect(doc.querySelectorAll('[data-testid=two]')).toHaveLength(1);
    }
  });
});

describe('edit-text', () => {
  it('sometimes edits the target and sometimes the text around it', () => {
    let own = 0;
    let near = 0;
    for (const { target, change } of applyMany('edit-text', LIST, '#b button')) {
      if (target.textContent !== 'Buy' || target.getAttribute('title') !== 'Green one') own++;
      else if (change?.includes('near the target')) near++;
    }
    expect(own).toBeGreaterThan(5);
    expect(near).toBeGreaterThan(5);
    expect(own + near).toBe(40);
  });
});

describe('remove-attribute', () => {
  it('removes one attribute and never class, id or href', () => {
    const seen = new Set<string>();
    for (const { target, change } of applyMany('remove-attribute', LIST, '#b button')) {
      seen.add(change ?? '');
      expect(target.hasAttribute('class')).toBe(true);
    }
    expect(seen).toEqual(new Set(['title removed from the target', 'data-testid removed from an ancestor <li>']));
  });
});

describe('combined', () => {
  it('makes three changes', () => {
    for (const { change } of applyMany('combined', LIST, '#b button', 10)) expect(change?.split('. ')).toHaveLength(3);
  });
});
