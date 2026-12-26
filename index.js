// Script of index.html, the ESP32 audio DSP control page (Web Bluetooth).
//
// A classic script that defines one global, guitarControlPage. index.html
// calls it with its window; everything the script takes from the browser
// comes from that window, so web-tests/ runs it against a fake one.
globalThis.guitarControlPage = function guitarControlPage(window) {
        const { document, navigator, TextEncoder, TextDecoder } = window;

        // BLE UUIDs (must match ESP32 firmware)
        const SERVICE_UUID = '12345678-1234-5678-1234-56789abcdef0';
        const CONTROL_CHAR_UUID = '12345678-1234-5678-1234-56789abcdef1';
        const STATUS_CHAR_UUID = '12345678-1234-5678-1234-56789abcdef2';
        
        // State
        let device = null;
        let server = null;
        let controlChar = null;
        let statusChar = null;
        
        // Logging
        function log(message, type = 'info') {
            const logDiv = document.getElementById('log');
            const entry = document.createElement('div');
            entry.className = `log-entry ${type}`;
            entry.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
            logDiv.appendChild(entry);
            logDiv.scrollTop = logDiv.scrollHeight;
        }
        
        // BLE Connection
        async function connectBLE() {
            try {
                log('Requesting BLE device...');

                device = await navigator.bluetooth.requestDevice({
                    filters: [{ services: [SERVICE_UUID] }],
                    optionalServices: [SERVICE_UUID]
                });

                if (!device) {
                    throw new Error('No device selected');
                }

                const deviceName = device.name || 'Unknown Device';
                log(`Found device: ${deviceName}`);
                showDeviceName(deviceName);

                device.addEventListener('gattserverdisconnected', onDisconnected);

                log('Connecting to GATT server...');
                if (!device.gatt) {
                    throw new Error('Device does not support GATT');
                }
                server = await device.gatt.connect();

                if (!server) {
                    throw new Error('Failed to connect to GATT server');
                }

                log('Getting service...');
                const service = await server.getPrimaryService(SERVICE_UUID);

                if (!service) {
                    throw new Error('Audio DSP service not found on device');
                }

                log('Getting characteristics...');
                controlChar = await service.getCharacteristic(CONTROL_CHAR_UUID);
                statusChar = await service.getCharacteristic(STATUS_CHAR_UUID);

                if (!controlChar || !statusChar) {
                    throw new Error('Required characteristics not found on device');
                }

                // Subscribe to status notifications
                await statusChar.startNotifications();
                statusChar.addEventListener('characteristicvaluechanged', onStatusUpdate);

                onConnected();
                log('Connected!', 'success');

                // Request initial status
                await sendCommand({ type: 'GetStatus' });

            } catch (error) {
                resetAfterFailedConnection(error);
            }
        }

        function showDeviceName(name) {
            const deviceNameEl = document.getElementById('deviceName');
            if (deviceNameEl) {
                deviceNameEl.textContent = name;
            }
        }

        // Reports a failed connection attempt and resets the state. A failure
        // after the GATT connection was opened (missing service or
        // characteristic, notifications refused) would otherwise leave the
        // link up with nothing left to disconnect it, so it is dropped before
        // the device is forgotten.
        function resetAfterFailedConnection(error) {
            const errorMessage = error?.message ? error.message : 'Unknown connection error';
            log(`Error: ${errorMessage}`, 'error');

            const failedDevice = device;
            device = null;
            server = null;
            controlChar = null;
            statusChar = null;
            if (failedDevice) {
                failedDevice.removeEventListener('gattserverdisconnected', onDisconnected);
                if (failedDevice.gatt?.connected) {
                    failedDevice.gatt.disconnect();
                }
            }
            showDeviceName('--');
        }
        
        function onConnected() {
            document.getElementById('bleStatus').textContent = 'Connected';
            document.getElementById('bleStatus').className = 'status-value connected';
            document.getElementById('connectBtn').classList.add('hidden');
            document.getElementById('disconnectBtn').classList.remove('hidden');
            document.getElementById('statusCard').classList.remove('hidden');
            document.getElementById('volumeCard').classList.remove('hidden');
            document.getElementById('filterCard').classList.remove('hidden');
            document.getElementById('btCard').classList.remove('hidden');
        }
        
        function onDisconnected() {
            log('Disconnected', 'error');
            document.getElementById('bleStatus').textContent = 'Disconnected';
            document.getElementById('bleStatus').className = 'status-value disconnected';
            document.getElementById('deviceName').textContent = '--';
            document.getElementById('connectBtn').classList.remove('hidden');
            document.getElementById('disconnectBtn').classList.add('hidden');
            document.getElementById('statusCard').classList.add('hidden');
            document.getElementById('volumeCard').classList.add('hidden');
            document.getElementById('filterCard').classList.add('hidden');
            document.getElementById('btCard').classList.add('hidden');
        }
        
        async function disconnectBLE() {
            if (device?.gatt.connected) {
                device.gatt.disconnect();
            }
        }
        
        // Status updates
        function onStatusUpdate(event) {
            if (!event?.target?.value) {
                log('Received empty status update', 'error');
                return;
            }

            const value = event.target.value;
            const decoder = new TextDecoder();
            try {
                const decoded = decoder.decode(value);
                if (!decoded || decoded.trim() === '') {
                    log('Received empty status data', 'info');
                    return;
                }
                const status = JSON.parse(decoded);
                if (status && typeof status === 'object') {
                    updateStatusDisplay(status);
                } else {
                    log('Received invalid status format', 'error');
                }
            } catch {
                // Not JSON: the binary (postcard) format, which this page
                // cannot decode yet, so it only notes that an update came.
                log('Received status update (binary)', 'info');
            }
        }

        function updateStatusDisplay(status) {
            if (!status || typeof status !== 'object') {
                log('Invalid status object received', 'error');
                return;
            }

            const usbStatusEl = document.getElementById('usbStatus');
            const headphoneStatusEl = document.getElementById('headphoneStatus');
            const streamingStatusEl = document.getElementById('streamingStatus');
            const latencyStatusEl = document.getElementById('latencyStatus');

            if (usbStatusEl) {
                usbStatusEl.textContent = status.usb_connected === true ? 'Connected' : 'Disconnected';
            }
            if (headphoneStatusEl) {
                headphoneStatusEl.textContent = status.headphone_connected === true ? 'Connected' : 'Disconnected';
            }
            if (streamingStatusEl) {
                streamingStatusEl.textContent = status.headphone_streaming === true ? 'Streaming' : 'Idle';
            }
            if (latencyStatusEl) {
                const latency = typeof status.latency_ms === 'number' && !Number.isNaN(status.latency_ms)
                    ? status.latency_ms
                    : '--';
                latencyStatusEl.textContent = `${latency} ms`;
            }
        }
        
        // Send command to ESP32
        async function sendCommand(cmd) {
            if (!controlChar) {
                log('Not connected', 'error');
                return;
            }
            
            try {
                // Simple JSON encoding (in production, use postcard/binary)
                const encoder = new TextEncoder();
                const data = encoder.encode(JSON.stringify(cmd));
                await controlChar.writeValue(data);
                log(`Sent: ${cmd.type}`, 'success');
            } catch (error) {
                log(`Send error: ${error.message}`, 'error');
            }
        }
        
        // Volume control
        async function updateVolume(value) {
            const volumeValueEl = document.getElementById('volumeValue');
            const parsedValue = Number.parseInt(value, 10);

            if (Number.isNaN(parsedValue)) {
                log('Invalid volume value', 'error');
                return;
            }

            // Clamp value to valid range
            const clampedValue = Math.max(0, Math.min(100, parsedValue));

            if (volumeValueEl) {
                volumeValueEl.textContent = `${clampedValue}%`;
            }
            await sendCommand({ type: 'SetVolume', value: clampedValue });
        }
        
        // Filter controls
        function updateFilterPreset(preset) {
            // Hide all param sections
            document.getElementById('lowpassParams').classList.add('hidden');
            document.getElementById('highpassParams').classList.add('hidden');
            document.getElementById('bandpassParams').classList.add('hidden');
            document.getElementById('parametricParams').classList.add('hidden');
            
            // Show relevant params
            switch (preset) {
                case 'lowpass':
                    document.getElementById('lowpassParams').classList.remove('hidden');
                    break;
                case 'highpass':
                    document.getElementById('highpassParams').classList.remove('hidden');
                    break;
                case 'bandpass':
                    document.getElementById('bandpassParams').classList.remove('hidden');
                    break;
                case 'parametric':
                    document.getElementById('parametricParams').classList.remove('hidden');
                    break;
            }
        }
        
        function updateLpCutoff(value) {
            const el = document.getElementById('lpCutoffValue');
            if (el) {
                el.textContent = `${value} Hz`;
            }
        }

        function updateHpCutoff(value) {
            const el = document.getElementById('hpCutoffValue');
            if (el) {
                el.textContent = `${value} Hz`;
            }
        }

        function updateBpLow(value) {
            const el = document.getElementById('bpLowValue');
            if (el) {
                el.textContent = `${value} Hz`;
            }
        }

        function updateBpHigh(value) {
            const el = document.getElementById('bpHighValue');
            if (el) {
                el.textContent = `${value} Hz`;
            }
        }

        function updatePeqFreq(value) {
            const el = document.getElementById('peqFreqValue');
            if (el) {
                el.textContent = `${value} Hz`;
            }
        }

        function updatePeqGain(value) {
            const el = document.getElementById('peqGainValue');
            if (el) {
                el.textContent = `${value} dB`;
            }
        }

        function updatePeqQ(value) {
            const el = document.getElementById('peqQValue');
            if (el) {
                el.textContent = value;
            }
        }
        
        // Helper function to safely parse integer values from DOM elements
        function safeParseInt(elementId, defaultValue, min, max) {
            const el = document.getElementById(elementId);
            if (!el) {
                log(`Element '${elementId}' not found`, 'error');
                return defaultValue;
            }
            const value = Number.parseInt(el.value, 10);
            if (Number.isNaN(value)) {
                log(`Invalid value for '${elementId}'`, 'error');
                return defaultValue;
            }
            return Math.max(min, Math.min(max, value));
        }

        // Helper function to safely parse float values from DOM elements
        function safeParseFloat(elementId, defaultValue, min, max) {
            const el = document.getElementById(elementId);
            if (!el) {
                log(`Element '${elementId}' not found`, 'error');
                return defaultValue;
            }
            const value = Number.parseFloat(el.value);
            if (Number.isNaN(value)) {
                log(`Invalid value for '${elementId}'`, 'error');
                return defaultValue;
            }
            return Math.max(min, Math.min(max, value));
        }

        async function applyFilter() {
            const presetEl = document.getElementById('filterPreset');
            if (!presetEl) {
                log('Filter preset selector not found', 'error');
                return;
            }

            const preset = presetEl.value;
            let cmd = { type: 'SetFilterPreset' };

            // Audio frequency range constants
            const MIN_FREQ = 20;
            const MAX_FREQ = 20000;

            switch (preset) {
                case 'bypass':
                    cmd.preset = { type: 'Bypass' };
                    break;
                case 'lowpass': {
                    const cutoff = safeParseInt('lpCutoff', 5000, MIN_FREQ, MAX_FREQ);
                    cmd.preset = { type: 'LowPass', cutoff_hz: cutoff };
                    break;
                }
                case 'highpass': {
                    const cutoff = safeParseInt('hpCutoff', 200, MIN_FREQ, MAX_FREQ);
                    cmd.preset = { type: 'HighPass', cutoff_hz: cutoff };
                    break;
                }
                case 'bandpass': {
                    const lowHz = safeParseInt('bpLow', 200, MIN_FREQ, MAX_FREQ);
                    const highHz = safeParseInt('bpHigh', 5000, MIN_FREQ, MAX_FREQ);

                    // Validate low_hz < high_hz
                    if (lowHz >= highHz) {
                        log('Band-pass error: Low frequency must be less than high frequency', 'error');
                        return;
                    }

                    cmd.preset = {
                        type: 'BandPass',
                        low_hz: lowHz,
                        high_hz: highHz
                    };
                    break;
                }
                case 'parametric': {
                    const centerHz = safeParseInt('peqFreq', 1000, MIN_FREQ, MAX_FREQ);
                    const gainDb = safeParseFloat('peqGain', 0, -12, 12);
                    // Clamped to the slider's range, so Q is always positive
                    const q = safeParseFloat('peqQ', 1, 0.1, 10);

                    cmd.preset = {
                        type: 'Parametric',
                        center_hz: centerHz,
                        gain_db: gainDb,
                        q: q
                    };
                    break;
                }
                default:
                    log(`Unknown filter preset: ${preset}`, 'error');
                    return;
            }

            await sendCommand(cmd);
        }
        
        // Bluetooth headphone discovery
        async function startDiscovery() {
            await sendCommand({ type: 'StartDiscovery' });
            document.getElementById('deviceList').innerHTML = '<p style="color: var(--text-dim);">Scanning...</p>';
        }
        
        // Check Web Bluetooth support
        if (!navigator.bluetooth) {
            log('Web Bluetooth not supported! Use Chrome on desktop or Android.', 'error');
            document.getElementById('connectBtn').disabled = true;
        } else {
            log('Web Bluetooth available. Click Connect to start.');
        }

        // Every top-level function is a property of window, as it was when this
        // was an inline classic script (inline event handlers call them).
        Object.assign(window, {
            log,
            showDeviceName,
            resetAfterFailedConnection,
            connectBLE,
            onConnected,
            onDisconnected,
            disconnectBLE,
            onStatusUpdate,
            updateStatusDisplay,
            sendCommand,
            updateVolume,
            updateFilterPreset,
            updateLpCutoff,
            updateHpCutoff,
            updateBpLow,
            updateBpHigh,
            updatePeqFreq,
            updatePeqGain,
            updatePeqQ,
            safeParseInt,
            safeParseFloat,
            applyFilter,
            startDiscovery,
        });

        // The script's state, for web-tests/ (the page does not use it).
        return () => ({ device, server, controlChar, statusChar });
};
