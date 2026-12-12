// Test harness for the two single-file web pages (index.html, docs/index.html).
//
// The pages keep their JavaScript inline, so there is no module to import.
// The harness takes the page's one inline <script>, writes it unchanged to
// target/web-tests/ and runs it in a fresh `node:vm` context against a small
// fake DOM. Running it from a real file is what lets `node --test
// --experimental-test-coverage` measure it; line N of the extracted file is
// line N + `lineOffset` of the HTML page.
//
// The fake DOM is deliberately small: elements are created for every `id`
// found in the page's static markup (so a script that refers to an element the
// markup does not have gets `null`, as in a browser), and `innerHTML` is a
// plain string that is not parsed.

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'target', 'web-tests');

class FakeClassList {
    constructor(initial) {
        this.names = new Set(initial);
    }
    add(name) {
        this.names.add(name);
    }
    remove(name) {
        this.names.delete(name);
    }
    contains(name) {
        return this.names.has(name);
    }
    toggle(name) {
        if (this.names.has(name)) {
            this.names.delete(name);
        } else {
            this.names.add(name);
        }
    }
}

export class FakeElement {
    constructor(tagName, attrs = {}) {
        this.tagName = tagName;
        this.id = attrs.id ?? '';
        this.type = attrs.type ?? '';
        this.value = attrs.value ?? '';
        this.className = attrs.class ?? '';
        this.classList = new FakeClassList((attrs.class ?? '').split(/\s+/).filter(Boolean));
        this.textContent = '';
        this.innerHTML = '';
        this.disabled = false;
        this.checked = false;
        this.children = [];
        this.listeners = new Map();
        this.clicks = 0;
        this.scrollTop = 0;
        this.scrollHeight = 0;
    }
    appendChild(child) {
        this.children.push(child);
        return child;
    }
    addEventListener(type, listener) {
        if (!this.listeners.has(type)) {
            this.listeners.set(type, new Set());
        }
        this.listeners.get(type).add(listener);
    }
    removeEventListener(type, listener) {
        this.listeners.get(type)?.delete(listener);
    }
    listenerCount(type) {
        return this.listeners.get(type)?.size ?? 0;
    }
    dispatch(type, event = {}) {
        for (const listener of this.listeners.get(type) ?? []) {
            listener({ target: this, ...event });
        }
    }
    click() {
        this.clicks += 1;
    }
}

class FakeDocument {
    constructor() {
        this.elements = new Map();
        this.created = [];
        this.listeners = new Map();
        this.head = new FakeElement('head');
    }
    getElementById(id) {
        return this.elements.get(id) ?? null;
    }
    createElement(tagName) {
        const element = new FakeElement(tagName);
        this.created.push(element);
        return element;
    }
    // Supports a list of tag names only ("input, select"). Elements a page
    // renders through innerHTML are not modelled; a test adds them with add().
    querySelectorAll(selector) {
        const tagNames = selector.split(',').map((name) => name.trim());
        return [...this.elements.values()].filter((element) => tagNames.includes(element.tagName));
    }
    addEventListener(type, listener) {
        if (!this.listeners.has(type)) {
            this.listeners.set(type, []);
        }
        this.listeners.get(type).push(listener);
    }
    dispatch(type) {
        for (const listener of this.listeners.get(type) ?? []) {
            listener({ target: this });
        }
    }
    add(id, tagName = 'div', attrs = {}) {
        const element = new FakeElement(tagName, { ...attrs, id });
        this.elements.set(id, element);
        return element;
    }
    remove(id) {
        this.elements.delete(id);
    }
}

class FakeStorage {
    constructor() {
        this.items = new Map();
        this.failWrites = false;
    }
    getItem(key) {
        return this.items.has(key) ? this.items.get(key) : null;
    }
    setItem(key, value) {
        if (this.failWrites) {
            throw new Error('QuotaExceededError');
        }
        this.items.set(key, String(value));
    }
}

// Manual timers: a test fires a pending timeout itself instead of waiting.
class FakeTimers {
    constructor() {
        this.nextId = 1;
        this.pending = new Map();
        this.cleared = [];
    }
    setTimeout(callback, delay) {
        const id = this.nextId++;
        this.pending.set(id, { callback, delay });
        return id;
    }
    clearTimeout(id) {
        this.cleared.push(id);
        this.pending.delete(id);
    }
    fireAll() {
        const pending = [...this.pending.values()];
        this.pending.clear();
        pending.forEach(({ callback }) => callback());
    }
}

