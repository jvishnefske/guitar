// Tests for the ESP32 audio DSP control page (index.html, Web Bluetooth).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { FakeElement, loadPage, plain } from './harness.mjs';

const PAGE = 'index.html';
const SERVICE_UUID = '12345678-1234-5678-1234-56789abcdef0';
const CONTROL_CHAR_UUID = '12345678-1234-5678-1234-56789abcdef1';
const STATUS_CHAR_UUID = '12345678-1234-5678-1234-56789abcdef2';
const CARDS = ['statusCard', 'volumeCard', 'filterCard', 'btCard'];

// A device that connects and exposes the service and both characteristics.
// A test replaces a member to model a failure at that step.
function fakeBluetooth() {
    const written = [];
    const controlChar = {
        writeValue: async (data) => {
            written.push(JSON.parse(new TextDecoder().decode(data)));
        },
    };
    const statusChar = new FakeElement('characteristic');
    statusChar.notifying = false;
    statusChar.startNotifications = async () => {
        statusChar.notifying = true;
    };
    const service = {
        getCharacteristic: async (uuid) => ({ [CONTROL_CHAR_UUID]: controlChar, [STATUS_CHAR_UUID]: statusChar })[uuid],
    };
    const server = {
        requestedServices: [],
        getPrimaryService: async (uuid) => {
            server.requestedServices.push(uuid);
            return service;
        },
    };
    const device = new FakeElement('device');
    device.name = 'ESP32-Amp';
    device.gatt = {
        connected: false,
        disconnects: 0,
        connect: async () => {
            device.gatt.connected = true;
            return server;
        },
        disconnect: () => {
            device.gatt.connected = false;
            device.gatt.disconnects += 1;
            device.dispatch('gattserverdisconnected');
        },
    };
    const bluetooth = {
        requests: [],
        requestDevice: async (options) => {
            bluetooth.requests.push(options);
            return device;
        },
    };
    return { bluetooth, device, server, service, controlChar, statusChar, written };
}

function loadBle(ble = fakeBluetooth()) {
    const page = loadPage(PAGE, { navigator: { bluetooth: ble.bluetooth } });
    return { page, ble, el: (id) => page.document.getElementById(id) };
}

async function loadConnected() {
    const loaded = loadBle();
    await loaded.page.window.connectBLE();
    return loaded;
}

// Log entries without their timestamp, oldest first.
function logs(page) {
    return page.document.getElementById('log').children.map((entry) => ({
        text: entry.textContent.replace(/^\[[^\]]*\] /, ''),
        type: entry.className.replace('log-entry ', ''),
    }));
}

function lastLog(page) {
    return logs(page).at(-1);
}

function connectionState(page) {
    const { device, server, controlChar, statusChar } = page.state();
    return [device, server, controlChar, statusChar];
}

function assertNotConnected({ page, el }) {
    assert.deepEqual(plain(connectionState(page)), [null, null, null, null]);
    assert.equal(el('deviceName').textContent, '--');
    assert.ok(!el('connectBtn').classList.contains('hidden'));
    assert.ok(el('disconnectBtn').classList.contains('hidden'));
    CARDS.forEach((id) => assert.ok(el(id).classList.contains('hidden'), id));
}

function statusEvent(text) {
    const bytes = new TextEncoder().encode(text);
    return { target: { value: new DataView(bytes.buffer) } };
}

describe('startup', () => {
    test('disables the connect button without Web Bluetooth', () => {
        const page = loadPage(PAGE, { navigator: {} });
        assert.equal(page.document.getElementById('connectBtn').disabled, true);
        assert.deepEqual(logs(page), [
            { text: 'Web Bluetooth not supported! Use Chrome on desktop or Android.', type: 'error' },
        ]);
    });

    test('offers to connect with Web Bluetooth', () => {
        const { page, el } = loadBle();
        assert.equal(el('connectBtn').disabled, false);
        assert.deepEqual(logs(page), [{ text: 'Web Bluetooth available. Click Connect to start.', type: 'info' }]);
    });

    test('the markup has a value display for every slider', () => {
        const { el } = loadBle();
        for (const id of ['volumeValue', 'lpCutoffValue', 'hpCutoffValue', 'bpLowValue', 'bpHighValue', 'peqFreqValue', 'peqGainValue', 'peqQValue']) {
            assert.ok(el(id), id);
        }
    });
});

