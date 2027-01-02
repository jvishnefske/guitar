// Test harness for the two web pages (index.html, docs/index.html).
//
// Each page loads one classic script file (index.js, docs/index.js) that
// defines a single global factory, and then calls it with its window in a
// one-line inline <script> (`guitarControlPage(window);`). The harness checks
// that shape, loads the script file with require() (so `node --test
// --experimental-test-coverage` measures the real source file), and calls the
// factory with a fake window for every page it loads. Nothing is evaluated
// from a string.
//
// The fake DOM is deliberately small: elements are created for every `id`
// found in the page's static markup (so a script that refers to an element the
// markup does not have gets `null`, as in a browser), and `innerHTML` is a
// plain string that is not parsed.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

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
    textContent = '';
    innerHTML = '';
    disabled = false;
    checked = false;
    children = [];
    listeners = new Map();
    clicks = 0;
    scrollTop = 0;
    scrollHeight = 0;

    constructor(tagName, attrs = {}) {
        this.tagName = tagName;
        this.id = attrs.id ?? '';
        this.type = attrs.type ?? '';
        this.value = attrs.value ?? '';
        this.className = attrs.class ?? '';
        this.classList = new FakeClassList((attrs.class ?? '').split(/\s+/).filter(Boolean));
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
    elements = new Map();
    created = [];
    listeners = new Map();
    head = new FakeElement('head');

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
        const tagNames = new Set(selector.split(',').map((name) => name.trim()));
        return [...this.elements.values()].filter((element) => tagNames.has(element.tagName));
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
    items = new Map();
    failWrites = false;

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
    nextId = 1;
    pending = new Map();
    cleared = [];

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

// Returns the page's script file, the factory its inline <script> calls, and
// the static elements that carry an id.
function parsePage(htmlPath) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    // HTML tag names are case-insensitive and an end tag may carry whitespace
    // (`</script >`), so match every spelling a browser would accept.
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)];
    const external = [];
    const inline = [];
    for (const script of scripts) {
        const src = /^\s+src="([^"]+)"\s*$/i.exec(script[1]);
        if (src !== null && script[2] === '') {
            external.push({ index: script.index, src: src[1] });
        } else if (script[1].trim() === '') {
            inline.push({ index: script.index, body: script[2] });
        }
    }
    if (external.length !== 1 || inline.length !== 1 || (html.match(/<script\b/gi) ?? []).length !== 2) {
        throw new Error(`${htmlPath}: expected one <script src> and one inline <script>`);
    }
    const call = /^(\w+)\(window\);$/.exec(inline[0].body);
    if (call === null || inline[0].index < external[0].index) {
        throw new Error(`${htmlPath}: the inline <script> must only call the factory with window, after the script file`);
    }
    const markup = html.slice(0, external[0].index);
    const elements = [];
    // A tag name, then (after whitespace) characters outside quotes or whole
    // quoted values; every character has one way to match, so no backtracking.
    for (const tag of markup.matchAll(/<(\w+)(\s(?:[^<>"]|"[^"]*")*)?>/g)) {
        const attrs = parseAttributes(tag[2] ?? '');
        if (attrs.id) {
            elements.push({ tagName: tag[1], attrs });
        }
    }
    return {
        scriptPath: path.resolve(path.dirname(htmlPath), external[0].src),
        factoryName: call[1],
        elements,
    };
}

// Loads a page's script file (once; require() caches it) and returns the
// factory it defines.
function pageFactory(scriptPath, factoryName) {
    require(scriptPath);
    const factory = globalThis[factoryName];
    if (typeof factory !== 'function') {
        throw new TypeError(`${scriptPath} does not define ${factoryName}`);
    }
    return factory;
}

/**
 * Runs a page's script against a fresh fake window.
 *
 * @param {string} relativeHtmlPath page path relative to the repository root
 * @param {object} [options]
 * @param {object} [options.navigator] the page's `navigator`
 * @param {object} [options.globals] extra globals (for example `JSZip`)
 * @returns the page: `window` (the object the script was given; its
 *   functions are on it), `document`, `localStorage`, `timers`, captured
 *   `console` calls, `alerts`, `blobs`, and `state()`, the script's current
 *   top-level `let`/`const` values that the tests look at.
 */
export function loadPage(relativeHtmlPath, options = {}) {
    const { scriptPath, factoryName, elements } = parsePage(path.join(ROOT, relativeHtmlPath));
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

    const state = pageFactory(scriptPath, factoryName)(sandbox);

    return {
        window: sandbox,
        document,
        localStorage,
        timers,
        console: consoleCalls,
        alerts,
        blobs,
        dialogs,
        state,
    };
}

// Copies a value into plain objects and arrays (no class prototypes), so it
// can be compared with assert.deepStrictEqual, which also compares prototypes.
export function plain(value) {
    return structuredClone(value);
}
