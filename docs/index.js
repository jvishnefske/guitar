// Script of docs/index.html, the parametric Stratocaster CAD generator.
//
// A classic script: it defines a few pure helpers and the factory
// guitarCadPage, which the page calls with its window. Everything the page
// code takes from the browser comes from that window (JSZip is looked up
// there when it is needed, since the page may load it later), so web-tests/
// runs it against a fake one.

// Pure helpers that need nothing from the page; guitarCadPage also puts them
// on window with its own functions.

function fretPosition(scaleLength, fretNumber) {
    if (typeof scaleLength !== 'number' || Number.isNaN(scaleLength)) {
        throw new TypeError('Scale length must be a valid number');
    }
    if (scaleLength <= 0) {
        throw new Error('Scale length must be positive');
    }
    if (typeof fretNumber !== 'number' || Number.isNaN(fretNumber)) {
        throw new TypeError('Fret number must be a valid number');
    }
    if (fretNumber < 0) {
        throw new Error('Fret number must be non-negative');
    }
    if (!Number.isInteger(fretNumber)) {
        throw new TypeError('Fret number must be an integer');
    }
    if (fretNumber === 0) return 0.0;

    const ratio = Math.pow(2.0, fretNumber / 12.0);
    // ratio will always be >= 1 for fretNumber >= 0, so division is safe
    const result = Math.round((scaleLength * (1.0 - 1.0 / ratio)) * 100) / 100;

    if (!Number.isFinite(result)) {
        throw new RangeError(`Invalid fret position calculated for fret ${fretNumber}`);
    }

    return result;
}

function escapeXml(text) {
    return String(text)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
}

function createParamRow(label, id, value, unit = 'mm', min = 0, max = 1000, step = 0.1) {
    return `
        <div class="param-row">
            <label for="${id}">${label}<span class="unit">${unit}</span></label>
            <input type="number" id="${id}" value="${value}" min="${min}" max="${max}" step="${step}">
        </div>
    `;
}

function createCheckboxRow(label, id, checked) {
    return `
        <div class="checkbox-row">
            <input type="checkbox" id="${id}" ${checked ? 'checked' : ''}>
            <label for="${id}">${label}</label>
        </div>
    `;
}

// True for a positive number; false for zero, negatives and NaN alike, which
// is why the checks below say `!isPositive(x)` rather than `x <= 0`.
function isPositive(value) {
    return value > 0;
}

// True when value >= minimum; false when either is NaN.
function isAtLeast(value, minimum) {
    return value >= minimum;
}

// Fretboard fret slots: one line per fret after the nut, as wide as the
// fretboard at that fret (widthAt gives the full width at a distance).
function fretSlotsSVG(frets, widthAt) {
    let svg = '';
    for (const { fret, position } of frets.slice(1)) {
        const w = widthAt(position) / 2;
        svg += `    <line class="fret-slot" x1="${position.toFixed(2)}" y1="${(-w).toFixed(2)}" x2="${position.toFixed(2)}" y2="${w.toFixed(2)}" data-fret="${fret}"/>\n`;
    }
    return svg;
}

// Fretboard side dots, centred between a fret and the one before it; a
// double-dot fret gets two dots a quarter of the width off the centreline.
function inlaysSVG(fb, frets, widthAt) {
    const dotRadius = 3.0;
    let svg = '';
    for (const fretNum of fb.side_dot_positions) {
        if (fretNum <= fb.num_frets) {
            const posPrev = fretNum > 0 ? frets[fretNum - 1].position : 0;
            const posCurr = frets[fretNum].position;
            const centerX = (posPrev + posCurr) / 2;
            const w = widthAt(centerX);

            if (fb.double_dot_positions.includes(fretNum)) {
                const yOffset = w / 4;
                svg += `    <circle class="inlay" cx="${centerX.toFixed(2)}" cy="${(-yOffset).toFixed(2)}" r="${dotRadius.toFixed(1)}"/>\n`;
                svg += `    <circle class="inlay" cx="${centerX.toFixed(2)}" cy="${yOffset.toFixed(2)}" r="${dotRadius.toFixed(1)}"/>\n`;
            } else {
                svg += `    <circle class="inlay" cx="${centerX.toFixed(2)}" cy="0" r="${dotRadius.toFixed(1)}"/>\n`;
            }
        }
    }
    return svg;
}