describe('connectBLE', () => {
    test('connects, subscribes to status and asks for the current status', async () => {
        const { page, ble, el } = await loadConnected();

        assert.deepEqual(plain(ble.bluetooth.requests), [
            { filters: [{ services: [SERVICE_UUID] }], optionalServices: [SERVICE_UUID] },
        ]);
        assert.deepEqual(ble.server.requestedServices, [SERVICE_UUID]);
        assert.equal(ble.statusChar.notifying, true);
        assert.equal(ble.statusChar.listenerCount('characteristicvaluechanged'), 1);
        assert.equal(ble.device.listenerCount('gattserverdisconnected'), 1);
        assert.deepEqual(ble.written, [{ type: 'GetStatus' }]);

        assert.equal(el('deviceName').textContent, 'ESP32-Amp');
        assert.equal(el('bleStatus').textContent, 'Connected');
        assert.equal(el('bleStatus').className, 'status-value connected');
        assert.ok(el('connectBtn').classList.contains('hidden'));
        assert.ok(!el('disconnectBtn').classList.contains('hidden'));
        CARDS.forEach((id) => assert.ok(!el(id).classList.contains('hidden'), id));
        assert.deepEqual(logs(page).slice(1).map((entry) => entry.text), [
            'Requesting BLE device...',
            'Found device: ESP32-Amp',
            'Connecting to GATT server...',
            'Getting service...',
            'Getting characteristics...',
            'Connected!',
            'Sent: GetStatus',
        ]);
    });

    test('names a device that has no name', async () => {
        const ble = fakeBluetooth();
        ble.device.name = undefined;
        const { page, el } = loadBle(ble);
        await page.window.connectBLE();
        assert.equal(el('deviceName').textContent, 'Unknown Device');
        assert.equal(el('bleStatus').textContent, 'Connected');
    });

    test('reports a cancelled device chooser', async () => {
        const ble = fakeBluetooth();
        ble.bluetooth.requestDevice = async () => {
            throw new Error('User cancelled the requestDevice() chooser.');
        };
        const loaded = loadBle(ble);
        await loaded.page.window.connectBLE();
        assert.deepEqual(lastLog(loaded.page), { text: 'Error: User cancelled the requestDevice() chooser.', type: 'error' });
        assertNotConnected(loaded);
        assert.equal(ble.device.gatt.disconnects, 0);

        await loaded.page.window.sendCommand({ type: 'GetStatus' });
        assert.deepEqual(lastLog(loaded.page), { text: 'Not connected', type: 'error' });
        assert.deepEqual(ble.written, []);
    });

    test('reports a GATT connection that fails', async () => {
        const ble = fakeBluetooth();
        ble.device.gatt.connect = async () => {
            throw new Error('Connection attempt failed.');
        };
        const loaded = loadBle(ble);
        await loaded.page.window.connectBLE();
        assert.deepEqual(lastLog(loaded.page), { text: 'Error: Connection attempt failed.', type: 'error' });
        assertNotConnected(loaded);
        assert.equal(ble.device.gatt.disconnects, 0);
        assert.equal(ble.device.listenerCount('gattserverdisconnected'), 0);
    });

    // After gatt.connect() the link is up; every later failure has to drop it.
    const failuresAfterConnect = {
        'the service is missing': (ble) => {
            ble.server.getPrimaryService = async () => {
                throw new Error('No Services matching UUID found in Device.');
            };
            return 'No Services matching UUID found in Device.';
        },
        'a characteristic is missing': (ble) => {
            ble.service.getCharacteristic = async () => {
                throw new Error('No Characteristics matching UUID found in Service.');
            };
            return 'No Characteristics matching UUID found in Service.';
        },
        'notifications are refused': (ble) => {
            ble.statusChar.startNotifications = async () => {
                throw new Error('GATT operation not permitted.');
            };
            return 'GATT operation not permitted.';
        },
        'the server resolves to nothing': (ble) => {
            ble.device.gatt.connect = async () => {
                ble.device.gatt.connected = true;
                return null;
            };
            return 'Failed to connect to GATT server';
        },
        'the service resolves to nothing': (ble) => {
            ble.server.getPrimaryService = async () => null;
            return 'Audio DSP service not found on device';
        },
        'a characteristic resolves to nothing': (ble) => {
            ble.service.getCharacteristic = async (uuid) => (uuid === CONTROL_CHAR_UUID ? ble.controlChar : null);
            return 'Required characteristics not found on device';
        },
    };
    for (const [name, breakIt] of Object.entries(failuresAfterConnect)) {
        test(`drops the connection when ${name}`, async () => {
            const ble = fakeBluetooth();
            const message = breakIt(ble);
            const loaded = loadBle(ble);
            await loaded.page.window.connectBLE();

            assert.deepEqual(lastLog(loaded.page), { text: `Error: ${message}`, type: 'error' });
            assert.equal(ble.device.gatt.connected, false);
            assert.equal(ble.device.gatt.disconnects, 1);
            assert.equal(ble.device.listenerCount('gattserverdisconnected'), 0);
            assertNotConnected(loaded);
            assert.deepEqual(ble.written, []);
        });
    }

    test('reports a chooser that resolves without a device', async () => {
        const ble = fakeBluetooth();
        ble.bluetooth.requestDevice = async () => null;
        const loaded = loadBle(ble);
        await loaded.page.window.connectBLE();
        assert.deepEqual(lastLog(loaded.page), { text: 'Error: No device selected', type: 'error' });
        assertNotConnected(loaded);
    });

    test('reports a device without GATT', async () => {
        const ble = fakeBluetooth();
        ble.device.gatt = undefined;
        const loaded = loadBle(ble);
        await loaded.page.window.connectBLE();
        assert.deepEqual(lastLog(loaded.page), { text: 'Error: Device does not support GATT', type: 'error' });
        assertNotConnected(loaded);
        assert.equal(ble.device.listenerCount('gattserverdisconnected'), 0);
    });

    test('reports a rejection that carries no message', async () => {
        for (const reason of [undefined, null, {}, new Error('')]) {
            const ble = fakeBluetooth();
            ble.bluetooth.requestDevice = () => Promise.reject(reason);
            const loaded = loadBle(ble);
            await loaded.page.window.connectBLE();
            assert.deepEqual(lastLog(loaded.page), { text: 'Error: Unknown connection error', type: 'error' });
        }
    });

    test('connects on a second attempt after a failure', async () => {
        const ble = fakeBluetooth();
        const getPrimaryService = ble.server.getPrimaryService;
        ble.server.getPrimaryService = async () => {
            throw new Error('GATT Server is disconnected.');
        };
        const loaded = loadBle(ble);
        await loaded.page.window.connectBLE();
        assertNotConnected(loaded);

        ble.server.getPrimaryService = getPrimaryService;
        await loaded.page.window.connectBLE();
        assert.equal(loaded.el('bleStatus').textContent, 'Connected');
        assert.equal(loaded.el('deviceName').textContent, 'ESP32-Amp');
        assert.equal(ble.device.listenerCount('gattserverdisconnected'), 1);
        assert.deepEqual(ble.written, [{ type: 'GetStatus' }]);
    });

    test('works without the device name element', async () => {
        const ble = fakeBluetooth();
        const loaded = loadBle(ble);
        loaded.page.document.remove('deviceName');
        ble.server.getPrimaryService = async () => null;
        await loaded.page.window.connectBLE();
        assert.deepEqual(lastLog(loaded.page), { text: 'Error: Audio DSP service not found on device', type: 'error' });
        assert.equal(ble.device.gatt.disconnects, 1);
    });
});

