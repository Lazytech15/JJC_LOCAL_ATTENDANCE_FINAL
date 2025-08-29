class BarcodeScanner {
    constructor() {
        this.isScanning = false;
        this.isPaused = false;
        this.isInitialized = false;
        this.currentMode = 'camera';
        this.lastDetectedCode = null;
        this.detectionCooldown = false;
        
        this.initializeElements();
        this.attachEventListeners();
        this.updateUI();
    }
    
    initializeElements() {
        // Mode switching
        this.modeBtns = document.querySelectorAll('.mode-btn');
        this.cameraSection = document.getElementById('camera-section');
        this.manualSection = document.getElementById('manual-section');
        
        // Camera controls
        this.startBtn = document.getElementById('startBtn');
        this.pauseBtn = document.getElementById('pauseBtn');
        this.stopBtn = document.getElementById('stopBtn');
        
        // Status and display
        this.statusElement = document.querySelector('.status');
        this.statusText = document.getElementById('statusText');
        this.scanner = document.getElementById('scanner');
        this.pauseOverlay = document.getElementById('pauseOverlay');
        
        // Manual input
        this.barcodeInput = document.getElementById('barcodeInput');
        this.submitBtn = document.getElementById('submitBtn');
        
        // Result display
        this.result = document.getElementById('result');
        this.resultText = document.getElementById('resultText');
    }
    
    attachEventListeners() {
        // Mode switching
        this.modeBtns.forEach(btn => {
            btn.addEventListener('click', () => this.switchMode(btn.dataset.mode));
        });
        
        // Camera controls
        this.startBtn.addEventListener('click', () => this.startScanner());
        this.pauseBtn.addEventListener('click', () => this.pauseScanner());
        this.stopBtn.addEventListener('click', () => this.stopScanner());
        
        // Manual input
        this.barcodeInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                this.handleManualSubmit();
            }
        });
        
        this.submitBtn.addEventListener('click', () => this.handleManualSubmit());
        
        // Clear result on input
        this.barcodeInput.addEventListener('input', () => {
            this.hideResult();
        });
    }
    
    switchMode(mode) {
        if (this.currentMode === mode) return;
        
        this.currentMode = mode;
        
        // Update mode buttons
        this.modeBtns.forEach(btn => {
            btn.classList.toggle('active', btn.dataset.mode === mode);
        });
        
        // Show/hide sections
        if (mode === 'camera') {
            this.cameraSection.style.display = 'block';
            this.manualSection.classList.remove('active');
        } else {
            this.cameraSection.style.display = 'none';
            this.manualSection.classList.add('active');
            this.stopScanner();
            // Focus on input when switching to manual mode
            setTimeout(() => this.barcodeInput.focus(), 100);
        }
        
        this.hideResult();
    }
    
    async startScanner() {
        try {
            if (!this.isInitialized) {
                await this.initializeQuagga();
            } else if (this.isPaused) {
                Quagga.start();
                this.isPaused = false;
            }
            
            this.isScanning = true;
            this.updateUI();
            this.updateStatus('scanning', 'Scanning for barcodes...');
            
        } catch (error) {
            console.error('Failed to start scanner:', error);
            this.updateStatus('error', `Failed to start camera: ${error.message}`);
            this.showResult('error', `Camera Error: ${error.message}`);
        }
    }
    
    pauseScanner() {
        if (this.isScanning && !this.isPaused) {
            Quagga.stop();
            this.isPaused = true;
            this.isScanning = false;
            this.pauseOverlay.style.display = 'flex';
            this.updateUI();
            this.updateStatus('paused', 'Scanner paused');
        }
    }
    
    stopScanner() {
        try {
            if (this.isInitialized) {
                Quagga.stop();
            }
        } catch (error) {
            console.log('Quagga cleanup error:', error);
        }
        
        this.isScanning = false;
        this.isPaused = false;
        this.isInitialized = false;
        this.pauseOverlay.style.display = 'none';
        this.updateUI();
        this.updateStatus('scanning', 'Ready to start scanning');
    }
    
    async initializeQuagga() {
        return new Promise((resolve, reject) => {
            // Check if Quagga is available
            if (typeof Quagga === 'undefined') {
                reject(new Error('Quagga library not loaded'));
                return;
            }
            
            const config = {
                inputStream: {
                    name: "Live",
                    type: "LiveStream",
                    target: this.scanner,
                    constraints: {
                        width: { min: 320, ideal: 640, max: 1280 },
                        height: { min: 240, ideal: 480, max: 720 },
                        facingMode: "environment",
                        aspectRatio: { min: 1, max: 2 }
                    }
                },
                locator: {
                    patchSize: "medium",
                    halfSample: true
                },
                numOfWorkers: navigator.hardwareConcurrency || 2,
                decoder: {
                    readers: ["code_128_reader"],
                    debug: {
                        drawBoundingBox: true,
                        showFrequency: true,
                        drawScanline: true,
                        showPattern: true
                    }
                },
                locate: true
            };
            
            Quagga.init(config, (err) => {
                if (err) {
                    console.error("Quagga initialization failed:", err);
                    reject(err);
                    return;
                }
                
                console.log("Quagga initialization succeeded");
                this.isInitialized = true;
                
                // Set up detection handler
                Quagga.onDetected((result) => this.handleDetection(result));
                
                // Set up processing handler for visual feedback
                Quagga.onProcessed((result) => this.handleProcessed(result));
                
                Quagga.start();
                resolve();
            });
        });
    }
    
    handleDetection(result) {
        if (!result || !result.codeResult || !result.codeResult.code || this.detectionCooldown) {
            return;
        }
        
        const code = result.codeResult.code;
        
        // Avoid duplicate detections
        if (code === this.lastDetectedCode) {
            return;
        }
        
        this.lastDetectedCode = code;
        this.detectionCooldown = true;
        
        // Update status
        this.updateStatus('detected', `Barcode detected: ${code}`);
        
        // Show success result
        this.showResult('success', `✅ Barcode detected: <strong>${code}</strong>`);
        
        // Send to parent window if in iframe, or handle locally
        this.handleBarcodeResult(code);
        
        // Reset cooldown after 2 seconds
        setTimeout(() => {
            this.detectionCooldown = false;
            this.lastDetectedCode = null;
            if (this.isScanning) {
                this.updateStatus('scanning', 'Scanning for barcodes...');
            }
        }, 2000);
    }
    
    handleProcessed(result) {
        if (!result) return;
        
        const drawingCtx = Quagga.canvas.ctx.overlay;
        const drawingCanvas = Quagga.canvas.dom.overlay;
        
        if (result.boxes) {
            drawingCtx.clearRect(
                0, 0, 
                parseInt(drawingCanvas.getAttribute("width")), 
                parseInt(drawingCanvas.getAttribute("height"))
            );
            
            result.boxes.filter(box => box !== result.box).forEach(box => {
                Quagga.ImageDebug.drawPath(box, { x: 0, y: 1 }, drawingCtx, { 
                    color: "green", 
                    lineWidth: 2 
                });
            });
        }
        
        if (result.box) {
            Quagga.ImageDebug.drawPath(result.box, { x: 0, y: 1 }, drawingCtx, { 
                color: "#00F", 
                lineWidth: 2 
            });
        }
        
        if (result.codeResult && result.codeResult.code) {
            Quagga.ImageDebug.drawPath(result.line, { x: 'x', y: 'y' }, drawingCtx, { 
                color: 'red', 
                lineWidth: 3 
            });
        }
    }
    
    handleManualSubmit() {
        const code = this.barcodeInput.value.trim();
        
        if (!code) {
            this.showResult('error', 'Please enter a barcode');
            return;
        }
        
        // Validate Code 128 format (basic validation)
        if (code.length < 3) {
            this.showResult('error', 'Barcode too short. Please enter a valid Code 128 barcode.');
            return;
        }
        
        this.showResult('success', `✅ Barcode submitted: <strong>${code}</strong>`);
        this.handleBarcodeResult(code);
        
        // Clear input after successful submission
        this.barcodeInput.value = '';
    }
    
    handleBarcodeResult(code) {
        console.log('Barcode detected/submitted:', code);
        
        // Try to communicate with parent window (if in iframe)
        try {
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({
                    type: 'BARCODE_SCANNED',
                    code: code,
                    timestamp: new Date().toISOString()
                }, '*');
            }
        } catch (error) {
            console.log('Cannot communicate with parent window:', error);
        }
        
        // Also dispatch a custom event for local handling
        const event = new CustomEvent('barcodeScanned', {
            detail: {
                code: code,
                timestamp: new Date().toISOString()
            }
        });
        window.dispatchEvent(event);
        
        // For standalone usage, you might want to make an API call here
        // this.sendToAttendanceSystem(code);
    }
    
    // Uncomment and modify this method to integrate with your attendance system
    /*
    async sendToAttendanceSystem(barcode) {
        try {
            const response = await fetch('http://localhost:3001/api/employee/' + barcode);
            const data = await response.json();
            
            if (data.employee) {
                // Handle employee found
                this.showResult('success', `Employee found: ${data.employee.first_name} ${data.employee.last_name}`);
            } else {
                this.showResult('error', 'Employee not found');
            }
        } catch (error) {
            console.error('API call failed:', error);
            this.showResult('error', 'Failed to connect to attendance system');
        }
    }
    */
    
    updateStatus(type, text) {
        this.statusElement.className = `status ${type}`;
        this.statusText.textContent = text;
    }
    
    showResult(type, message) {
        this.result.className = `result ${type}`;
        this.resultText.innerHTML = message;
        
        // Auto-hide success messages after 5 seconds
        if (type === 'success') {
            setTimeout(() => {
                this.hideResult();
            }, 5000);
        }
    }
    
    hideResult() {
        this.result.className = 'result';
    }
    
    updateUI() {
        // Update button states
        this.startBtn.disabled = this.isScanning;
        this.pauseBtn.disabled = !this.isScanning;
        this.stopBtn.disabled = !this.isScanning && !this.isPaused;
        
        // Update scanner overlay
        if (this.isPaused) {
            this.pauseOverlay.style.display = 'flex';
        } else {
            this.pauseOverlay.style.display = 'none';
        }
    }
}

// Initialize the scanner when the page loads
document.addEventListener('DOMContentLoaded', () => {
    window.barcodeScanner = new BarcodeScanner();
    
    // Listen for barcode scanned events
    window.addEventListener('barcodeScanned', (event) => {
        console.log('Barcode event received:', event.detail);
        // You can add additional handling here
    });
    
    // Handle messages from parent window (if embedded in iframe)
    window.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'SCANNER_COMMAND') {
            const scanner = window.barcodeScanner;
            
            switch (event.data.command) {
                case 'start':
                    scanner.startScanner();
                    break;
                case 'pause':
                    scanner.pauseScanner();
                    break;
                case 'stop':
                    scanner.stopScanner();
                    break;
                case 'switch_to_camera':
                    scanner.switchMode('camera');
                    break;
                case 'switch_to_manual':
                    scanner.switchMode('manual');
                    break;
            }
        }
    });
});

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
    if (window.barcodeScanner) {
        window.barcodeScanner.stopScanner();
    }
});

// Export for use in modules (if needed)
if (typeof module !== 'undefined' && module.exports) {
    module.exports = BarcodeScanner;
}