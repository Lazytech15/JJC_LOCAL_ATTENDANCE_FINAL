import { useState, useEffect, useRef } from "react"
import Quagga from "quagga-graphite"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { Label } from "./ui/label"
import { X, Camera, Keyboard, AlertCircle } from "lucide-react"

export default function BarcodeScannerComponent({ onScan, onClose }) {
  const [manualInput, setManualInput] = useState("")
  const [isUsingCamera, setIsUsingCamera] = useState(true)
  const [error, setError] = useState("")
  const [scanResult, setScanResult] = useState("Scanning...")
  const [isInitialized, setIsInitialized] = useState(false)
  const scannerRef = useRef(null)

  const initializeQuagga = () => {
    if (!scannerRef.current || isInitialized) return

    Quagga.init({
      inputStream: {
        name: "Live",
        type: "LiveStream",
        target: scannerRef.current,
        constraints: {
          width: 320,
          height: 240,
          facingMode: "environment" // Use back camera
        }
      },
      locator: {
        patchSize: "medium",
        halfSample: true
      },
      numOfWorkers: 0, // Disable workers to avoid CSP issues
      decoder: {
        readers: ["code_128_reader"] // Only Code 128 barcodes
      },
      locate: true
    }, (err) => {
      if (err) {
        console.error("Quagga initialization failed:", err)
        setError("Camera initialization failed: " + err.message)
        setScanResult("Camera error")
        return
      }
      
      console.log("Quagga initialization succeeded")
      setIsInitialized(true)
      setScanResult("Scanning...")
      setError("")
      Quagga.start()
    })

    // Set up the detection handler
    Quagga.onDetected((result) => {
      if (result && result.codeResult && result.codeResult.code) {
        setScanResult("Barcode detected!")
        onScan(result.codeResult.code)
      }
    })

    // Set up processing handler for real-time feedback
    Quagga.onProcessed((result) => {
      if (!result) return
      
      const drawingCtx = Quagga.canvas.ctx.overlay
      const drawingCanvas = Quagga.canvas.dom.overlay

      if (result.boxes) {
        drawingCtx.clearRect(0, 0, parseInt(drawingCanvas.getAttribute("width")), parseInt(drawingCanvas.getAttribute("height")))
        result.boxes.filter((box) => box !== result.box).forEach((box) => {
          Quagga.ImageDebug.drawPath(box, { x: 0, y: 1 }, drawingCtx, { color: "green", lineWidth: 2 })
        })
      }

      if (result.box) {
        Quagga.ImageDebug.drawPath(result.box, { x: 0, y: 1 }, drawingCtx, { color: "#00F", lineWidth: 2 })
      }

      if (result.codeResult && result.codeResult.code) {
        Quagga.ImageDebug.drawPath(result.line, { x: 'x', y: 'y' }, drawingCtx, { color: 'red', lineWidth: 3 })
      }
    })
  }

  const stopQuagga = () => {
    if (isInitialized) {
      Quagga.stop()
      setIsInitialized(false)
    }
  }

  useEffect(() => {
    if (isUsingCamera) {
      // Small delay to ensure DOM is ready
      const timer = setTimeout(initializeQuagga, 100)
      return () => clearTimeout(timer)
    } else {
      stopQuagga()
    }
    
    return () => stopQuagga()
  }, [isUsingCamera])

  useEffect(() => {
    // Cleanup on unmount
    return () => {
      stopQuagga()
    }
  }, [])

  const handleManualSubmit = () => {
    if (manualInput.trim()) {
      onScan(manualInput.trim())
      setManualInput("")
    }
  }

  const handleClose = () => {
    stopQuagga()
    onClose()
  }

  const switchToCamera = () => {
    setIsUsingCamera(true)
    setError("")
    setScanResult("Initializing camera...")
  }

  const switchToManual = () => {
    setIsUsingCamera(false)
    stopQuagga()
    setError("")
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <Card className="w-full max-w-md bg-white">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-lg font-semibold">Scan Code 128 Barcode</CardTitle>
          <Button variant="ghost" size="sm" onClick={handleClose}>
            <X className="w-4 h-4" />
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Toggle Buttons */}
          <div className="flex gap-2">
            <Button
              variant={isUsingCamera ? "default" : "outline"}
              size="sm"
              onClick={switchToCamera}
              className="flex-1"
            >
              <Camera className="w-4 h-4 mr-2" />
              Camera
            </Button>
            <Button
              variant={!isUsingCamera ? "default" : "outline"}
              size="sm"
              onClick={switchToManual}
              className="flex-1"
            >
              <Keyboard className="w-4 h-4 mr-2" />
              Manual
            </Button>
          </div>

          {/* Error Message */}
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3">
              <div className="flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 text-red-600" />
                <p className="text-sm text-red-600">{error}</p>
              </div>
            </div>
          )}

          {isUsingCamera ? (
            <div className="space-y-4">
              <div className="relative bg-gray-100 rounded-lg overflow-hidden">
                <div 
                  ref={scannerRef}
                  className="w-full h-60 bg-black rounded-lg"
                  style={{ position: 'relative' }}
                />
                
                {/* Scanning overlay */}
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="border-2 border-red-500 w-48 h-24 bg-transparent relative">
                    <div className="absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 border-red-500"></div>
                    <div className="absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 border-red-500"></div>
                    <div className="absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 border-red-500"></div>
                    <div className="absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 border-red-500"></div>
                  </div>
                </div>
              </div>
              
              <div className="text-center space-y-2">
                <p className="text-sm text-gray-600">Position the Code 128 barcode within the red frame</p>
                <div className="flex items-center justify-center space-x-2">
                  <div className="animate-pulse w-2 h-2 bg-red-500 rounded-full"></div>
                  <p className="text-xs text-gray-500">{scanResult}</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="barcode">Enter Code 128 Barcode</Label>
                <Input
                  id="barcode"
                  type="text"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="Type or paste barcode here..."
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleManualSubmit()
                    }
                  }}
                />
              </div>
              <Button onClick={handleManualSubmit} className="w-full" disabled={!manualInput.trim()}>
                Submit Barcode
              </Button>
              
              <div className="text-center">
                <p className="text-xs text-gray-500">
                  Enter the Code 128 barcode manually or switch to camera mode
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}