describe('disconnect', () => {
    test('disconnectBLE drops the link and hides the controls', async () => {
        const { page, ble, el } = await loadConnected();
        await page.window.disconnectBLE();
        assert.equal(ble.device.gatt.disconnects, 1);
        assert.deepEqual(lastLog(page), { text: 'Disconnected', type: 'error' });
        assert.equal(el('bleStatus').textContent, 'Disconnected');
        assert.equal(el('bleStatus').className, 'status-value disconnected');
        assert.equal(el('deviceName').textContent, '--');
        assert.ok(!el('connectBtn').classList.contains('hidden'));
        assert.ok(el('disconnectBtn').classList.contains('hidden'));
        CARDS.forEach((id) => assert.ok(el(id).classList.contains('hidden'), id));

        // Already disconnected: nothing more to do.
        await page.window.disconnectBLE();
        assert.equal(ble.device.gatt.disconnects, 1);
    });

    test('disconnectBLE does nothing before a connection', async () => {
        const { page, ble } = loadBle();
        await page.window.disconnectBLE();
        assert.equal(ble.device.gatt.disconnects, 0);
        assert.equal(logs(page).length, 1);
    });
});

describe('status updates', () => {
    test('a status notification updates the display', async () => {
        const { ble, el } = await loadConnected();
        ble.statusChar.dispatch('characteristicvaluechanged', statusEvent(JSON.stringify({
            usb_connected: true,
            headphone_connected: true,
            headphone_streaming: true,
            latency_ms: 12,
        })));
        assert.equal(el('usbStatus').textContent, 'Connected');
        assert.equal(el('headphoneStatus').textContent, 'Connected');
        assert.equal(el('streamingStatus').textContent, 'Streaming');
        assert.equal(el('latencyStatus').textContent, '12 ms');
    });

    test('only a true flag counts as connected, and only a number as latency', () => {
        const { page, el } = loadBle();
        page.window.updateStatusDisplay({ usb_connected: 'yes', headphone_connected: 1, headphone_streaming: {}, latency_ms: '12' });
        assert.equal(el('usbStatus').textContent, 'Disconnected');
        assert.equal(el('headphoneStatus').textContent, 'Disconnected');
        assert.equal(el('streamingStatus').textContent, 'Idle');
        assert.equal(el('latencyStatus').textContent, '-- ms');

        page.window.updateStatusDisplay({ latency_ms: 0 });
        assert.equal(el('latencyStatus').textContent, '0 ms');
        page.window.updateStatusDisplay({ latency_ms: NaN });
        assert.equal(el('latencyStatus').textContent, '-- ms');
        page.window.updateStatusDisplay({});
        assert.equal(el('latencyStatus').textContent, '-- ms');
    });

    test('updateStatusDisplay rejects a value that is not an object', () => {
        const { page, el } = loadBle();
        for (const status of [null, undefined, 'ok', 5]) {
            page.window.updateStatusDisplay(status);
            assert.deepEqual(lastLog(page), { text: 'Invalid status object received', type: 'error' });
        }
        assert.equal(el('usbStatus').textContent, '');
    });

    test('updateStatusDisplay works without the status elements', () => {
        const { page } = loadBle();
        ['usbStatus', 'headphoneStatus', 'streamingStatus', 'latencyStatus'].forEach((id) => page.document.remove(id));
        page.window.updateStatusDisplay({ usb_connected: true, latency_ms: 5 });
        assert.equal(logs(page).length, 1);
    });

    test('onStatusUpdate ignores an event without a value', () => {
        const { page } = loadBle();
        for (const event of [undefined, {}, { target: {} }, { target: { value: null } }]) {
            page.window.onStatusUpdate(event);
            assert.deepEqual(lastLog(page), { text: 'Received empty status update', type: 'error' });
        }
    });

    test('onStatusUpdate ignores empty data', () => {
        const { page, el } = loadBle();
        page.window.onStatusUpdate(statusEvent(''));
        assert.deepEqual(lastLog(page), { text: 'Received empty status data', type: 'info' });
        page.window.onStatusUpdate(statusEvent('  \n'));
        assert.deepEqual(lastLog(page), { text: 'Received empty status data', type: 'info' });
        assert.equal(el('usbStatus').textContent, '');
    });

    test('onStatusUpdate rejects JSON that is not an object', () => {
        const { page, el } = loadBle();
        for (const text of ['5', 'null', '"connected"', 'true']) {
            page.window.onStatusUpdate(statusEvent(text));
            assert.deepEqual(lastLog(page), { text: 'Received invalid status format', type: 'error' });
        }
        assert.equal(el('usbStatus').textContent, '');
    });

    test('onStatusUpdate treats data that is not JSON as binary', () => {
        const { page, el } = loadBle();
        page.window.onStatusUpdate({ target: { value: new DataView(new Uint8Array([0x01, 0x00, 0xff, 0x7f]).buffer) } });
        assert.deepEqual(lastLog(page), { text: 'Received status update (binary)', type: 'info' });
        assert.equal(el('usbStatus').textContent, '');
    });
});

