import { createNetView, type NetView, type NetViewOptions } from './netview.js';
import type { ThemeInput } from './theme.js';

export interface InspectorOptions extends Omit<NetViewOptions, 'resizeGate'> {
  /** Heading text. Default 'Agent'. */
  title?: string;
  /** Show a bar per input under the diagram (default true). Values are clamped to -1..1. */
  inputBars?: boolean;
  /** Inject the default stylesheet (default true). Set false to style the ne-* classes yourself. */
  injectStyles?: boolean;
}

export interface InspectorUpdate {
  genome: ArrayLike<number>;
  activations: ArrayLike<number>;
  /** Shown big next to the title, e.g. the agent's index. */
  label?: string | number;
  /** Short status on the right, e.g. 'alive' or 'fitness 3.2'. */
  status?: string;
}

export interface Inspector {
  /** The panel element (a <section>), already appended to your container. */
  readonly element: HTMLElement;
  /** The network diagram inside the panel. */
  readonly view: NetView;
  update(data: InspectorUpdate): void;
  setTheme(theme?: ThemeInput): void;
  hide(): void;
  destroy(): void;
}

const STYLE_ID = 'neuroevolve-inspector-css';
const CSS = `
.ne-inspector{box-sizing:border-box;display:flex;flex-direction:column;gap:12px;padding:14px 16px 16px;
 font:13px/1.3 ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-variant-numeric:tabular-nums;
 color:var(--ne-ink,inherit);min-width:240px}
.ne-inspector[hidden]{display:none}
.ne-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.ne-title{display:flex;align-items:baseline;gap:8px}
.ne-micro{font-size:10px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;opacity:.65}
.ne-label{font-size:20px;font-weight:600;letter-spacing:-.02em;line-height:1}
.ne-status{font-size:11px;opacity:.75}
.ne-net{position:relative;flex:1 1 auto;min-height:var(--ne-net-height,200px)}
.ne-net canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.ne-inputs{display:grid;grid-template-columns:auto 1fr 3.5ch;gap:4px 10px;align-items:center;
 border-top:1px solid var(--ne-hairline,rgba(127,127,127,.25));padding-top:10px}
.ne-in-name{font-size:10px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;opacity:.65}
.ne-in-track{position:relative;height:2px;background:var(--ne-hairline,rgba(127,127,127,.25))}
.ne-in-fill{position:absolute;top:-1px;height:4px;left:50%;width:0;background:currentColor}
.ne-in-val{font-size:11px;text-align:right}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  parent.appendChild(e);
  return e;
}

/**
 * Drop-in panel: a title, the live network diagram and one bar per input.
 * Plain DOM and Canvas2D, no framework. Call update() whenever you want it to show an agent.
 */
export function createInspector(container: HTMLElement, options: InspectorOptions): Inspector {
  if ((options.injectStyles ?? true) && !document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  const root = el('section', 'ne-inspector', container);
  root.setAttribute('aria-label', options.title ?? 'Agent');
  root.hidden = true;
  const head = el('header', 'ne-head', root);
  const title = el('div', 'ne-title', head);
  el('span', 'ne-micro', title).textContent = options.title ?? 'Agent';
  const label = el('span', 'ne-label', title);
  const status = el('span', 'ne-status', head);

  const netWrap = el('div', 'ne-net', root);
  const canvas = el('canvas', '', netWrap);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Neural network, layers ${options.layers.join(' to ')}`);
  const view = createNetView(canvas, options);

  const nIn = options.layers[0];
  const fills: HTMLElement[] = [];
  const vals: HTMLElement[] = [];
  if (options.inputBars ?? true) {
    const grid = el('div', 'ne-inputs', root);
    for (let i = 0; i < nIn; i++) {
      el('span', 'ne-in-name', grid).textContent = options.inputLabels?.[i] ?? `in ${i + 1}`;
      const track = el('div', 'ne-in-track', grid);
      fills.push(el('div', 'ne-in-fill', track));
      vals.push(el('span', 'ne-in-val', grid));
    }
  }
  const lastIn = new Int16Array(nIn).fill(-1000);
  let lastLabel = '';
  let lastStatus = '';

  return {
    element: root,
    view,
    update(d) {
      root.hidden = false;
      const lab = d.label === undefined ? '' : String(d.label);
      if (lab !== lastLabel) label.textContent = lastLabel = lab;
      const st = d.status ?? '';
      if (st !== lastStatus) status.textContent = lastStatus = st;
      for (let i = 0; i < fills.length; i++) {
        const v = Math.max(-1, Math.min(1, Number(d.activations[i]) || 0));
        const q = Math.round(v * 100);
        if (q === lastIn[i]) continue;
        lastIn[i] = q;
        const a = Math.abs(q) / 2;
        fills[i].style.left = q < 0 ? `${50 - a}%` : '50%';
        fills[i].style.width = `${a}%`;
        vals[i].textContent = (q / 100).toFixed(2);
      }
      view.update(d.genome, d.activations);
    },
    setTheme(t) {
      view.setTheme(t);
    },
    hide() {
      root.hidden = true;
    },
    destroy() {
      view.destroy();
      root.remove();
    },
  };
}