globalThis.guitarCadPage = function guitarCadPage(window) {
    const { document, console, alert, confirm, prompt, setTimeout, clearTimeout, Blob, URL } = window;

    // ============================================================
    // PARAMETRIC STRATOCASTER CAD GENERATOR
    // Pure client-side SVG generation for GitHub Pages hosting
    // ============================================================

    const TREMOLO_SPACING = {
        VINTAGE: { value: 52.5, label: 'Vintage (2 1/16")' },
        MODERN: { value: 55.5625, label: 'Modern (2 3/16")' },
        MODERN_METRIC: { value: 56.0, label: 'Modern Metric (56mm)' }
    };

    const BODY_SHAPES = {
        STRATOCASTER: { label: 'Stratocaster' },
        TELECASTER: { label: 'Telecaster' }
    };

    const COLORS = {
        cut_through: '#FF0000',
        engrave_deep: '#0000FF',
        engrave_shallow: '#00FF00',
        score: '#FF00FF',
        reference: '#888888',
        centerline: '#00FFFF'
    };

    // Default specification (immutable reference)
    const DEFAULT_SPEC = {
        neck: {
            nut_thickness: 20.0,
            heel_thickness: 25.0,
            nut_width: 43.0,
            heel_width: 56.0,
            profile_shape: 'C',
            compound_radius: false,
            fretboard_radius_nut: 241.3,
            fretboard_radius_heel: 406.4
        },
        fretboard: {
            scale_length: 647.7,
            num_frets: 22,
            fret_width: 2.4,
            fret_slot_depth: 1.5,
            side_dot_positions: [3, 5, 7, 9, 12, 15, 17, 19, 21],
            double_dot_positions: [12],
            extension_beyond_last_fret: 12.0
        },
        body: {
            shape: 'STRATOCASTER',
            thickness: 44.0,
            width: 318.0,
            length: 400.0,
            belly_cut: true,
            forearm_contour: true,
            neck_pickup_length: 85.0,
            neck_pickup_width: 17.0,
            pickup_routing_depth: 18.0,
            control_cavity_depth: 35.0,
            tremolo_spacing: 'MODERN',
            neck_pocket_length: 76.2,
            neck_pocket_width: 56.0,
            neck_pocket_depth: 16.0
        },
        headstock: {
            length: 178.0,
            width: 90.0,
            thickness: 14.0,
            tuner_hole_diameter: 10.0,
            angle: 0.0
        }
    };

    // Current specification (mutable, loaded from localStorage or defaults)
    let spec = structuredClone(DEFAULT_SPEC);

    // Options for rendering
    let renderOptions = {
        include_fret_slots: true,
        include_inlays: true,
        body_view: 'top'
    };

    // Current active tab
    let activeTab = 'fretboard';

    // localStorage keys
    const STORAGE_KEY_SPEC = 'stratocaster-cad-spec';
    const STORAGE_KEY_PRESETS = 'stratocaster-cad-presets';
    const STORAGE_KEY_OPTIONS = 'stratocaster-cad-options';

    // ============================================================
    // LOCAL STORAGE FUNCTIONS
    // ============================================================

    function saveToLocalStorage() {
        try {
            window.localStorage.setItem(STORAGE_KEY_SPEC, JSON.stringify(spec));
            window.localStorage.setItem(STORAGE_KEY_OPTIONS, JSON.stringify(renderOptions));
        } catch (e) {
            console.warn('Failed to save to localStorage:', e);
        }
    }

    function loadFromLocalStorage() {
        try {
            const savedSpec = window.localStorage.getItem(STORAGE_KEY_SPEC);
            if (savedSpec) {
                const parsed = JSON.parse(savedSpec);
                spec = deepMerge(structuredClone(DEFAULT_SPEC), parsed);
            }
            const savedOptions = window.localStorage.getItem(STORAGE_KEY_OPTIONS);
            if (savedOptions) {
                renderOptions = JSON.parse(savedOptions);
            }
        } catch (e) {
            console.warn('Failed to load from localStorage:', e);
        }
    }

    function deepMerge(target, source) {
        for (const key of Object.keys(source)) {
            // These keys would reach Object.prototype (or a constructor's
            // prototype) instead of an own property of the specification.
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
            if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
                if (!target[key]) target[key] = {};
                deepMerge(target[key], source[key]);
            } else {
                target[key] = source[key];
            }
        }
        return target;
    }

    function getPresetList() {
        try {
            const presets = window.localStorage.getItem(STORAGE_KEY_PRESETS);
            return presets ? JSON.parse(presets) : [];
        } catch {
            // Unreadable storage or a corrupt preset list: start with no presets.
            return [];
        }
    }

    function savePreset(name) {
        if (!name?.trim()) return false;
        try {
            const presets = getPresetList();
            const existing = presets.findIndex(p => p.name === name);
            const preset = { name: name.trim(), spec: structuredClone(spec), options: structuredClone(renderOptions) };
            if (existing >= 0) {
                presets[existing] = preset;
            } else {
                presets.push(preset);
            }
            window.localStorage.setItem(STORAGE_KEY_PRESETS, JSON.stringify(presets));
            return true;
        } catch (e) {
            console.warn('Failed to save preset:', e);
            return false;
        }
    }

    function loadPreset(name) {
        try {
            const presets = getPresetList();
            const preset = presets.find(p => p.name === name);
            if (preset) {
                spec = deepMerge(structuredClone(DEFAULT_SPEC), preset.spec);
                if (preset.options) {
                    renderOptions = preset.options;
                }
                saveToLocalStorage();
                return true;
            }
            return false;
        } catch (e) {
            console.warn('Failed to load preset:', e);
            return false;
        }
    }

    function deletePreset(name) {
        try {
            const presets = getPresetList();
            const filtered = presets.filter(p => p.name !== name);
            window.localStorage.setItem(STORAGE_KEY_PRESETS, JSON.stringify(filtered));
            return true;
        } catch {
            // Storage refused the write; the caller reports the failure.
            return false;
        }
    }

    function resetToDefaults() {
        spec = structuredClone(DEFAULT_SPEC);
        renderOptions = { include_fret_slots: true, include_inlays: true, body_view: 'top' };
        saveToLocalStorage();
    }

    // ============================================================
    // MATH UTILITIES
    // ============================================================


    // Upper bound on the fret count: the UI offers 19-24, but a typed value is
    // not limited by the input's max attribute, and an extra digit would
    // otherwise build millions of table rows and freeze the page.
    const MAX_FRETS = 36;

    function allFretPositions(scaleLength, numFrets) {
        if (!Number.isInteger(numFrets) || numFrets < 0 || numFrets > MAX_FRETS) {
            throw new Error(`Number of frets must be a whole number between 0 and ${MAX_FRETS}`);
        }
        const positions = [];
        for (let n = 0; n <= numFrets; n++) {
            positions.push({ fret: n, position: fretPosition(scaleLength, n) });
        }
        return positions;
    }

    // ============================================================
    // SVG PATH BUILDER
    // ============================================================

    class SVGPath {
        commands = [];

        moveTo(x, y) {
            this.commands.push(`M ${x.toFixed(3)} ${y.toFixed(3)}`);
            return this;
        }

        lineTo(x, y) {
            this.commands.push(`L ${x.toFixed(3)} ${y.toFixed(3)}`);
            return this;
        }

        curveTo(x1, y1, x2, y2, x, y) {
            this.commands.push(`C ${x1.toFixed(3)} ${y1.toFixed(3)} ${x2.toFixed(3)} ${y2.toFixed(3)} ${x.toFixed(3)} ${y.toFixed(3)}`);
            return this;
        }

        arcTo(rx, ry, rotation, largeArc, sweep, x, y) {
            const la = largeArc ? 1 : 0;
            const sw = sweep ? 1 : 0;
            this.commands.push(`A ${rx.toFixed(3)} ${ry.toFixed(3)} ${rotation.toFixed(1)} ${la} ${sw} ${x.toFixed(3)} ${y.toFixed(3)}`);
            return this;
        }

        close() {
            this.commands.push('Z');
            return this;
        }

        build() {
            return this.commands.join(' ');
        }
    }

    // ============================================================
    // SVG GENERATORS
    //
    // A generator throws an Error when the specification cannot produce a
    // valid template. It never returns a placeholder drawing: the same output
    // is offered for download as a cutting template, so a failure has to be
    // visible to the caller (the preview shows it, the downloads refuse).
    // ============================================================


    // Preview-only placeholder for a specification that cannot be drawn.
    function errorSVG(message) {
        return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="100"><text x="10" y="50" fill="red">Error: ${escapeXml(message)}</text></svg>`;
    }

    function generateFretboardSVG() {
        const fb = spec.fretboard;
        const neck = spec.neck;

        if (!fb || !neck) {
            throw new Error('Missing fretboard or neck specification');
        }

        const frets = allFretPositions(fb.scale_length, fb.num_frets);
        const fbLength = frets.at(-1).position + fb.extension_beyond_last_fret;

        // widthAtDistance divides by the fretboard length
        if (!isPositive(fbLength)) {
            throw new Error('Fretboard length must be positive');
        }

        function widthAtDistance(dist) {
            const t = dist / fbLength;
            return neck.nut_width + t * (neck.heel_width - neck.nut_width);
        }

        const margin = 20.0;
        const svgWidth = fbLength + 2 * margin;
        const svgHeight = neck.heel_width + 2 * margin;

        let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" 
     width="${svgWidth.toFixed(2)}mm" height="${svgHeight.toFixed(2)}mm"
     viewBox="0 0 ${svgWidth.toFixed(2)} ${svgHeight.toFixed(2)}">
  <title>Stratocaster Fretboard - Scale ${fb.scale_length}mm</title>
  <style>
    .cut { stroke: ${COLORS.cut_through}; stroke-width: 0.2; fill: none; }
    .fret-slot { stroke: ${COLORS.engrave_deep}; stroke-width: ${fb.fret_width.toFixed(2)}; }
    .inlay { stroke: ${COLORS.engrave_shallow}; stroke-width: 0.2; fill: ${COLORS.engrave_shallow}; }
    .centerline { stroke: ${COLORS.centerline}; stroke-width: 0.1; stroke-dasharray: 5,3; }
  </style>
  <g transform="translate(${margin}, ${margin + neck.heel_width/2})">
`;

        // Outline
        const outline = new SVGPath();
        outline.moveTo(0, -neck.nut_width / 2)
               .lineTo(fbLength, -neck.heel_width / 2)
               .lineTo(fbLength, neck.heel_width / 2)
               .lineTo(0, neck.nut_width / 2)
               .close();
        svg += `    <path class="cut" d="${outline.build()}"/>\n`;

        // Centerline
        svg += `    <line class="centerline" x1="0" y1="0" x2="${fbLength.toFixed(2)}" y2="0"/>\n`;

        // Fret slots
        if (renderOptions.include_fret_slots) {
            svg += fretSlotsSVG(frets, widthAtDistance);
        }

        // Inlays
        if (renderOptions.include_inlays) {
            svg += inlaysSVG(fb, frets, widthAtDistance);
        }

        svg += `  </g>\n</svg>`;
        return svg;
    }

    function generateStratocasterBodyPath() {
        const body = spec.body;
        const hw = body.width / 2;      // 159mm half-width
        const neckW = body.neck_pocket_width / 2;  // 28mm
        const L = body.length;          // 400mm

        const path = new SVGPath();
        path.moveTo(neckW, 0);

        // Treble horn - deep cutaway curving up then back
        path.curveTo(neckW + 15, 10, neckW + 50, 40, neckW + 75, 70);
        path.curveTo(neckW + 95, 95, hw - 25, 110, hw - 10, 140);

        // Treble upper bout
        path.curveTo(hw + 5, 175, hw + 5, 210, hw - 10, 240);

        // Treble waist - deep inward curve
        path.curveTo(hw - 35, 270, hw - 40, 295, hw - 25, 320);

        // Treble lower bout
        path.curveTo(hw - 5, 355, hw - 20, 385, hw - 60, L - 5);

        // Bottom curve
        path.curveTo(hw - 100, L + 5, 50, L + 8, 0, L + 5);
        path.curveTo(-50, L + 8, -(hw - 100), L + 5, -(hw - 60), L - 5);

        // Bass lower bout
        path.curveTo(-(hw - 20), 385, -(hw - 5), 355, -(hw - 25), 320);

        // Bass waist
        path.curveTo(-(hw - 40), 295, -(hw - 35), 270, -(hw - 10), 240);

        // Bass upper bout
        path.curveTo(-(hw + 5), 210, -(hw + 5), 175, -(hw - 10), 140);

        // Bass horn - deeper/longer than treble (classic asymmetry)
        path.curveTo(-(hw - 25), 110, -(neckW + 105), 85, -(neckW + 85), 55);
        path.curveTo(-(neckW + 60), 30, -(neckW + 25), 8, -neckW, 0);

        path.lineTo(neckW, 0);
        path.close();
        return path.build();
    }

    function generateTelecasterBodyPath() {
        const body = spec.body;
        const hw = body.width / 2;
        const neckW = body.neck_pocket_width / 2;
        const L = body.length;

        const path = new SVGPath();

        // Start at neck pocket, treble side
        path.moveTo(neckW, 0);

        // Treble cutaway horn - single cutaway, curves up and around
        path.curveTo(neckW + 15, 8, neckW + 40, 25, neckW + 60, 50);
        path.curveTo(neckW + 85, 80, hw - 20, 100, hw - 5, 130);

        // Treble side - relatively straight down to lower bout
        path.curveTo(hw + 5, 170, hw + 5, 220, hw, 270);

        // Treble lower bout - gentle curve
        path.curveTo(hw - 5, 320, hw - 15, 360, hw - 40, L - 15);

        // Bottom - rounded corners, flatter than Strat
        path.curveTo(hw - 70, L + 5, 40, L + 10, 0, L + 5);
        path.curveTo(-40, L + 10, -(hw - 70), L + 5, -(hw - 40), L - 15);

        // Bass lower bout
        path.curveTo(-(hw - 15), 360, -(hw - 5), 320, -hw, 270);

        // Bass side - no cutaway, smooth curve up
        path.curveTo(-(hw + 5), 220, -(hw + 5), 170, -(hw - 5), 130);

        // Bass upper bout - no horn, rounded shoulder
        path.curveTo(-(hw - 20), 90, -(hw - 40), 50, -(hw - 70), 25);
        path.curveTo(-(hw - 100), 5, -(neckW + 20), 0, -neckW, 0);

        // Close back to start
        path.lineTo(neckW, 0);
        path.close();
        return path.build();
    }

    function generateBodyPath() {
        if (spec.body.shape === 'TELECASTER') {
            return generateTelecasterBodyPath();
        }
        return generateStratocasterBodyPath();
    }

    // Looks up a tremolo spacing by key; own keys only, so a stored value such
    // as "constructor" is rejected instead of resolving to an inherited member.
    function tremoloSpacingValue(key) {
        if (!Object.hasOwn(TREMOLO_SPACING, key)) {
            throw new Error(`Unknown tremolo spacing: ${key}`);
        }
        return TREMOLO_SPACING[key].value;
    }

    function generateBodySVG(view = 'top') {
        const body = spec.body;

        if (!body) {
            throw new Error('Missing body specification');
        }
        if (typeof body.width !== 'number' || !isPositive(body.width)) {
            throw new Error('Body width must be a positive number');
        }
        if (typeof body.length !== 'number' || !isPositive(body.length)) {
            throw new Error('Body length must be a positive number');
        }

        const margin = 30.0;
        const svgWidth = body.width + 2 * margin;
        const svgHeight = body.length + 2 * margin;
        const tremoloSpacing = tremoloSpacingValue(body.tremolo_spacing);

        let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     width="${svgWidth.toFixed(2)}mm" height="${svgHeight.toFixed(2)}mm"
     viewBox="0 0 ${svgWidth.toFixed(2)} ${svgHeight.toFixed(2)}">
  <title>Stratocaster Body - ${view.charAt(0).toUpperCase() + view.slice(1)} View</title>
  <style>
    .cut { stroke: ${COLORS.cut_through}; stroke-width: 0.25; fill: none; }
    .pocket { stroke: ${COLORS.engrave_deep}; stroke-width: 0.2; fill: none; }
    .shallow { stroke: ${COLORS.engrave_shallow}; stroke-width: 0.2; fill: none; }
    .reference { stroke: ${COLORS.reference}; stroke-width: 0.1; fill: none; }
    .centerline { stroke: ${COLORS.centerline}; stroke-width: 0.1; stroke-dasharray: 5,3; }
  </style>
  <g transform="translate(${margin + body.width/2}, ${margin})">
`;

        svg += `    <path class="cut" d="${generateBodyPath()}"/>\n`;
        svg += `    <line class="centerline" x1="0" y1="0" x2="0" y2="${body.length.toFixed(2)}"/>\n`;

        if (view === 'top') {
            // Neck pocket
            const npw = body.neck_pocket_width / 2;
            svg += `    <rect class="pocket" x="${(-npw).toFixed(2)}" y="-5" width="${body.neck_pocket_width.toFixed(2)}" height="${(body.neck_pocket_length + 5).toFixed(2)}" rx="3"/>\n`;

            // Pickup routes
            const pickupYPositions = [95, 145, 205];
            const pl = body.neck_pickup_length;
            const pw = body.neck_pickup_width;
            pickupYPositions.forEach((py, i) => {
                const angle = [0, 3, 5][i];
                if (angle) {
                    svg += `    <g transform="translate(0, ${py}) rotate(${angle})">\n`;
                    svg += `      <rect class="pocket" x="${(-pl/2).toFixed(2)}" y="${(-pw/2).toFixed(2)}" width="${pl.toFixed(2)}" height="${pw.toFixed(2)}" rx="2"/>\n`;
                    svg += `    </g>\n`;
                } else {
                    svg += `    <rect class="pocket" x="${(-pl/2).toFixed(2)}" y="${(py - pw/2).toFixed(2)}" width="${pl.toFixed(2)}" height="${pw.toFixed(2)}" rx="2"/>\n`;
                }
            });

            // Control cavity outline
            svg += `    <ellipse class="shallow" cx="60" cy="310" rx="45" ry="25" transform="rotate(-10, 60, 310)"/>\n`;

            // Bridge mounting
            const tremY = 230;
            const spacing = tremoloSpacing / 2;
            for (let i = 0; i < 6; i++) {
                const x = -spacing * 2.5 + i * (spacing * 5 / 5);
                svg += `    <circle class="reference" cx="${x.toFixed(2)}" cy="${tremY.toFixed(2)}" r="1.5"/>\n`;
            }

            // Bridge screws
            svg += `    <circle class="pocket" cx="${(-tremoloSpacing).toFixed(2)}" cy="${(tremY - 20).toFixed(2)}" r="2"/>\n`;
            svg += `    <circle class="pocket" cx="${tremoloSpacing.toFixed(2)}" cy="${(tremY - 20).toFixed(2)}" r="2"/>\n`;

            // Output jack
            svg += `    <circle class="pocket" cx="100" cy="350" r="5"/>\n`;
        } else {
            // Back view - tremolo spring cavity
            svg += `    <rect class="pocket" x="-45" y="220" width="90" height="50" rx="5"/>\n`;

            // Control cavity
            const ctrlPath = new SVGPath();
            ctrlPath.moveTo(20, 280)
                    .curveTo(30, 275, 80, 275, 100, 285)
                    .curveTo(110, 300, 110, 340, 100, 350)
                    .curveTo(80, 360, 30, 355, 20, 340)
                    .curveTo(10, 320, 10, 295, 20, 280)
                    .close();
            svg += `    <path class="pocket" d="${ctrlPath.build()}"/>\n`;
        }

        svg += `  </g>\n</svg>`;
        return svg;
    }

    function generateNeckProfileSVG() {
        const neck = spec.neck;

        if (!neck) {
            throw new Error('Missing neck specification');
        }
        if (typeof neck.heel_width !== 'number' || !isPositive(neck.heel_width)) {
            throw new Error('Heel width must be a positive number');
        }
        if (typeof neck.heel_thickness !== 'number' || !isPositive(neck.heel_thickness)) {
            throw new Error('Heel thickness must be a positive number');
        }

        const margin = 20.0;
        const svgWidth = neck.heel_width + 2 * margin;
        const svgHeight = neck.heel_thickness + 30 + 2 * margin;

        let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     width="${svgWidth.toFixed(2)}mm" height="${svgHeight.toFixed(2)}mm"
     viewBox="0 0 ${svgWidth.toFixed(2)} ${svgHeight.toFixed(2)}">
  <title>Neck Profile - ${neck.profile_shape} Shape</title>
  <style>
    .cut { stroke: ${COLORS.cut_through}; stroke-width: 0.2; fill: none; }
    .reference { stroke: ${COLORS.reference}; stroke-width: 0.1; stroke-dasharray: 2,2; }
  </style>
  <g transform="translate(${margin + neck.heel_width/2}, ${margin})">
`;

        const profiles = [
            { label: 'Nut', width: neck.nut_width, thickness: neck.nut_thickness, yOffset: 0 },
            { label: 'Heel', width: neck.heel_width, thickness: neck.heel_thickness, yOffset: neck.heel_thickness + 10 }
        ];

        profiles.forEach(({ label, width, thickness, yOffset }) => {
            const hw = width / 2;
            const profile = new SVGPath();
            profile.moveTo(-hw, yOffset);

            if (neck.profile_shape === 'C') {
                profile.curveTo(-hw, yOffset + thickness * 0.7, -hw * 0.2, yOffset + thickness, 0, yOffset + thickness);
                profile.curveTo(hw * 0.2, yOffset + thickness, hw, yOffset + thickness * 0.7, hw, yOffset);
            } else if (neck.profile_shape === 'D') {
                profile.curveTo(-hw, yOffset + thickness * 0.5, -hw * 0.3, yOffset + thickness, 0, yOffset + thickness);
                profile.curveTo(hw * 0.3, yOffset + thickness, hw, yOffset + thickness * 0.5, hw, yOffset);
            } else if (neck.profile_shape === 'V') {
                profile.lineTo(-hw * 0.1, yOffset + thickness * 0.6);
                profile.lineTo(0, yOffset + thickness);
                profile.lineTo(hw * 0.1, yOffset + thickness * 0.6);
                profile.lineTo(hw, yOffset);
            } else { // U
                profile.lineTo(-hw, yOffset + thickness * 0.8);
                profile.curveTo(-hw * 0.5, yOffset + thickness, hw * 0.5, yOffset + thickness, hw, yOffset + thickness * 0.8);
                profile.lineTo(hw, yOffset);
            }
            profile.close();

            svg += `    <!-- ${label} profile -->\n`;
            svg += `    <path class="cut" d="${profile.build()}"/>\n`;

            // Fretboard radius arc
            // A radius smaller than the half-width has no real arc (sqrt of a
            // negative number), so it is rejected rather than drawn as NaN.
            const radius = neck.fretboard_radius_nut;
            if (typeof radius !== 'number' || !isAtLeast(radius, hw)) {
                throw new Error(`Fretboard radius must be at least half the ${label.toLowerCase()} width (${hw.toFixed(2)} mm)`);
            }
            const arcDrop = radius - Math.sqrt(radius * radius - hw * hw);
            svg += `    <path class="reference" d="M ${(-hw).toFixed(2)} ${yOffset.toFixed(2)} Q 0 ${(yOffset - arcDrop).toFixed(2)} ${hw.toFixed(2)} ${yOffset.toFixed(2)}"/>\n`;
        });

        svg += `  </g>\n</svg>`;
        return svg;
    }

    function generateHeadstockSVG() {
        const hs = spec.headstock;
        const neck = spec.neck;
        const margin = 20.0;
        const svgWidth = hs.width + 2 * margin;
        const svgHeight = hs.length + 50 + 2 * margin;

        let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     width="${svgWidth.toFixed(2)}mm" height="${svgHeight.toFixed(2)}mm"
     viewBox="0 0 ${svgWidth.toFixed(2)} ${svgHeight.toFixed(2)}">
  <title>Stratocaster Headstock Template</title>
  <style>
    .cut { stroke: ${COLORS.cut_through}; stroke-width: 0.2; fill: none; }
    .drill { stroke: ${COLORS.engrave_deep}; stroke-width: 0.2; fill: none; }
    .centerline { stroke: ${COLORS.centerline}; stroke-width: 0.1; stroke-dasharray: 5,3; }
  </style>
  <g transform="translate(${margin + hs.width/2}, ${margin + hs.length})">
`;

        const hw = hs.width / 2;
        const nw = neck.nut_width / 2;

        const path = new SVGPath();
        path.moveTo(-nw, 0);
        path.curveTo(-nw - 5, -20, -hw + 10, -40, -hw, -80);
        path.curveTo(-hw - 5, -120, -hw + 10, -hs.length + 20, -hw + 20, -hs.length);
        path.curveTo(-hw + 40, -hs.length - 10, hw - 40, -hs.length - 10, hw - 20, -hs.length);
        path.curveTo(hw - 10, -hs.length + 20, hw + 5, -120, hw, -80);
        path.curveTo(hw - 10, -40, nw + 5, -20, nw, 0);
        path.close();

        svg += `    <path class="cut" d="${path.build()}"/>\n`;
        svg += `    <line class="centerline" x1="0" y1="10" x2="0" y2="${(-hs.length - 10).toFixed(2)}"/>\n`;

        // Tuner holes
        const tunerSpacing = 25.0;
        const tunerOffsetX = 28.0;
        for (let i = 0; i < 6; i++) {
            const y = -30 - i * tunerSpacing;
            svg += `    <circle class="drill" cx="${(-tunerOffsetX).toFixed(1)}" cy="${y.toFixed(1)}" r="${(hs.tuner_hole_diameter/2).toFixed(1)}"/>\n`;
        }

        // Nut slot reference
        svg += `    <line class="centerline" x1="${(-nw).toFixed(2)}" y1="0" x2="${nw.toFixed(2)}" y2="0"/>\n`;

        svg += `  </g>\n</svg>`;
        return svg;
    }

    function generateSpecJSON() {
        const frets = allFretPositions(spec.fretboard.scale_length, spec.fretboard.num_frets);
        const fretObj = {};
        frets.forEach(f => fretObj[`fret_${f.fret}`] = f.position);

        return JSON.stringify({
            format_version: '1.0',
            units: 'mm',
            scale_length_inches: Math.round(spec.fretboard.scale_length / 25.4 * 100) / 100,
            specification: {
                neck: spec.neck,
                fretboard: spec.fretboard,
                body: {
                    ...spec.body,
                    tremolo_spacing_mm: tremoloSpacingValue(spec.body.tremolo_spacing)
                },
                headstock: spec.headstock
            },
            fret_positions: fretObj
        }, null, 2);
    }

    // One entry per template: preview tab id / download type -> generator and
    // export file name. Shared by the preview, the single downloads and the ZIP.
    const SVG_TEMPLATES = {
        fretboard: { filename: 'stratocaster_fretboard.svg', generate: () => generateFretboardSVG() },
        body_top: { filename: 'stratocaster_body_top.svg', generate: () => generateBodySVG('top') },
        body_back: { filename: 'stratocaster_body_back.svg', generate: () => generateBodySVG('back') },
        neck: { filename: 'stratocaster_neck_profiles.svg', generate: () => generateNeckProfileSVG() },
        headstock: { filename: 'stratocaster_headstock.svg', generate: () => generateHeadstockSVG() }
    };

    // ============================================================
    // UI GENERATION
    // ============================================================


    function createSelectRow(label, id, options, selected) {
        const optionsHtml = Object.entries(options).map(([key, opt]) => 
            `<option value="${key}" ${key === selected ? 'selected' : ''}>${opt.label || opt}</option>`
        ).join('');
        return `
            <div class="param-row">
                <label for="${id}">${label}</label>
                <select id="${id}">${optionsHtml}</select>
            </div>
        `;
    }


    function renderSidebar() {
        const sidebar = document.getElementById('sidebar');
        if (!sidebar) {
            console.error('Sidebar element not found');
            return;
        }

        sidebar.innerHTML = `
            <div class="logo">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z"/></svg>
                <h1>Strat CAD Generator</h1>
            </div>

            <div class="section" id="section-scale">
                <div class="section-header" onclick="toggleSection('section-scale')">
                    <h2>Scale & Fretboard</h2>
                    <span class="toggle">▼</span>
                </div>
                <div class="section-content">
                    ${createParamRow('Scale Length', 'scale_length', spec.fretboard.scale_length)}
                    ${createParamRow('Number of Frets', 'num_frets', spec.fretboard.num_frets, '', 19, 24, 1)}
                    ${createParamRow('Nut Width', 'nut_width', spec.neck.nut_width)}
                    ${createParamRow('Heel Width', 'heel_width', spec.neck.heel_width)}
                    ${createParamRow('Fret Slot Width', 'fret_width', spec.fretboard.fret_width)}
                    ${createParamRow('Fretboard Radius', 'fb_radius', spec.neck.fretboard_radius_nut)}
                    ${createCheckboxRow('Include Fret Slots', 'include_fret_slots', renderOptions.include_fret_slots)}
                    ${createCheckboxRow('Include Inlays', 'include_inlays', renderOptions.include_inlays)}
                </div>
            </div>

            <div class="section" id="section-neck">
                <div class="section-header" onclick="toggleSection('section-neck')">
                    <h2>Neck Profile</h2>
                    <span class="toggle">▼</span>
                </div>
                <div class="section-content">
                    ${createSelectRow('Profile Shape', 'profile_shape', {
                        'C': { label: 'C - Classic' },
                        'D': { label: 'D - Flat Back' },
                        'V': { label: 'V - Vintage' },
                        'U': { label: 'U - Chunky' }
                    }, spec.neck.profile_shape)}
                    ${createParamRow('Nut Thickness', 'nut_thickness', spec.neck.nut_thickness)}
                    ${createParamRow('Heel Thickness', 'heel_thickness', spec.neck.heel_thickness)}
                </div>
            </div>

            <div class="section" id="section-body">
                <div class="section-header" onclick="toggleSection('section-body')">
                    <h2>Body</h2>
                    <span class="toggle">▼</span>
                </div>
                <div class="section-content">
                    ${createSelectRow('Body Shape', 'body_shape', BODY_SHAPES, spec.body.shape)}
                    ${createParamRow('Body Thickness', 'body_thickness', spec.body.thickness)}
                    ${createParamRow('Body Width', 'body_width', spec.body.width)}
                    ${createParamRow('Body Length', 'body_length', spec.body.length)}
                    ${createSelectRow('Tremolo Spacing', 'tremolo_spacing', TREMOLO_SPACING, spec.body.tremolo_spacing)}
                    ${createParamRow('Neck Pocket Length', 'neck_pocket_length', spec.body.neck_pocket_length)}
                    ${createParamRow('Neck Pocket Width', 'neck_pocket_width', spec.body.neck_pocket_width)}
                    ${createParamRow('Pickup Length', 'pickup_length', spec.body.neck_pickup_length)}
                    ${createParamRow('Pickup Width', 'pickup_width', spec.body.neck_pickup_width)}
                </div>
            </div>

            <div class="section" id="section-headstock">
                <div class="section-header" onclick="toggleSection('section-headstock')">
                    <h2>Headstock</h2>
                    <span class="toggle">▼</span>
                </div>
                <div class="section-content">
                    ${createParamRow('Headstock Length', 'hs_length', spec.headstock.length)}
                    ${createParamRow('Headstock Width', 'hs_width', spec.headstock.width)}
                    ${createParamRow('Tuner Hole Diameter', 'tuner_hole', spec.headstock.tuner_hole_diameter)}
                </div>
            </div>

            <div class="export-section">
                <h3>Saved Designs</h3>
                <div class="preset-controls">
                    <select id="preset-select" style="width: 100%; margin-bottom: 0.5rem; padding: 0.5rem; background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border); border-radius: 6px;">
                        <option value="">-- Load a saved design --</option>
                    </select>
                    <div class="export-buttons">
                        <button class="btn btn-secondary" onclick="promptSavePreset()">Save Design</button>
                        <button class="btn btn-secondary" onclick="promptDeletePreset()">Delete</button>
                        <button class="btn btn-secondary btn-full" onclick="confirmReset()">Reset to Defaults</button>
                    </div>
                </div>
            </div>

            <div class="export-section">
                <h3>Export Templates</h3>
                <div class="export-buttons">
                    <button class="btn btn-primary" onclick="downloadSVG('fretboard')">Fretboard SVG</button>
                    <button class="btn btn-primary" onclick="downloadSVG('body_top')">Body Top SVG</button>
                    <button class="btn btn-primary" onclick="downloadSVG('body_back')">Body Back SVG</button>
                    <button class="btn btn-primary" onclick="downloadSVG('neck')">Neck Profile SVG</button>
                    <button class="btn btn-primary" onclick="downloadSVG('headstock')">Headstock SVG</button>
                    <button class="btn btn-secondary" onclick="downloadJSON()">JSON Spec</button>
                    <button class="btn btn-secondary btn-full" onclick="downloadAll()">Download All (ZIP)</button>
                </div>
                <div class="color-legend">
                    <div class="legend-item"><div class="legend-swatch" style="background: ${COLORS.cut_through}"></div>Cut Through</div>
                    <div class="legend-item"><div class="legend-swatch" style="background: ${COLORS.engrave_deep}"></div>Deep Pocket</div>
                    <div class="legend-item"><div class="legend-swatch" style="background: ${COLORS.engrave_shallow}"></div>Shallow Engrave</div>
                    <div class="legend-item"><div class="legend-swatch" style="background: ${COLORS.centerline}"></div>Reference</div>
                </div>
            </div>

            <div class="fret-table" id="fret-table"></div>
        `;

        // Add event listeners
        document.querySelectorAll('input, select').forEach(el => {
            el.addEventListener('change', handleParamChange);
            el.addEventListener('input', handleParamChange);
        });

        updateFretTable();
    }

    function toggleSection(sectionId) {
        document.getElementById(sectionId).classList.toggle('collapsed');
    }

    function handleParamChange(e) {
        if (!e?.target) {
            console.error('Invalid event in handleParamChange');
            return;
        }

        const id = e.target.id;
        if (!id) {
            return; // Ignore elements without IDs
        }

        let value;
        if (e.target.type === 'checkbox') {
            value = e.target.checked;
        } else if (e.target.type === 'number') {
            const parsed = Number.parseFloat(e.target.value);
            if (Number.isNaN(parsed)) {
                console.warn(`Invalid number value for ${id}: "${e.target.value}"`);
                return; // Don't update with NaN values
            }
            value = parsed;
        } else {
            value = e.target.value;
        }

        // Update spec
        const mappings = {
            scale_length: () => spec.fretboard.scale_length = value,
            num_frets: () => spec.fretboard.num_frets = value,
            nut_width: () => spec.neck.nut_width = value,
            heel_width: () => spec.neck.heel_width = value,
            fret_width: () => spec.fretboard.fret_width = value,
            fb_radius: () => spec.neck.fretboard_radius_nut = value,
            profile_shape: () => spec.neck.profile_shape = value,
            nut_thickness: () => spec.neck.nut_thickness = value,
            heel_thickness: () => spec.neck.heel_thickness = value,
            body_shape: () => spec.body.shape = value,
            body_thickness: () => spec.body.thickness = value,
            body_width: () => spec.body.width = value,
            body_length: () => spec.body.length = value,
            tremolo_spacing: () => spec.body.tremolo_spacing = value,
            neck_pocket_length: () => spec.body.neck_pocket_length = value,
            neck_pocket_width: () => spec.body.neck_pocket_width = value,
            pickup_length: () => { spec.body.neck_pickup_length = value; spec.body.middle_pickup_length = value; spec.body.bridge_pickup_length = value; },
            pickup_width: () => { spec.body.neck_pickup_width = value; spec.body.middle_pickup_width = value; spec.body.bridge_pickup_width = value; },
            hs_length: () => spec.headstock.length = value,
            hs_width: () => spec.headstock.width = value,
            tuner_hole: () => spec.headstock.tuner_hole_diameter = value,
            include_fret_slots: () => renderOptions.include_fret_slots = value,
            include_inlays: () => renderOptions.include_inlays = value
        };

        if (mappings[id]) {
            mappings[id]();
            saveToLocalStorage();
            updatePreview();
            if (id === 'scale_length' || id === 'num_frets') {
                updateFretTable();
            }
        }
    }

    function updateFretTable() {
        const fretTableEl = document.getElementById('fret-table');
        if (!fretTableEl) {
            console.warn('Fret table element not found');
            return;
        }

        let frets;
        try {
            frets = allFretPositions(spec.fretboard.scale_length, spec.fretboard.num_frets);
        } catch (e) {
            console.error('Error calculating fret positions:', e.message);
            fretTableEl.innerHTML = `<h3>Fret Positions</h3><p style="color: var(--accent);">Error: ${escapeXml(e.message)}</p>`;
            return;
        }

        let html = `<h3>Fret Positions</h3><table>
            <tr><th>Fret</th><th>From Nut</th><th>Remaining</th></tr>`;

        // A fret position is always short of the scale length, so the
        // remaining distance cannot go negative.
        frets.forEach(({ fret, position }) => {
            const remaining = (spec.fretboard.scale_length - position).toFixed(2);
            html += `<tr><td>${fret}</td><td>${position.toFixed(2)} mm</td><td>${remaining} mm</td></tr>`;
        });

        html += '</table>';
        fretTableEl.innerHTML = html;
    }

    function renderTabs() {
        const tabs = [
            { id: 'fretboard', label: 'Fretboard' },
            { id: 'body_top', label: 'Body (Top)' },
            { id: 'body_back', label: 'Body (Back)' },
            { id: 'neck', label: 'Neck Profile' },
            { id: 'headstock', label: 'Headstock' }
        ];

        document.getElementById('preview-tabs').innerHTML = tabs.map(tab =>
            `<button class="tab-btn ${tab.id === activeTab ? 'active' : ''}" onclick="setActiveTab('${tab.id}')">${tab.label}</button>`
        ).join('');
    }

    function setActiveTab(tabId) {
        activeTab = tabId;
        renderTabs();
        updatePreview();
    }

    function updatePreview() {
        const previewContainer = document.getElementById('preview-container');
        if (!previewContainer) {
            console.error('Preview container element not found');
            return;
        }

        // An unknown tab (not reachable from the tab buttons) shows the fretboard.
        const template = Object.hasOwn(SVG_TEMPLATES, activeTab)
            ? SVG_TEMPLATES[activeTab]
            : SVG_TEMPLATES.fretboard;

        let svg;
        try {
            svg = template.generate();
        } catch (e) {
            console.error('Error generating SVG:', e.message);
            svg = errorSVG(e.message);
        }
        previewContainer.innerHTML = svg;
    }

    // ============================================================
    // DOWNLOAD FUNCTIONS
    // ============================================================

    function downloadBlob(content, filename, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    }

    // Nothing is downloaded when the template cannot be generated: the user
    // gets the reason instead of a file that looks like a cutting template.
    function downloadSVG(type) {
        if (!Object.hasOwn(SVG_TEMPLATES, type)) {
            console.error(`Unknown template type: ${type}`);
            return;
        }
        const template = SVG_TEMPLATES[type];
        let svg;
        try {
            svg = template.generate();
        } catch (e) {
            console.error(`Error generating ${template.filename}:`, e.message);
            alert(`Cannot export ${template.filename}: ${e.message}`);
            return;
        }
        downloadBlob(svg, template.filename, 'image/svg+xml');
    }

    function downloadJSON() {
        let json;
        try {
            json = generateSpecJSON();
        } catch (e) {
            console.error('Error generating spec JSON:', e.message);
            alert(`Cannot export stratocaster_spec.json: ${e.message}`);
            return;
        }
        downloadBlob(json, 'stratocaster_spec.json', 'application/json');
    }

    async function downloadAll() {
        const SCRIPT_LOAD_TIMEOUT = 10000; // 10 seconds timeout

        // Dynamic import of JSZip from CDN
        if (window.JSZip === undefined) {
            let timeoutId;
            try {
                const script = document.createElement('script');
                script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';

                const loadPromise = new Promise((resolve, reject) => {
                    script.onload = resolve;
                    script.onerror = () => reject(new Error('Failed to load JSZip library from CDN'));
                });

                const timeoutPromise = new Promise((_, reject) => {
                    timeoutId = setTimeout(() => reject(new Error('Timeout loading JSZip library')), SCRIPT_LOAD_TIMEOUT);
                });

                document.head.appendChild(script);

                await Promise.race([loadPromise, timeoutPromise]);

                // Verify JSZip is now available
                if (window.JSZip === undefined) {
                    throw new Error('JSZip library failed to initialize');
                }
            } catch (e) {
                console.error('Error loading JSZip:', e.message);
                alert(`Failed to download ZIP: ${e.message}. Please try downloading files individually.`);
                return;
            } finally {
                clearTimeout(timeoutId);
            }
        }

        // Generate every file first. A file that cannot be generated is left
        // out of the archive and named in a message, never dropped silently.
        const files = Object.values(SVG_TEMPLATES).concat([
            { filename: 'stratocaster_spec.json', generate: () => generateSpecJSON() }
        ]);
        const generated = [];
        const failures = [];
        for (const { filename, generate } of files) {
            try {
                generated.push({ filename, content: generate() });
            } catch (e) {
                console.error(`Error generating ${filename}:`, e.message);
                failures.push(`${filename}: ${e.message}`);
            }
        }

        if (generated.length === 0) {
            alert(`Cannot create ZIP file, no template could be generated:\n${failures.join('\n')}`);
            return;
        }

        try {
            const zip = new window.JSZip();
            generated.forEach(({ filename, content }) => zip.file(filename, content));
            const content = await zip.generateAsync({ type: 'blob' });
            downloadBlob(content, 'stratocaster_templates.zip', 'application/zip');
        } catch (e) {
            console.error('Error creating ZIP file:', e.message);
            alert(`Failed to create ZIP file: ${e.message}`);
            return;
        }

        if (failures.length > 0) {
            alert(`The ZIP file is incomplete. Not included:\n${failures.join('\n')}`);
        }
    }

    // ============================================================
    // PRESET UI HANDLERS
    // ============================================================

    function updatePresetDropdown() {
        const select = document.getElementById('preset-select');
        if (!select) return;
        const presets = getPresetList();
        select.innerHTML = '<option value="">-- Load a saved design --</option>' +
            presets.map(p => `<option value="${p.name}">${p.name}</option>`).join('');
    }

    function promptSavePreset() {
        const name = prompt('Enter a name for this design:');
        if (name?.trim()) {
            if (savePreset(name.trim())) {
                updatePresetDropdown();
                alert(`Design "${name.trim()}" saved!`);
            }
        }
    }

    function promptDeletePreset() {
        const select = document.getElementById('preset-select');
        const name = select ? select.value : '';
        if (!name) {
            alert('Please select a design to delete first.');
            return;
        }
        if (confirm(`Delete design "${name}"?`)) {
            deletePreset(name);
            updatePresetDropdown();
        }
    }

    function confirmReset() {
        if (confirm('Reset all parameters to factory defaults?')) {
            resetToDefaults();
            renderSidebar();
            renderTabs();
            updatePreview();
        }
    }

    function handlePresetSelect(e) {
        const name = e.target.value;
        if (name && loadPreset(name)) {
            renderSidebar();
            renderTabs();
            updatePreview();
        }
    }

    // ============================================================
    // INITIALIZATION
    // ============================================================

    document.addEventListener('DOMContentLoaded', () => {
        loadFromLocalStorage();
        renderSidebar();
        renderTabs();
        updatePreview();
        updatePresetDropdown();

        // Add preset select listener
        const presetSelect = document.getElementById('preset-select');
        if (presetSelect) {
            presetSelect.addEventListener('change', handlePresetSelect);
        }
    });

    // Every top-level function is a property of window, as it was when this
    // was an inline classic script (inline event handlers call them).
    Object.assign(window, {
        isPositive,
        isAtLeast,
        fretSlotsSVG,
        inlaysSVG,
        saveToLocalStorage,
        loadFromLocalStorage,
        deepMerge,
        getPresetList,
        savePreset,
        loadPreset,
        deletePreset,
        resetToDefaults,
        fretPosition,
        allFretPositions,
        escapeXml,
        errorSVG,
        generateFretboardSVG,
        generateStratocasterBodyPath,
        generateTelecasterBodyPath,
        generateBodyPath,
        tremoloSpacingValue,
        generateBodySVG,
        generateNeckProfileSVG,
        generateHeadstockSVG,
        generateSpecJSON,
        createParamRow,
        createSelectRow,
        createCheckboxRow,
        renderSidebar,
        toggleSection,
        handleParamChange,
        updateFretTable,
        renderTabs,
        setActiveTab,
        updatePreview,
        downloadBlob,
        downloadSVG,
        downloadJSON,
        downloadAll,
        updatePresetDropdown,
        promptSavePreset,
        promptDeletePreset,
        confirmReset,
        handlePresetSelect,
    });

    // The script's state, for web-tests/ (the page does not use it).
    return () => ({ spec, renderOptions, SVGPath, SVG_TEMPLATES, DEFAULT_SPEC });
};