describe('commands', () => {
    test('sendCommand reports a failed write', async () => {
        const { page, ble } = await loadConnected();
        ble.controlChar.writeValue = async () => {
            throw new Error('GATT operation failed for unknown reason.');
        };
        await page.window.sendCommand({ type: 'GetStatus' });
        assert.deepEqual(lastLog(page), { text: 'Send error: GATT operation failed for unknown reason.', type: 'error' });
    });

    test('updateVolume sends the volume and shows it', async () => {
        const { page, ble, el } = await loadConnected();
        ble.written.length = 0;
        page.window.updateVolume('55');
        assert.equal(el('volumeValue').textContent, '55%');
        assert.deepEqual(ble.written, [{ type: 'SetVolume', value: 55 }]);
    });

    test('updateVolume clamps to 0-100', async () => {
        const { page, ble, el } = await loadConnected();
        ble.written.length = 0;
        page.window.updateVolume('150');
        assert.equal(el('volumeValue').textContent, '100%');
        page.window.updateVolume(-5);
        assert.equal(el('volumeValue').textContent, '0%');
        page.window.updateVolume('42.9');
        assert.deepEqual(ble.written, [
            { type: 'SetVolume', value: 100 },
            { type: 'SetVolume', value: 0 },
            { type: 'SetVolume', value: 42 },
        ]);
    });

    test('updateVolume rejects a value that is not a number', async () => {
        const { page, ble, el } = await loadConnected();
        ble.written.length = 0;
        for (const value of ['', 'loud', undefined, null]) {
            page.window.updateVolume(value);
            assert.deepEqual(lastLog(page), { text: 'Invalid volume value', type: 'error' });
        }
        assert.equal(el('volumeValue').textContent, '');
        assert.deepEqual(ble.written, []);
    });

    test('updateVolume works without the value display', async () => {
        const { page, ble } = await loadConnected();
        ble.written.length = 0;
        page.document.remove('volumeValue');
        page.window.updateVolume('30');
        assert.deepEqual(ble.written, [{ type: 'SetVolume', value: 30 }]);
    });

    test('startDiscovery asks the device to scan', async () => {
        const { page, ble, el } = await loadConnected();
        ble.written.length = 0;
        await page.window.startDiscovery();
        assert.deepEqual(ble.written, [{ type: 'StartDiscovery' }]);
        assert.match(el('deviceList').innerHTML, /Scanning\.\.\./);
    });
});

