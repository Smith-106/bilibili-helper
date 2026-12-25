// 零依赖声明式 DOM-Builder 与就地差分协调器（彻底清零全仓 innerHTML，100% 保持键盘焦点与滚动位置）

import { esc } from '../shared/utils.js';

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const BOOL_PROPS = new Set(['disabled', 'checked', 'selected', 'readonly', 'readOnly', 'multiple', 'hidden', 'open']);

/**
 * 构造轻量虚拟节点描述对象
 * @param {string} tag
 * @param {Record<string, any> | null} [props]
 * @param {...any} rawChildren
 */
export function h(tag, props = null, ...rawChildren) {
  /** @type {any[]} */
  const children = [];
  const push = (item) => {
    if (item == null || item === false || item === true) return;
    if (Array.isArray(item)) {
      for (const sub of item) push(sub);
    } else if (typeof item === 'object' && item.__vnode) {
      children.push(item);
    } else {
      children.push({ __vtext: true, text: String(item) });
    }
  };
  for (const c of rawChildren) push(c);

  const p = props || {};
  const key = p.key != null ? String(p.key) : p.id != null ? `#${p.id}` : null;
  return { __vnode: true, tag: String(tag).toLowerCase(), props: p, key, children };
}

function getActiveElementInTree(node) {
  try {
    const root = node?.getRootNode?.();
    if (root && root.activeElement) return root.activeElement;
    return globalThis.document?.activeElement || null;
  } catch {
    return null;
  }
}

function applyProps(el, nextProps, prevProps = {}) {
  const activeEl = getActiveElementInTree(el);
  const isFocused = activeEl === el;

  // 移除不再存在的旧属性
  for (const k of Object.keys(prevProps)) {
    if (k === 'key' || k in nextProps) continue;
    if (k === 'className' || k === 'class') {
      el.removeAttribute('class');
    } else if (k === 'style') {
      el.removeAttribute('style');
    } else if (k === 'value') {
      if (!isFocused) el.value = '';
    } else if (BOOL_PROPS.has(k)) {
      const domProp = k === 'readonly' ? 'readOnly' : k;
      el[domProp] = false;
      el.removeAttribute(k.toLowerCase());
    } else {
      el.removeAttribute(k);
    }
  }

  for (const [k, v] of Object.entries(nextProps)) {
    if (k === 'key') continue;
    if (v === prevProps[k] && k !== 'value' && k !== 'checked' && k !== 'selected') continue;

    if (k === 'className' || k === 'class') {
      const cls = String(v || '');
      if (el.getAttribute('class') !== cls) el.setAttribute('class', cls);
    } else if (k === 'style') {
      if (typeof v === 'string') {
        if (el.getAttribute('style') !== v) el.setAttribute('style', v);
      } else if (v && typeof v === 'object') {
        const css = Object.entries(v)
          .filter(([, sv]) => sv != null && sv !== '')
          .map(([sk, sv]) => `${sk.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${sv}`)
          .join(';');
        if (el.getAttribute('style') !== css) el.setAttribute('style', css);
      } else {
        el.removeAttribute('style');
      }
    } else if (k === 'value') {
      const str = v == null ? '' : String(v);
      // 保护正在输入中的控件焦点、选区与中文 IME 组合态
      if (!isFocused && el.value !== str) {
        el.value = str;
      }
      if (el.tagName === 'OPTION' && el.getAttribute('value') !== str) {
        el.setAttribute('value', str);
      }
    } else if (BOOL_PROPS.has(k)) {
      const truthy = !!v;
      const domProp = k === 'readonly' ? 'readOnly' : k;
      if (el[domProp] !== truthy) el[domProp] = truthy;
      if (truthy) el.setAttribute(k.toLowerCase(), '');
      else el.removeAttribute(k.toLowerCase());
    } else if (v == null || v === false) {
      el.removeAttribute(k);
    } else {
      const str = v === true ? '' : String(v);
      if (el.getAttribute(k) !== str) el.setAttribute(k, str);
    }
  }
}

function createDomNode(vnode, doc) {
  if (vnode.__vtext) {
    return doc.createTextNode(vnode.text);
  }
  const el = doc.createElement(vnode.tag);
  if (vnode.key != null) el.__bhKey = vnode.key;
  el.__bhProps = vnode.props;
  applyProps(el, vnode.props, {});
  for (const child of vnode.children) {
    el.appendChild(createDomNode(child, doc));
  }
  // <select> 在子节点挂载后同步选中值
  if (vnode.tag === 'select' && vnode.props.value != null) {
    el.value = String(vnode.props.value);
  }
  return el;
}

