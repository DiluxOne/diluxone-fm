// The little DOM the scene's overlay and debug panel use: elements with children, classes, text and attributes.
class ClassList {
  constructor() { this.set = new Set(); }
  add(...n) { n.forEach((x) => this.set.add(x)); }
  remove(...n) { n.forEach((x) => this.set.delete(x)); }
  contains(n) { return this.set.has(n); }
  toggle(n, on) { if (on === undefined ? !this.set.has(n) : on) this.set.add(n); else this.set.delete(n); return this.set.has(n); }
}

class FakeNode {
  constructor(tag = "div") {
    this.tag = tag;
    this.children = [];
    this.classList = new ClassList();
    this.attributes = {};
    this.style = {};
    this.hidden = false;
    this.textContent = "";
    this.offsetLeft = 0; this.offsetTop = 0; this.offsetWidth = 0; this.offsetHeight = 0;
  }
  append(...c) { this.children.push(...c); for (const x of c) if (x && typeof x === "object") x.parent = this; }
  prepend(c) { this.children.unshift(c); c.parent = this; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); }
  replaceChildren() { this.children = []; }
  setAttribute(k, v) { this.attributes[k] = v; }
  set className(v) { this.classList = new ClassList(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList.add(c)); }
  get className() { return [...this.classList.set].join(" "); }
}

function fakeDocument(ids = []) {
  const nodes = Object.fromEntries(ids.map((id) => [id, new FakeNode()]));
  return {
    nodes,
    activeElement: null,
    getElementById: (id) => nodes[id],
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => ({ text }),
  };
}

module.exports = { FakeNode, fakeDocument };