describe('filter controls', () => {
    const displays = {
        updateLpCutoff: ['lpCutoffValue', '1200', '1200 Hz'],
        updateHpCutoff: ['hpCutoffValue', '80', '80 Hz'],
        updateBpLow: ['bpLowValue', '300', '300 Hz'],
        updateBpHigh: ['bpHighValue', '4000', '4000 Hz'],
        updatePeqFreq: ['peqFreqValue', '2500', '2500 Hz'],
        updatePeqGain: ['peqGainValue', '-6', '-6 dB'],
        updatePeqQ: ['peqQValue', '2.5', '2.5'],
    };

    test('each slider shows its value', () => {
        const { page, el } = loadBle();
        for (const [fn, [id, value, text]] of Object.entries(displays)) {
            page.window[fn](value);
            assert.equal(el(id).textContent, text, fn);
        }
    });

    test('the slider displays tolerate a missing element', () => {
        const { page } = loadBle();
        for (const [fn, [id, value]] of Object.entries(displays)) {
            page.document.remove(id);
            page.window[fn](value);
        }
        assert.equal(logs(page).length, 1);
    });

    test('updateFilterPreset shows the parameters of the selected filter only', () => {
        const { page, el } = loadBle();
        const sections = { lowpass: 'lowpassParams', highpass: 'highpassParams', bandpass: 'bandpassParams', parametric: 'parametricParams' };
        for (const preset of [...Object.keys(sections), 'bypass']) {
            page.window.updateFilterPreset(preset);
            for (const [name, id] of Object.entries(sections)) {
                assert.equal(el(id).classList.contains('hidden'), name !== preset, `${preset}: ${id}`);
            }
        }
    });

    test('safeParseInt and safeParseFloat parse, clamp and fall back', () => {
        const { page, el } = loadBle();
        const { safeParseInt, safeParseFloat } = page.window;

        el('lpCutoff').value = '440';
        assert.equal(safeParseInt('lpCutoff', 5000, 20, 20000), 440);
        el('lpCutoff').value = '5';
        assert.equal(safeParseInt('lpCutoff', 5000, 20, 20000), 20);
        el('lpCutoff').value = '96000';
        assert.equal(safeParseInt('lpCutoff', 5000, 20, 20000), 20000);
        el('lpCutoff').value = 'abc';
        assert.equal(safeParseInt('lpCutoff', 5000, 20, 20000), 5000);
        assert.deepEqual(lastLog(page), { text: "Invalid value for 'lpCutoff'", type: 'error' });
        assert.equal(safeParseInt('noSuchSlider', 5000, 20, 20000), 5000);
        assert.deepEqual(lastLog(page), { text: "Element 'noSuchSlider' not found", type: 'error' });

        el('peqQ').value = '0.7';
        assert.equal(safeParseFloat('peqQ', 1, 0.1, 10), 0.7);
        el('peqQ').value = '0';
        assert.equal(safeParseFloat('peqQ', 1, 0.1, 10), 0.1);
        el('peqQ').value = '99';
        assert.equal(safeParseFloat('peqQ', 1, 0.1, 10), 10);
        el('peqQ').value = '';
        assert.equal(safeParseFloat('peqQ', 1, 0.1, 10), 1);
        assert.deepEqual(lastLog(page), { text: "Invalid value for 'peqQ'", type: 'error' });
        assert.equal(safeParseFloat('noSuchSlider', 1, 0.1, 10), 1);
        assert.deepEqual(lastLog(page), { text: "Element 'noSuchSlider' not found", type: 'error' });
    });
});