function patchSingleNode(domNode, vnode, doc) {
  if (vnode.__vtext) {
    if (domNode.nodeType === 3) {
      if (domNode.nodeValue !== vnode.text) domNode.nodeValue = vnode.text;
      return domNode;
    }
    return doc.createTextNode(vnode.text);
  }

  if (domNode.nodeType !== 1 || domNode.tagName.toLowerCase() !== vnode.tag) {
    return createDomNode(vnode, doc);
  }

  const prevScrollTop = domNode.scrollTop || 0;
  const prevScrollLeft = domNode.scrollLeft || 0;
  const prevProps = domNode.__bhProps || {};
  applyProps(domNode, vnode.props, prevProps);
  domNode.__bhProps = vnode.props;
  if (vnode.key != null) domNode.__bhKey = vnode.key;

  patchChildren(domNode, vnode.children, doc);

  if (vnode.tag === 'select' && vnode.props.value != null && getActiveElementInTree(domNode) !== domNode) {
    const str = String(vnode.props.value);
    if (domNode.value !== str) domNode.value = str;
  }
  if (prevScrollTop > 0 && domNode.scrollTop !== prevScrollTop) domNode.scrollTop = prevScrollTop;
  if (prevScrollLeft > 0 && domNode.scrollLeft !== prevScrollLeft) domNode.scrollLeft = prevScrollLeft;
  return domNode;
}

/**
 * 将虚拟子节点数组就地差异协调到真实容器节点，保持未变更节点实例、焦点与滚动位 100% 不丢失。
 * @param {Element | ShadowRoot} container
 * @param {any[]} rawVnodes
 * @param {Document} [doc]
 */
export function patchChildren(container, rawVnodes, doc = container?.ownerDocument || globalThis.document) {
  if (!container || !doc) return;
  /** @type {any[]} */
  const vnodes = [];
  const flatten = (item) => {
    if (item == null || item === false || item === true) return;
    if (Array.isArray(item)) {
      for (const s of item) flatten(s);
    } else if (typeof item === 'object' && (item.__vnode || item.__vtext)) {
      vnodes.push(item);
    } else {
      vnodes.push({ __vtext: true, text: String(item) });
    }
  };
  flatten(rawVnodes);

  const oldNodes = Array.from(container.childNodes);
  /** @type {Map<string, Node>} */
  const keyedOld = new Map();
  for (const n of oldNodes) {
    const k = /** @type {any} */ (n).__bhKey || (n.nodeType === 1 && /** @type {Element} */ (n).id ? `#${/** @type {Element} */ (n).id}` : null);
    if (k) keyedOld.set(k, n);
  }

  const used = new Set();
  /** @type {Node[]} */
  const desired = [];

  for (let i = 0; i < vnodes.length; i++) {
    const v = vnodes[i];
    let match = null;
    if (v.key && keyedOld.has(v.key) && !used.has(keyedOld.get(v.key))) {
      match = keyedOld.get(v.key);
    } else if (i < oldNodes.length && !used.has(oldNodes[i])) {
      const cand = oldNodes[i];
      const candKey = /** @type {any} */ (cand).__bhKey;
      const sameKind = v.__vtext
        ? cand.nodeType === 3
        : cand.nodeType === 1 && /** @type {Element} */ (cand).tagName.toLowerCase() === v.tag;
      if (sameKind && (!candKey || candKey === v.key)) {
        match = cand;
      }
    }

    if (match) {
      used.add(match);
      const patched = patchSingleNode(match, v, doc);
      desired.push(patched);
    } else {
      desired.push(createDomNode(v, doc));
    }
  }

  // 移除多余旧节点
  for (const old of oldNodes) {
    if (!used.has(old) && old.parentNode === container) {
      container.removeChild(old);
    }
  }

  // 最小 DOM 移动对齐顺序（绝不无故移动已就位且可能含焦点的节点）
  for (let i = 0; i < desired.length; i++) {
    const target = desired[i];
    const currentAtI = container.childNodes[i] || null;
    if (currentAtI !== target) {
      container.insertBefore(target, currentAtI);
    }
  }
}

/** 将虚拟节点树序列化为安全转义 HTML 字符串（仅供纯 Node 契约断言与离线仿真，绝不喂给 innerHTML） */
export function vnodeToHtml(input) {
  if (input == null || input === false || input === true) return '';
  if (Array.isArray(input)) return input.map(vnodeToHtml).join('');
  if (typeof input !== 'object') return esc(input);
  if (input.__vtext) return esc(input.text);
  if (!input.__vnode) return '';

  const attrs = [];
  for (const [k, v] of Object.entries(input.props || {})) {
    if (k === 'key' || v == null || v === false) continue;
    const attrName = k === 'className' ? 'class' : k === 'readOnly' ? 'readonly' : k;
    if (BOOL_PROPS.has(k)) {
      if (v) attrs.push(attrName.toLowerCase());
      continue;
    }
    if (k === 'style' && typeof v === 'object') {
      const css = Object.entries(v)
        .filter(([, sv]) => sv != null && sv !== '')
        .map(([sk, sv]) => `${sk.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${sv}`)
        .join(';');
      if (css) attrs.push(`style="${esc(css)}"`);
      continue;
    }
    attrs.push(`${attrName}="${esc(v === true ? '' : v)}"`);
  }

  const open = attrs.length ? `<${input.tag} ${attrs.join(' ')}>` : `<${input.tag}>`;
  if (VOID_TAGS.has(input.tag)) return open;
  const inner = (input.children || []).map(vnodeToHtml).join('');
  return `${open}${inner}</${input.tag}>`;
}
