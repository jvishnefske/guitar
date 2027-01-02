// Tests for the parametric guitar CAD generator page (docs/index.html).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { loadPage, plain } from './harness.mjs';

const PAGE = 'docs/index.html';

const SVG_NAMES = [
    'stratocaster_fretboard.svg',
    'stratocaster_body_top.svg',
    'stratocaster_body_back.svg',
    'stratocaster_neck_profiles.svg',
    'stratocaster_headstock.svg',
];

// The sidebar's contents are rendered through innerHTML, which the fake DOM
// does not parse, so the two elements the script looks up in it are added.
function loadCad(options) {
    const page = loadPage(PAGE, options);
    page.document.add('fret-table');
    page.document.add('preset-select', 'select');
    return page;
}

function spec(page) {
    return page.state().spec;
}

function assertWellFormedTemplate(svg) {
    assert.match(svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.match(svg, /<\/svg>$/);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
}

function numberInput(id, value) {
    return { target: { id, type: 'number', value } };
}

class FakeJSZip {
    static instances = [];
    static failGenerate = false;
    constructor() {
        this.files = {};
        FakeJSZip.instances.push(this);
    }
    file(name, content) {
        this.files[name] = content;
    }
    async generateAsync() {
        if (FakeJSZip.failGenerate) {
            throw new Error('out of memory');
        }
        return 'zip-bytes';
    }
}

function freshJSZip() {
    FakeJSZip.instances = [];
    FakeJSZip.failGenerate = false;
    return FakeJSZip;
}

describe('fretPosition', () => {
    const { fretPosition } = loadCad().window;

    test('follows the equal temperament rule', () => {
        assert.equal(fretPosition(647.7, 0), 0);
        assert.equal(fretPosition(647.7, 12), 323.85);
        assert.equal(fretPosition(647.7, 1), 36.35);
        assert.equal(fretPosition(647.7, 24), 485.78);
    });

    test('rejects an invalid scale length', () => {
        assert.throws(() => fretPosition(NaN, 1), /Scale length must be a valid number/);
        assert.throws(() => fretPosition('647.7', 1), /Scale length must be a valid number/);
        assert.throws(() => fretPosition(null, 1), /Scale length must be a valid number/);
        assert.throws(() => fretPosition(0, 1), /Scale length must be positive/);
        assert.throws(() => fretPosition(-25.5, 1), /Scale length must be positive/);
    });

    test('rejects an invalid fret number', () => {
        assert.throws(() => fretPosition(647.7, NaN), /Fret number must be a valid number/);
        assert.throws(() => fretPosition(647.7, '3'), /Fret number must be a valid number/);
        assert.throws(() => fretPosition(647.7, -1), /Fret number must be non-negative/);
        assert.throws(() => fretPosition(647.7, 1.5), /Fret number must be an integer/);
    });

    test('rejects a result that is not finite', () => {
        assert.throws(() => fretPosition(Infinity, 3), /Invalid fret position calculated for fret 3/);
    });
});

describe('allFretPositions', () => {
    const { allFretPositions } = loadCad().window;

    test('returns the nut and every fret', () => {
        const frets = plain(allFretPositions(647.7, 22));
        assert.equal(frets.length, 23);
        assert.deepEqual(frets[0], { fret: 0, position: 0 });
        assert.deepEqual(frets[12], { fret: 12, position: 323.85 });
        assert.equal(frets[22].fret, 22);
    });

    test('accepts the bounds', () => {
        assert.equal(allFretPositions(647.7, 0).length, 1);
        assert.equal(allFretPositions(647.7, 36).length, 37);
    });

    test('rejects a fret count that is not a whole number in range', () => {
        const message = /Number of frets must be a whole number between 0 and 36/;
        for (const numFrets of [-1, 22.5, 37, 22222222, NaN, Infinity, undefined, null, '22']) {
            assert.throws(() => allFretPositions(647.7, numFrets), message, `numFrets = ${numFrets}`);
        }
    });

    test('reports an invalid scale length', () => {
        assert.throws(() => allFretPositions(0, 22), /Scale length must be positive/);
    });
});

describe('SVGPath', () => {
    test('builds path data from the drawing commands', () => {
        const SVGPath = loadCad().state().SVGPath;
        const path = new SVGPath()
            .moveTo(0, 1.5)
            .lineTo(10, -2)
            .curveTo(1, 2, 3, 4, 5, 6)
            .arcTo(7, 8, 30, true, false, 9, 10)
            .arcTo(7, 8, 0, false, true, 0, 1.5)
            .close();
        assert.equal(
            path.build(),
            'M 0.000 1.500 L 10.000 -2.000 C 1.000 2.000 3.000 4.000 5.000 6.000 ' +
                'A 7.000 8.000 30.0 1 0 9.000 10.000 A 7.000 8.000 0.0 0 1 0.000 1.500 Z',
        );
    });
});

describe('SVG generators', () => {
    test('default specification produces every template', () => {
        const page = loadCad();
        const svgs = Object.values(page.state().SVG_TEMPLATES).map((template) => template.generate());
        assert.equal(svgs.length, 5);
        svgs.forEach(assertWellFormedTemplate);
        assert.deepEqual(
            Object.values(page.state().SVG_TEMPLATES).map((template) => template.filename),
            SVG_NAMES,
        );
    });

    test('fretboard draws one slot per fret and the inlays', () => {
        const page = loadCad();
        const svg = page.window.generateFretboardSVG();
        assert.equal(svg.match(/class="fret-slot"/g).length, 22);
        // 8 single dots and a double dot at the 12th fret
        assert.equal(svg.match(/class="inlay"/g).length, 10);

        page.state().renderOptions.include_fret_slots = false;
        page.state().renderOptions.include_inlays = false;
        const bare = page.window.generateFretboardSVG();
        assertWellFormedTemplate(bare);
        assert.doesNotMatch(bare, /class="fret-slot"|class="inlay"/);
    });

    test('fretboard leaves out inlays beyond the last fret', () => {
        const page = loadCad();
        spec(page).fretboard.num_frets = 5;
        const svg = page.window.generateFretboardSVG();
        assertWellFormedTemplate(svg);
        assert.equal(svg.match(/class="fret-slot"/g).length, 5);
        assert.equal(svg.match(/class="inlay"/g).length, 2);
    });

    test('fretboard rejects an unusable specification', () => {
        const page = loadCad();
        const { generateFretboardSVG } = page.window;

        spec(page).fretboard.scale_length = 0;
        assert.throws(generateFretboardSVG, /Scale length must be positive/);

        page.window.resetToDefaults();
        spec(page).fretboard.num_frets = 1000;
        assert.throws(generateFretboardSVG, /Number of frets must be a whole number/);

        page.window.resetToDefaults();
        spec(page).fretboard.num_frets = 0;
        spec(page).fretboard.extension_beyond_last_fret = 0;
        assert.throws(generateFretboardSVG, /Fretboard length must be positive/);

        page.window.resetToDefaults();
        spec(page).fretboard.extension_beyond_last_fret = undefined;
        assert.throws(generateFretboardSVG, /Fretboard length must be positive/);

        page.window.resetToDefaults();
        spec(page).neck = null;
        assert.throws(generateFretboardSVG, /Missing fretboard or neck specification/);

        page.window.resetToDefaults();
        spec(page).fretboard = undefined;
        assert.throws(generateFretboardSVG, /Missing fretboard or neck specification/);
    });

    test('body draws both views and both shapes', () => {
        const page = loadCad();
        const { generateBodySVG } = page.window;
        const top = generateBodySVG();
        const back = generateBodySVG('back');
        assertWellFormedTemplate(top);
        assertWellFormedTemplate(back);
        assert.match(top, /Top View/);
        assert.match(back, /Back View/);
        assert.notEqual(top, back);

        spec(page).body.shape = 'TELECASTER';
        const telecaster = generateBodySVG('top');
        assertWellFormedTemplate(telecaster);
        assert.notEqual(telecaster, top);
    });

    test('body uses the selected tremolo spacing', () => {
        const page = loadCad();
        spec(page).body.tremolo_spacing = 'VINTAGE';
        assert.match(page.window.generateBodySVG('top'), /cx="52\.50"/);
        spec(page).body.tremolo_spacing = 'MODERN_METRIC';
        assert.match(page.window.generateBodySVG('top'), /cx="56\.00"/);
    });

    test('body rejects an unusable specification', () => {
        const page = loadCad();
        const { generateBodySVG } = page.window;

        for (const width of [0, -318, NaN, '318', undefined]) {
            page.window.resetToDefaults();
            spec(page).body.width = width;
            assert.throws(() => generateBodySVG('top'), /Body width must be a positive number/, `width = ${width}`);
        }
        for (const length of [0, -400, NaN, '400', undefined]) {
            page.window.resetToDefaults();
            spec(page).body.length = length;
            assert.throws(() => generateBodySVG('back'), /Body length must be a positive number/, `length = ${length}`);
        }
        for (const spacing of ['FLOYD', '', undefined, 'constructor', 'toString']) {
            page.window.resetToDefaults();
            spec(page).body.tremolo_spacing = spacing;
            assert.throws(() => generateBodySVG('top'), /Unknown tremolo spacing/, `spacing = ${spacing}`);
        }

        page.window.resetToDefaults();
        spec(page).body = null;
        assert.throws(() => generateBodySVG('top'), /Missing body specification/);
    });

    test('neck profile draws every profile shape', () => {
        const page = loadCad();
        const svgs = ['C', 'D', 'V', 'U'].map((shape) => {
            spec(page).neck.profile_shape = shape;
            const svg = page.window.generateNeckProfileSVG();
            assertWellFormedTemplate(svg);
            assert.match(svg, new RegExp(`Neck Profile - ${shape} Shape`));
            assert.equal(svg.match(/class="reference"/g).length, 2);
            return svg;
        });
        assert.equal(new Set(svgs).size, 4);
    });

    test('neck profile accepts a radius equal to the half-width', () => {
        const page = loadCad();
        spec(page).neck.fretboard_radius_nut = 28;
        assertWellFormedTemplate(page.window.generateNeckProfileSVG());
    });

    test('neck profile rejects an unusable specification', () => {
        const page = loadCad();
        const { generateNeckProfileSVG } = page.window;

        for (const width of [0, -56, NaN, '56', undefined]) {
            page.window.resetToDefaults();
            spec(page).neck.heel_width = width;
            assert.throws(generateNeckProfileSVG, /Heel width must be a positive number/, `width = ${width}`);
        }
        for (const thickness of [0, -25, NaN, '25', undefined]) {
            page.window.resetToDefaults();
            spec(page).neck.heel_thickness = thickness;
            assert.throws(generateNeckProfileSVG, /Heel thickness must be a positive number/, `thickness = ${thickness}`);
        }

        // The arc of a radius below the half-width is the square root of a
        // negative number: 21.5 mm at the nut, 28 mm at the heel.
        page.window.resetToDefaults();
        spec(page).neck.fretboard_radius_nut = 20;
        assert.throws(generateNeckProfileSVG, /Fretboard radius must be at least half the nut width \(21\.50 mm\)/);
        spec(page).neck.fretboard_radius_nut = 25;
        assert.throws(generateNeckProfileSVG, /Fretboard radius must be at least half the heel width \(28\.00 mm\)/);
        for (const radius of [0, -241.3, NaN, '241.3', undefined]) {
            spec(page).neck.fretboard_radius_nut = radius;
            assert.throws(generateNeckProfileSVG, /Fretboard radius must be at least half/, `radius = ${radius}`);
        }

        page.window.resetToDefaults();
        spec(page).neck = null;
        assert.throws(generateNeckProfileSVG, /Missing neck specification/);
    });

    test('specification JSON carries the fret positions and tremolo spacing', () => {
        const page = loadCad();
        const json = JSON.parse(page.window.generateSpecJSON());
        assert.equal(json.units, 'mm');
        assert.equal(json.scale_length_inches, 25.5);
        assert.equal(json.fret_positions.fret_0, 0);
        assert.equal(json.fret_positions.fret_12, 323.85);
        assert.equal(Object.keys(json.fret_positions).length, 23);
        assert.equal(json.specification.body.tremolo_spacing_mm, 55.5625);
        assert.deepEqual(json.specification.neck, plain(spec(page).neck));

        spec(page).body.tremolo_spacing = 'FLOYD';
        assert.throws(page.window.generateSpecJSON, /Unknown tremolo spacing: FLOYD/);
    });
});

describe('error placeholder', () => {
    const { escapeXml, errorSVG } = loadCad().window;

    test('escapeXml escapes markup characters', () => {
        assert.equal(escapeXml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
        assert.equal(escapeXml(42), '42');
    });

    test('errorSVG is a standalone SVG with the escaped message', () => {
        const svg = errorSVG('bad <value>');
        assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
        assert.match(svg, /Error: bad &lt;value&gt;<\/text><\/svg>$/);
    });
});

describe('handleParamChange', () => {
    test('a number input updates the specification, storage and preview', () => {
        const page = loadCad();
        page.window.handleParamChange(numberInput('body_width', '330.5'));
        assert.equal(spec(page).body.width, 330.5);
        assert.equal(JSON.parse(page.localStorage.getItem('stratocaster-cad-spec')).body.width, 330.5);
        assertWellFormedTemplate(page.document.getElementById('preview-container').innerHTML);
        // Only the scale length and the fret count rebuild the fret table.
        assert.equal(page.document.getElementById('fret-table').innerHTML, '');
    });

    test('scale length and fret count rebuild the fret table', () => {
        const page = loadCad();
        page.window.handleParamChange(numberInput('scale_length', '628.65'));
        assert.equal(spec(page).fretboard.scale_length, 628.65);
        assert.match(page.document.getElementById('fret-table').innerHTML, /<td>12<\/td><td>314\.33 mm<\/td><td>314\.32 mm<\/td>/);

        page.window.handleParamChange(numberInput('num_frets', '24'));
        assert.equal(spec(page).fretboard.num_frets, 24);
        assert.equal(page.document.getElementById('fret-table').innerHTML.match(/<tr>/g).length, 26);
    });

    test('a number that does not parse leaves the specification alone', () => {
        const page = loadCad();
        for (const value of ['', '-', 'abc']) {
            page.window.handleParamChange(numberInput('scale_length', value));
        }
        assert.equal(spec(page).fretboard.scale_length, 647.7);
        assert.equal(page.localStorage.getItem('stratocaster-cad-spec'), null);
        assert.equal(page.document.getElementById('preview-container').innerHTML, '');
        assert.equal(page.console.warn.length, 3);
        assert.match(page.console.warn[2], /Invalid number value for scale_length: "abc"/);
    });

    test('an out-of-range number is stored and reported in the preview and table', () => {
        const page = loadCad();
        page.window.handleParamChange(numberInput('num_frets', '22222222'));
        assert.equal(spec(page).fretboard.num_frets, 22222222);
        assert.match(page.document.getElementById('preview-container').innerHTML, /Error: Number of frets must be a whole number between 0 and 36/);
        assert.match(page.document.getElementById('fret-table').innerHTML, /Error: Number of frets must be a whole number between 0 and 36/);

        page.window.handleParamChange(numberInput('num_frets', '22'));
        assertWellFormedTemplate(page.document.getElementById('preview-container').innerHTML);
        assert.equal(page.document.getElementById('fret-table').innerHTML.match(/<tr>/g).length, 24);
    });

    test('checkboxes and selects update the options and the specification', () => {
        const page = loadCad();
        page.window.handleParamChange({ target: { id: 'include_inlays', type: 'checkbox', checked: false } });
        assert.equal(page.state().renderOptions.include_inlays, false);
        assert.equal(JSON.parse(page.localStorage.getItem('stratocaster-cad-options')).include_inlays, false);

        page.window.handleParamChange({ target: { id: 'include_fret_slots', type: 'checkbox', checked: false } });
        assert.equal(page.state().renderOptions.include_fret_slots, false);

        page.window.handleParamChange({ target: { id: 'body_shape', type: 'select-one', value: 'TELECASTER' } });
        assert.equal(spec(page).body.shape, 'TELECASTER');
        page.window.handleParamChange({ target: { id: 'profile_shape', type: 'select-one', value: 'V' } });
        assert.equal(spec(page).neck.profile_shape, 'V');
        page.window.handleParamChange({ target: { id: 'tremolo_spacing', type: 'select-one', value: 'VINTAGE' } });
        assert.equal(spec(page).body.tremolo_spacing, 'VINTAGE');
    });

    test('every number field maps to its specification entry', () => {
        const page = loadCad();
        const fields = {
            nut_width: () => spec(page).neck.nut_width,
            heel_width: () => spec(page).neck.heel_width,
            fret_width: () => spec(page).fretboard.fret_width,
            fb_radius: () => spec(page).neck.fretboard_radius_nut,
            nut_thickness: () => spec(page).neck.nut_thickness,
            heel_thickness: () => spec(page).neck.heel_thickness,
            body_thickness: () => spec(page).body.thickness,
            body_length: () => spec(page).body.length,
            neck_pocket_length: () => spec(page).body.neck_pocket_length,
            neck_pocket_width: () => spec(page).body.neck_pocket_width,
            pickup_length: () => spec(page).body.neck_pickup_length,
            pickup_width: () => spec(page).body.neck_pickup_width,
            hs_length: () => spec(page).headstock.length,
            hs_width: () => spec(page).headstock.width,
            tuner_hole: () => spec(page).headstock.tuner_hole_diameter,
        };
        for (const [id, read] of Object.entries(fields)) {
            page.window.handleParamChange(numberInput(id, '61.5'));
            assert.equal(read(), 61.5, id);
        }
    });

    test('events without a usable target are ignored', () => {
        const page = loadCad();
        const before = plain(spec(page));
        page.window.handleParamChange(undefined);
        page.window.handleParamChange({});
        page.window.handleParamChange({ target: { id: '', type: 'number', value: '5' } });
        page.window.handleParamChange({ target: { id: 'preset-select', type: 'select-one', value: 'x' } });
        assert.deepEqual(plain(spec(page)), before);
        assert.equal(page.localStorage.getItem('stratocaster-cad-spec'), null);
        assert.deepEqual(page.console.error, ['Invalid event in handleParamChange', 'Invalid event in handleParamChange']);
    });
});

describe('updateFretTable', () => {
    test('lists every fret with the distance from the nut and the remainder', () => {
        const page = loadCad();
        page.window.updateFretTable();
        const html = page.document.getElementById('fret-table').innerHTML;
        assert.equal(html.match(/<tr>/g).length, 24);
        assert.match(html, /<td>0<\/td><td>0\.00 mm<\/td><td>647\.70 mm<\/td>/);
        assert.match(html, /<td>12<\/td><td>323\.85 mm<\/td><td>323\.85 mm<\/td>/);
    });

    test('shows the reason when the positions cannot be calculated', () => {
        const page = loadCad();
        spec(page).fretboard.scale_length = -1;
        page.window.updateFretTable();
        const html = page.document.getElementById('fret-table').innerHTML;
        assert.match(html, /Error: Scale length must be positive/);
        assert.doesNotMatch(html, /<table>/);
    });

    test('does nothing without the table element', () => {
        const page = loadCad();
        page.document.remove('fret-table');
        page.window.updateFretTable();
        assert.deepEqual(page.console.warn, ['Fret table element not found']);
    });
});

describe('updatePreview', () => {
    test('renders the template of the active tab', () => {
        const page = loadCad();
        const container = page.document.getElementById('preview-container');
        const titles = {
            fretboard: /Stratocaster Fretboard/,
            body_top: /Top View/,
            body_back: /Back View/,
            neck: /Neck Profile/,
            headstock: /Headstock Template/,
        };
        for (const [tab, title] of Object.entries(titles)) {
            page.window.setActiveTab(tab);
            assertWellFormedTemplate(container.innerHTML);
            assert.match(container.innerHTML, title);
            assert.match(page.document.getElementById('preview-tabs').innerHTML, new RegExp(`tab-btn active" onclick="setActiveTab\\('${tab}'\\)`));
        }
    });

    test('falls back to the fretboard for an unknown tab', () => {
        const page = loadCad();
        for (const tab of ['nonsense', 'constructor']) {
            page.window.setActiveTab(tab);
            assert.match(page.document.getElementById('preview-container').innerHTML, /Stratocaster Fretboard/);
        }
    });

    test('shows the reason instead of a drawing for an unusable specification', () => {
        const page = loadCad();
        spec(page).body.width = 0;
        page.window.setActiveTab('body_top');
        const html = page.document.getElementById('preview-container').innerHTML;
        assert.match(html, /^<svg xmlns/);
        assert.match(html, /Error: Body width must be a positive number/);
        assert.deepEqual(page.console.error, ['Error generating SVG: Body width must be a positive number']);
    });

    test('does nothing without the preview container', () => {
        const page = loadCad();
        page.document.remove('preview-container');
        page.window.updatePreview();
        assert.deepEqual(page.console.error, ['Preview container element not found']);
    });
});

describe('downloads', () => {
    test('downloadSVG saves each template under its file name', () => {
        const page = loadCad();
        Object.keys(page.state().SVG_TEMPLATES).forEach((type) => page.window.downloadSVG(type));
        const anchors = page.document.created.filter((element) => element.tagName === 'a');
        assert.deepEqual(anchors.map((a) => a.download), SVG_NAMES);
        assert.ok(anchors.every((a) => a.clicks === 1 && a.href === 'blob:fake'));
        assert.equal(page.blobs.length, 5);
        page.blobs.forEach((blob) => {
            assert.equal(blob.type, 'image/svg+xml');
            assertWellFormedTemplate(blob.parts[0]);
        });
        assert.deepEqual(page.alerts, []);
    });

    test('downloadSVG refuses a template that cannot be generated', () => {
        const page = loadCad();
        spec(page).fretboard.scale_length = 0;
        page.window.downloadSVG('fretboard');
        assert.equal(page.blobs.length, 0);
        assert.equal(page.document.created.length, 0);
        assert.deepEqual(page.alerts, ['Cannot export stratocaster_fretboard.svg: Scale length must be positive']);
    });

    test('downloadSVG ignores an unknown template type', () => {
        const page = loadCad();
        page.window.downloadSVG('pickguard');
        page.window.downloadSVG('toString');
        assert.equal(page.blobs.length, 0);
        assert.deepEqual(page.alerts, []);
        assert.deepEqual(page.console.error, ['Unknown template type: pickguard', 'Unknown template type: toString']);
    });

    test('downloadJSON saves the specification', () => {
        const page = loadCad();
        page.window.downloadJSON();
        assert.equal(page.blobs.length, 1);
        assert.equal(page.blobs[0].type, 'application/json');
        assert.equal(JSON.parse(page.blobs[0].parts[0]).format_version, '1.0');
        assert.equal(page.document.created[0].download, 'stratocaster_spec.json');
    });

    test('downloadJSON refuses a specification that cannot be exported', () => {
        const page = loadCad();
        spec(page).fretboard.num_frets = 22.5;
        page.window.downloadJSON();
        assert.equal(page.blobs.length, 0);
        assert.deepEqual(page.alerts, ['Cannot export stratocaster_spec.json: Number of frets must be a whole number between 0 and 36']);
    });

    test('downloadAll zips every template and the specification', async () => {
        const JSZip = freshJSZip();
        const page = loadCad({ globals: { JSZip } });
        await page.window.downloadAll();
        assert.equal(JSZip.instances.length, 1);
        assert.deepEqual(Object.keys(JSZip.instances[0].files), [...SVG_NAMES, 'stratocaster_spec.json']);
        SVG_NAMES.forEach((name) => assertWellFormedTemplate(JSZip.instances[0].files[name]));
        assert.equal(page.blobs.length, 1);
        assert.deepEqual(plain(page.blobs[0].parts), ['zip-bytes']);
        assert.equal(page.blobs[0].type, 'application/zip');
        assert.equal(page.document.created[0].download, 'stratocaster_templates.zip');
        assert.deepEqual(page.alerts, []);
        // JSZip was already present: nothing is fetched and no timer is started.
        assert.equal(page.document.head.children.length, 0);
        assert.equal(page.timers.pending.size, 0);
    });

    test('downloadAll names the files it had to leave out', async () => {
        const JSZip = freshJSZip();
        const page = loadCad({ globals: { JSZip } });
        spec(page).body.width = 0;
        await page.window.downloadAll();
        assert.deepEqual(Object.keys(JSZip.instances[0].files), [
            'stratocaster_fretboard.svg',
            'stratocaster_neck_profiles.svg',
            'stratocaster_headstock.svg',
            'stratocaster_spec.json',
        ]);
        assert.equal(page.blobs.length, 1);
        assert.deepEqual(page.alerts, [
            'The ZIP file is incomplete. Not included:\n' +
                'stratocaster_body_top.svg: Body width must be a positive number\n' +
                'stratocaster_body_back.svg: Body width must be a positive number',
        ]);
    });

    test('downloadAll creates no archive when nothing can be generated', async () => {
        const JSZip = freshJSZip();
        const page = loadCad({ globals: { JSZip } });
        Object.assign(page.state().spec, { fretboard: null, neck: null, body: null, headstock: null });
        await page.window.downloadAll();
        assert.equal(JSZip.instances.length, 0);
        assert.equal(page.blobs.length, 0);
        assert.equal(page.alerts.length, 1);
        assert.match(page.alerts[0], /^Cannot create ZIP file, no template could be generated:\n/);
        assert.equal(page.alerts[0].split('\n').length, 7);
    });

    test('downloadAll reports a failure to build the archive', async () => {
        const JSZip = freshJSZip();
        JSZip.failGenerate = true;
        const page = loadCad({ globals: { JSZip } });
        await page.window.downloadAll();
        assert.equal(page.blobs.length, 0);
        assert.deepEqual(page.alerts, ['Failed to create ZIP file: out of memory']);
    });

    test('downloadAll loads JSZip from the CDN when it is missing', async () => {
        const JSZip = freshJSZip();
        const page = loadCad();
        const done = page.window.downloadAll();
        const [script] = page.document.head.children;
        assert.equal(script.tagName, 'script');
        assert.equal(script.src, 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
        assert.deepEqual([...page.timers.pending.values()].map((timer) => timer.delay), [10000]);

        page.window.JSZip = JSZip;
        script.onload();
        await done;
        assert.equal(Object.keys(JSZip.instances[0].files).length, 6);
        assert.equal(page.blobs.length, 1);
        assert.deepEqual(page.alerts, []);
        // The timeout is cancelled once the library has loaded.
        assert.equal(page.timers.pending.size, 0);
        assert.equal(page.timers.cleared.length, 1);
    });

    test('downloadAll reports a CDN failure', async () => {
        const page = loadCad();
        const done = page.window.downloadAll();
        page.document.head.children[0].onerror();
        await done;
        assert.equal(page.blobs.length, 0);
        assert.deepEqual(page.alerts, [
            'Failed to download ZIP: Failed to load JSZip library from CDN. Please try downloading files individually.',
        ]);
        assert.equal(page.timers.pending.size, 0);
    });

    test('downloadAll reports a library that loads without defining JSZip', async () => {
        const page = loadCad();
        const done = page.window.downloadAll();
        page.document.head.children[0].onload();
        await done;
        assert.equal(page.blobs.length, 0);
        assert.deepEqual(page.alerts, [
            'Failed to download ZIP: JSZip library failed to initialize. Please try downloading files individually.',
        ]);
    });

    test('downloadAll gives up when the CDN does not answer', async () => {
        const page = loadCad();
        const done = page.window.downloadAll();
        page.timers.fireAll();
        await done;
        assert.equal(page.blobs.length, 0);
        assert.deepEqual(page.alerts, [
            'Failed to download ZIP: Timeout loading JSZip library. Please try downloading files individually.',
        ]);
    });
});

describe('sidebar and presets', () => {
    test('renderSidebar fills the sidebar and the fret table', () => {
        const page = loadCad();
        page.window.renderSidebar();
        const html = page.document.getElementById('sidebar').innerHTML;
        assert.match(html, /<input type="number" id="scale_length" value="647\.7"/);
        assert.match(html, /<input type="number" id="num_frets" value="22" min="19" max="24" step="1">/);
        assert.match(html, /<option value="MODERN" selected>Modern \(2 3\/16"\)<\/option>/);
        assert.match(html, /<input type="checkbox" id="include_inlays" checked>/);
        assert.match(page.document.getElementById('fret-table').innerHTML, /<table>/);
    });

    test('renderSidebar wires the inputs to the specification', () => {
        const page = loadCad();
        const input = page.document.add('body_width', 'input', { type: 'number' });
        page.window.renderSidebar();
        assert.equal(input.listenerCount('change'), 1);
        assert.equal(input.listenerCount('input'), 1);
        assert.equal(page.document.getElementById('preset-select').listenerCount('change'), 1);

        input.value = '305';
        input.dispatch('input');
        assert.equal(spec(page).body.width, 305);
    });

    test('renderSidebar does nothing without the sidebar element', () => {
        const page = loadCad();
        page.document.remove('sidebar');
        page.window.renderSidebar();
        assert.deepEqual(page.console.error, ['Sidebar element not found']);
        assert.equal(page.document.getElementById('fret-table').innerHTML, '');
    });

    test('toggleSection collapses and expands a section', () => {
        const page = loadCad();
        const section = page.document.add('section-body');
        page.window.toggleSection('section-body');
        assert.ok(section.classList.contains('collapsed'));
        page.window.toggleSection('section-body');
        assert.ok(!section.classList.contains('collapsed'));
    });

    test('the page restores the stored specification on load', () => {
        const page = loadCad();
        page.localStorage.setItem('stratocaster-cad-spec', JSON.stringify({ body: { width: 300 }, extra: { a: 1 } }));
        page.localStorage.setItem('stratocaster-cad-options', JSON.stringify({ include_fret_slots: false, include_inlays: true, body_view: 'top' }));
        page.document.dispatch('DOMContentLoaded');
        assert.equal(spec(page).body.width, 300);
        assert.equal(spec(page).body.length, 400);
        assert.deepEqual(plain(spec(page).extra), { a: 1 });
        assert.equal(page.state().renderOptions.include_fret_slots, false);
        assert.match(page.document.getElementById('sidebar').innerHTML, /id="body_width" value="300"/);
        assert.match(page.document.getElementById('preview-container').innerHTML, /Stratocaster Fretboard/);
        // The parameter handler every input and select gets, plus the preset handler.
        assert.equal(page.document.getElementById('preset-select').listenerCount('change'), 2);
    });

    test('a stored specification cannot pollute object prototypes', () => {
        const page = loadCad();
        page.localStorage.setItem(
            'stratocaster-cad-spec',
            '{"body": {"width": 310, "__proto__": {"polluted": 1}}, "constructor": {"prototype": {"polluted": 2}}, "__proto__": {"polluted": 3}, "prototype": {"polluted": 4}}',
        );
        page.document.dispatch('DOMContentLoaded');
        assert.equal(spec(page).body.width, 310);
        assert.equal({}.polluted, undefined);
        assert.equal(spec(page).polluted, undefined);
        assert.equal(spec(page).body.polluted, undefined);
        assert.equal(Object.hasOwn(spec(page), 'constructor'), false);
        assert.equal(Object.hasOwn(spec(page), 'prototype'), false);
    });

    test('the page starts from the defaults when storage is unreadable', () => {
        const page = loadCad();
        page.localStorage.setItem('stratocaster-cad-spec', '{not json');
        page.localStorage.setItem('stratocaster-cad-presets', '{not json');
        page.document.remove('preset-select');
        page.document.dispatch('DOMContentLoaded');
        assert.deepEqual(plain(spec(page)), plain(page.state().DEFAULT_SPEC));
        assert.equal(page.console.warn.length, 1);
        assert.match(page.console.warn[0], /Failed to load from localStorage/);
        assert.deepEqual(plain(page.window.getPresetList()), []);
    });

    test('a failed save to storage is reported and does not stop the update', () => {
        const page = loadCad();
        page.localStorage.failWrites = true;
        page.window.handleParamChange(numberInput('body_width', '300'));
        assert.equal(spec(page).body.width, 300);
        assert.match(page.console.warn[0], /Failed to save to localStorage/);
        assert.equal(page.window.savePreset('mine'), false);
        assert.equal(page.window.deletePreset('mine'), false);
    });

    test('presets are saved, replaced, loaded and deleted', () => {
        const page = loadCad();
        const { savePreset, loadPreset, deletePreset, getPresetList } = page.window;
        assert.equal(savePreset('  '), false);
        assert.equal(savePreset(''), false);

        spec(page).body.width = 300;
        assert.equal(savePreset('narrow'), true);
        spec(page).body.width = 340;
        assert.equal(savePreset('wide'), true);
        spec(page).body.width = 290;
        assert.equal(savePreset('narrow'), true);
        assert.deepEqual(plain(getPresetList()).map((preset) => preset.name), ['narrow', 'wide']);

        assert.equal(loadPreset('wide'), true);
        assert.equal(spec(page).body.width, 340);
        assert.equal(loadPreset('narrow'), true);
        assert.equal(spec(page).body.width, 290);
        assert.equal(loadPreset('missing'), false);

        assert.equal(deletePreset('narrow'), true);
        assert.deepEqual(plain(getPresetList()).map((preset) => preset.name), ['wide']);

        page.localStorage.setItem('stratocaster-cad-presets', JSON.stringify([{ name: 'bare', spec: {} }, null]));
        assert.equal(loadPreset('bare'), true);
        assert.equal(loadPreset('other'), false);
        assert.match(page.console.warn.at(-1), /Failed to load preset/);
    });

    test('the preset controls drive the dropdown', () => {
        const page = loadCad();
        const select = page.document.getElementById('preset-select');

        page.dialogs.prompt = null;
        page.window.promptSavePreset();
        page.dialogs.prompt = '  ';
        page.window.promptSavePreset();
        assert.deepEqual(page.alerts, []);

        spec(page).body.width = 300;
        page.dialogs.prompt = ' narrow ';
        page.window.promptSavePreset();
        assert.deepEqual(page.alerts, ['Design "narrow" saved!']);
        assert.match(select.innerHTML, /<option value="narrow">narrow<\/option>/);

        page.window.resetToDefaults();
        assert.equal(spec(page).body.width, 318);
        page.window.handlePresetSelect({ target: { value: '' } });
        assert.equal(spec(page).body.width, 318);
        page.window.handlePresetSelect({ target: { value: 'narrow' } });
        assert.equal(spec(page).body.width, 300);
        assert.match(page.document.getElementById('sidebar').innerHTML, /id="body_width" value="300"/);

        page.dialogs.confirm = false;
        page.window.confirmReset();
        assert.equal(spec(page).body.width, 300);
        page.dialogs.confirm = true;
        page.window.confirmReset();
        assert.equal(spec(page).body.width, 318);

        select.value = '';
        page.window.promptDeletePreset();
        assert.equal(page.alerts.at(-1), 'Please select a design to delete first.');
        select.value = 'narrow';
        page.dialogs.confirm = false;
        page.window.promptDeletePreset();
        assert.equal(page.window.getPresetList().length, 1);
        page.dialogs.confirm = true;
        page.window.promptDeletePreset();
        assert.equal(page.window.getPresetList().length, 0);
        assert.doesNotMatch(select.innerHTML, /narrow/);

        page.document.remove('preset-select');
        page.window.updatePresetDropdown();
        page.window.promptDeletePreset();
        assert.equal(page.alerts.at(-1), 'Please select a design to delete first.');
    });
});