describe('applyFilter', () => {
    async function apply(preset, values = {}) {
        const loaded = await loadConnected();
        loaded.ble.written.length = 0;
        loaded.el('filterPreset').value = preset;
        for (const [id, value] of Object.entries(values)) {
            loaded.el(id).value = value;
        }
        loaded.page.window.applyFilter();
        return loaded;
    }

    test('sends each preset with the slider values', async () => {
        const cases = [
            ['bypass', {}, { type: 'Bypass' }],
            ['lowpass', {}, { type: 'LowPass', cutoff_hz: 5000 }],
            ['lowpass', { lpCutoff: '1200' }, { type: 'LowPass', cutoff_hz: 1200 }],
            ['highpass', {}, { type: 'HighPass', cutoff_hz: 200 }],
            ['highpass', { hpCutoff: '80' }, { type: 'HighPass', cutoff_hz: 80 }],
            ['bandpass', {}, { type: 'BandPass', low_hz: 200, high_hz: 5000 }],
            ['bandpass', { bpLow: '300', bpHigh: '3400' }, { type: 'BandPass', low_hz: 300, high_hz: 3400 }],
            ['parametric', {}, { type: 'Parametric', center_hz: 1000, gain_db: 0, q: 1 }],
            ['parametric', { peqFreq: '2500', peqGain: '-6', peqQ: '2.5' }, { type: 'Parametric', center_hz: 2500, gain_db: -6, q: 2.5 }],
        ];
        for (const [preset, values, expected] of cases) {
            const { ble } = await apply(preset, values);
            assert.deepEqual(ble.written, [{ type: 'SetFilterPreset', preset: expected }], `${preset} ${JSON.stringify(values)}`);
        }
    });

    test('clamps values outside the audio range', async () => {
        const lowpass = await apply('lowpass', { lpCutoff: '96000' });
        assert.deepEqual(lowpass.ble.written[0].preset, { type: 'LowPass', cutoff_hz: 20000 });

        const highpass = await apply('highpass', { hpCutoff: '1' });
        assert.deepEqual(highpass.ble.written[0].preset, { type: 'HighPass', cutoff_hz: 20 });

        const parametric = await apply('parametric', { peqFreq: '0', peqGain: '40', peqQ: '0' });
        assert.deepEqual(parametric.ble.written[0].preset, { type: 'Parametric', center_hz: 20, gain_db: 12, q: 0.1 });
    });

    test('falls back to the defaults for values that do not parse', async () => {
        const { ble } = await apply('parametric', { peqFreq: '', peqGain: 'x', peqQ: 'NaN' });
        assert.deepEqual(ble.written[0].preset, { type: 'Parametric', center_hz: 1000, gain_db: 0, q: 1 });
    });

    test('refuses a band-pass whose low frequency is not below the high one', async () => {
        for (const values of [{ bpLow: '5000', bpHigh: '200' }, { bpLow: '1000', bpHigh: '1000' }]) {
            const { page, ble } = await apply('bandpass', values);
            assert.deepEqual(ble.written, []);
            assert.deepEqual(lastLog(page), {
                text: 'Band-pass error: Low frequency must be less than high frequency',
                type: 'error',
            });
        }
    });

    test('refuses an unknown preset', async () => {
        const { page, ble } = await apply('notch');
        assert.deepEqual(ble.written, []);
        assert.deepEqual(lastLog(page), { text: 'Unknown filter preset: notch', type: 'error' });
    });

    test('reports a missing preset selector', async () => {
        const { page, ble } = await loadConnected();
        ble.written.length = 0;
        page.document.remove('filterPreset');
        page.window.applyFilter();
        assert.deepEqual(ble.written, []);
        assert.deepEqual(lastLog(page), { text: 'Filter preset selector not found', type: 'error' });
    });
});