function parseAttributes(text) {
    const attrs = {};
    for (const match of text.matchAll(/([\w-]+)="([^"]*)"/g)) {
        attrs[match[1]] = match[2];
    }
    return attrs;
}

// Returns the page's inline script and the static elements that carry an id.
function parsePage(htmlPath) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    if (/<script[^>]+src=/.test(html)) {
        throw new Error(`${htmlPath}: external scripts are not supported by the harness`);
    }
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    if (scripts.length !== 1) {
        throw new Error(`${htmlPath}: expected exactly one inline <script>, found ${scripts.length}`);
    }
    const markup = html.slice(0, scripts[0].index);
    const elements = [];
    for (const tag of markup.matchAll(/<(\w+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g)) {
        const attrs = parseAttributes(tag[2]);
        if (attrs.id) {
            elements.push({ tagName: tag[1], attrs });
        }
    }
    return {
        source: scripts[0][1],
        lineOffset: markup.split('\n').length - 1,
        elements,
    };
}

const extracted = new Map();

function extractedScriptPath(relativeHtmlPath, source) {
    if (!extracted.has(relativeHtmlPath)) {
        fs.mkdirSync(OUT_DIR, { recursive: true });
        const name = relativeHtmlPath.replace(/[\\/]/g, '-').replace(/\.html$/, '.js');
        const out = path.join(OUT_DIR, name);
        fs.writeFileSync(out, source);
        extracted.set(relativeHtmlPath, out);
    }
    return extracted.get(relativeHtmlPath);
}

/**
 * Loads a page's inline script into a fresh context.
 *
 * @param {string} relativeHtmlPath page path relative to the repository root
 * @param {object} [options]
 * @param {object} [options.navigator] the page's `navigator`
 * @param {object} [options.globals] extra globals (for example `JSZip`)
 * @returns the page: `window` (the script's global object), `document`,
 *   `localStorage`, `timers`, captured `console` calls, `alerts`, `blobs`, and
 *   `run(code)` to evaluate code in the page (reaches `let`/`const` bindings).
 */
export function loadPage(relativeHtmlPath, options = {}) {
    const { source, lineOffset, elements } = parsePage(path.join(ROOT, relativeHtmlPath));
    const document = new FakeDocument();
    elements.forEach(({ tagName, attrs }) => document.add(attrs.id, tagName, attrs));

    const consoleCalls = { log: [], warn: [], error: [] };
    const record = (level) => (...args) => consoleCalls[level].push(args.map(String).join(' '));
    const alerts = [];
    const blobs = [];
    const timers = new FakeTimers();
    const localStorage = new FakeStorage();
    const dialogs = { confirm: true, prompt: null };

    class RecordingBlob {
        constructor(parts, blobOptions) {
            this.parts = parts;
            this.type = blobOptions?.type;
            blobs.push(this);
        }
    }

    const sandbox = {
        document,
        localStorage,
        navigator: options.navigator ?? {},
        console: { log: record('log'), warn: record('warn'), error: record('error') },
        alert: (message) => alerts.push(String(message)),
        confirm: () => dialogs.confirm,
        prompt: () => dialogs.prompt,
        setTimeout: (callback, delay) => timers.setTimeout(callback, delay),
        clearTimeout: (id) => timers.clearTimeout(id),
        TextEncoder,
        TextDecoder,
        Blob: RecordingBlob,
        URL: { createObjectURL: () => 'blob:fake', revokeObjectURL: () => {} },
        ...options.globals,
    };
    sandbox.window = sandbox;

    const context = vm.createContext(sandbox);
    const filename = pathToFileURL(extractedScriptPath(relativeHtmlPath, source)).href;
    vm.runInContext(source, context, { filename });

    return {
        window: sandbox,
        document,
        localStorage,
        timers,
        console: consoleCalls,
        alerts,
        blobs,
        dialogs,
        lineOffset,
        run: (code) => vm.runInContext(code, context),
    };
}

// Copies a value out of the page's realm so it can be compared with
// assert.deepStrictEqual (which also compares prototypes).
export function plain(value) {
    return JSON.parse(JSON.stringify(value));
}
