import { useState, useEffect, useRef } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card"
import { Button } from "../components/ui/button"
import { Badge } from "../components/ui/badge"
import { Scan, Keyboard, Camera, Check, X, Zap, Wifi, WifiOff } from "lucide-react"
import io from 'socket.io-client'

export function BarcodeScanner({ onBarcodeScanned, isProcessing = false }) {
  const [scanMode, setScanMode] = useState("hardware") // "hardware", "camera", "manual"
  const [manualInput, setManualInput] = useState("")
  const [lastScannedCode, setLastScannedCode] = useState("")
  const [scanHistory, setScanHistory] = useState([])
  const [isListening, setIsListening] = useState(false)
  const [wsConnected, setWsConnected] = useState(false)
  const [wsStatus, setWsStatus] = useState('disconnected') // 'disconnected', 'connecting', 'connected', 'error'
  const [attendanceStatus, setAttendanceStatus] = useState(null)
  const [realTimeUpdates, setRealTimeUpdates] = useState([])
  
  const inputRef = useRef(null)
  const scanBufferRef = useRef("")
  const scanTimeoutRef = useRef(null)
  const socketRef = useRef(null)
  const reconnectTimeoutRef = useRef(null)

  const API_BASE = window.electronAPI?.getApiBaseUrl() || 'http://localhost:3001';

  // WebSocket connection management
  useEffect(() => {
    const connectWebSocket = () => {
      setWsStatus('connecting')
      
      try {
        socketRef.current = io(API_BASE, {
          transports: ['websocket', 'polling'],
          timeout: 5000,
          reconnection: true,
          reconnectionAttempts: 5,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 5000,
        })

        socketRef.current.on('connect', () => {
          console.log('WebSocket connected to attendance system')
          setWsConnected(true)
          setWsStatus('connected')
          
          // Clear any reconnection timeout
          if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current)
            reconnectTimeoutRef.current = null
          }
        })

        socketRef.current.on('disconnect', (reason) => {
          console.log('WebSocket disconnected:', reason)
          setWsConnected(false)
          setWsStatus('disconnected')
          setAttendanceStatus(null)
          
          // Auto-reconnect after 3 seconds if not manually disconnected
          if (reason !== 'io client disconnect') {
            reconnectTimeoutRef.current = setTimeout(() => {
              console.log('Attempting to reconnect...')
              connectWebSocket()
            }, 3000)
          }
        })

        socketRef.current.on('connect_error', (error) => {
          console.error('WebSocket connection error:', error)
          setWsConnected(false)
          setWsStatus('error')
          
          // Retry connection after 5 seconds
          reconnectTimeoutRef.current = setTimeout(() => {
            console.log('Retrying WebSocket connection...')
            connectWebSocket()
          }, 5000)
        })

        socketRef.current.on('connected', (data) => {
          console.log('Server connection confirmed:', data.message)
          addRealTimeUpdate('system', 'Connected to attendance system')
        })

        socketRef.current.on('attendanceStatusUpdate', (data) => {
          console.log('Attendance status update received:', data)
          setAttendanceStatus(data.status)
          addRealTimeUpdate('attendance', `Status updated for ${data.barcode}`)
        })

        socketRef.current.on('clockIn', (data) => {
          console.log('Clock-in update received:', data)
          addRealTimeUpdate('clock_in', `${data.employee.first_name} ${data.employee.last_name} - ${data.message}`)
        })

        socketRef.current.on('clockOut', (data) => {
          console.log('Clock-out update received:', data)
          addRealTimeUpdate('clock_out', `${data.employee.first_name} ${data.employee.last_name} - ${data.message}`)
        })

        socketRef.current.on('attendanceListUpdate', (data) => {
          console.log('Attendance list updated:', data.count, 'records')
          addRealTimeUpdate('list_update', `Attendance list updated (${data.count} records)`)
        })

        socketRef.current.on('attendanceSummaryUpdate', (data) => {
          console.log('Attendance summary updated:', data.summary)
          addRealTimeUpdate('summary', `Attendance summary refreshed`)
        })

        socketRef.current.on('employeeSync', (data) => {
          console.log('Employee sync update:', data)
          addRealTimeUpdate('sync', data.message)
        })

        socketRef.current.on('timeUpdate', (data) => {
          // Optional: Handle time updates if needed
          console.log('Time update received:', data.timeOnly)
        })

        socketRef.current.on('error', (error) => {
          console.error('WebSocket error:', error)
          addRealTimeUpdate('error', `Error: ${error.message}`, 'error')
        })

      } catch (error) {
        console.error('Failed to initialize WebSocket:', error)
        setWsStatus('error')
      }
    }

    // Initial connection
    connectWebSocket()

    // Cleanup on unmount
    return () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current)
      }
      
      if (socketRef.current) {
        socketRef.current.disconnect()
        socketRef.current = null
      }
      
      setWsConnected(false)
      setWsStatus('disconnected')
    }
  }, [])

  // Add real-time update to the list
  const addRealTimeUpdate = (type, message, level = 'info') => {
    const update = {
      id: Date.now(),
      type,
      message,
      level,
      timestamp: new Date()
    }
    
    setRealTimeUpdates(prev => [update, ...prev.slice(0, 4)]) // Keep last 5 updates
  }

  // Request attendance status via WebSocket
  const requestAttendanceStatus = (barcode) => {
    if (socketRef.current && wsConnected) {
      console.log('Requesting attendance status for:', barcode)
      socketRef.current.emit('requestAttendanceStatus', barcode)
    }
  }

  // Hardware scanner listener for Goojprt
  useEffect(() => {
    let keyBuffer = ""
    let keyTimeout = null

    const handleKeyPress = (event) => {
      // Only capture if we're in hardware mode and not focused on manual input
      if (scanMode !== "hardware" || document.activeElement === inputRef.current) {
        return
      }

      // Prevent default behavior for barcode scanner input
      if (event.target === document.body) {
        event.preventDefault()
      }

      const char = event.key

      // Clear previous timeout
      if (keyTimeout) {
        clearTimeout(keyTimeout)
      }

      // Add character to buffer if it's printable
      if (char.length === 1) {
        keyBuffer += char
        setIsListening(true)
      }

      // Handle Enter key (barcode scanner usually ends with Enter)
      if (char === "Enter" && keyBuffer.trim().length > 0) {
        const scannedCode = keyBuffer.trim()
        handleScannedCode(scannedCode)
        keyBuffer = ""
        setIsListening(false)
        return
      }

      // Set timeout to clear buffer if no Enter is received
      keyTimeout = setTimeout(() => {
        if (keyBuffer.length > 0) {
          // If we have accumulated characters but no Enter, treat as complete scan
          const scannedCode = keyBuffer.trim()
          if (scannedCode.length >= 3) { // Minimum barcode length
            handleScannedCode(scannedCode)
          }
          keyBuffer = ""
          setIsListening(false)
        }
      }, 100) // 100ms timeout between keystrokes
    }

    // Add event listeners
    document.addEventListener("keydown", handleKeyPress, true)

    return () => {
      document.removeEventListener("keydown", handleKeyPress, true)
      if (keyTimeout) {
        clearTimeout(keyTimeout)
      }
    }
  }, [scanMode])

  const handleScannedCode = (code) => {
    if (!code || code.length < 3) return

    setLastScannedCode(code)
    
    // Add to scan history
    const scanRecord = {
      code,
      timestamp: new Date(),
      id: Date.now()
    }
    
    setScanHistory(prev => [scanRecord, ...prev.slice(0, 4)]) // Keep last 5 scans

    // Request real-time attendance status via WebSocket
    if (wsConnected) {
      requestAttendanceStatus(code)
      addRealTimeUpdate('scan', `Scanned: ${code}`)
    }

    // Call parent callback
    onBarcodeScanned(code)
  }

  const handleManualSubmit = () => {
    if (manualInput.trim()) {
      handleScannedCode(manualInput.trim())
      setManualInput("")
    }
  }

  const handleManualKeyPress = (e) => {
    if (e.key === "Enter") {
      handleManualSubmit()
    }
  }

  const formatTime = (date) => {
    return date.toLocaleTimeString("en-US", {
      hour12: true,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    })
  }

  const getScanModeIcon = () => {
    switch (scanMode) {
      case "hardware":
        return <Zap className="w-5 h-5" />
      case "camera":
        return <Camera className="w-5 h-5" />
      case "manual":
        return <Keyboard className="w-5 h-5" />
      default:
        return <Scan className="w-5 h-5" />
    }
  }

  const getScanModeColor = () => {
    switch (scanMode) {
      case "hardware":
        return isListening ? "bg-green-500" : "bg-blue-500"
      case "camera":
        return "bg-purple-500"
      case "manual":
        return "bg-orange-500"
      default:
        return "bg-gray-500"
    }
  }

  const getWebSocketStatusColor = () => {
    switch (wsStatus) {
      case 'connected':
        return 'text-green-600'
      case 'connecting':
        return 'text-yellow-600'
      case 'error':
        return 'text-red-600'
      default:
        return 'text-gray-600'
    }
  }

  const getWebSocketStatusIcon = () => {
    if (wsConnected) {
      return <Wifi className="w-4 h-4" />
    }
    return <WifiOff className="w-4 h-4" />
  }

  const getUpdateTypeColor = (type, level) => {
    if (level === 'error') return 'text-red-600'
    
    switch (type) {
      case 'clock_in':
        return 'text-green-600'
      case 'clock_out':
        return 'text-blue-600'
      case 'scan':
        return 'text-purple-600'
      case 'sync':
        return 'text-indigo-600'
      case 'system':
        return 'text-gray-600'
      default:
        return 'text-gray-700'
    }
  }

  return (
    <Card className="h-full flex flex-col bg-gradient-to-br from-white to-slate-50 border-none shadow-lg">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-3">
            <div className={`p-2 ${getScanModeColor()} rounded-lg text-white transition-all duration-300`}>
              {getScanModeIcon()}
            </div>
            <div>
              <h3 className="text-lg font-semibold text-gray-900">Barcode Scanner</h3>
              <p className="text-sm text-gray-500 font-normal">
                {scanMode === "hardware" && "Goojprt Hardware Scanner"}
                {scanMode === "camera" && "Camera Scanner"}
                {scanMode === "manual" && "Manual Input"}
              </p>
            </div>
          </CardTitle>
          
          {/* WebSocket Status */}
          {/* <div className="flex items-center gap-2">
            <div className={`flex items-center gap-1 ${getWebSocketStatusColor()}`}>
              {getWebSocketStatusIcon()}
              <span className="text-xs font-medium capitalize">{wsStatus}</span>
            </div>
          </div> */}
        </div>

        {/* Mode Selection */}
        <div className="flex gap-2 mt-3">
          <Button
            variant={scanMode === "hardware" ? "default" : "outline"}
            size="sm"
            onClick={() => setScanMode("hardware")}
            className={`flex items-center gap-2 ${
              scanMode === "hardware" 
                ? "bg-blue-600 hover:bg-blue-700 text-white" 
                : "hover:bg-blue-50 text-gray-600"
            }`}
          >
            <Zap className="w-4 h-4" />
            Hardware
          </Button>
          <Button
            variant={scanMode === "manual" ? "default" : "outline"}
            size="sm"
            onClick={() => setScanMode("manual")}
            className={`flex items-center gap-2 ${
              scanMode === "manual" 
                ? "bg-orange-600 hover:bg-orange-700 text-white" 
                : "hover:bg-orange-50 text-gray-600"
            }`}
          >
            <Keyboard className="w-4 h-4" />
            Manual
          </Button>
        </div>
      </CardHeader>

      <CardContent className="flex-1 flex flex-col space-y-4">
        {/* Status Indicator */}
        <div className={`p-4 rounded-lg border-2 transition-all duration-300 ${
          isProcessing 
            ? "border-yellow-200 bg-yellow-50" 
            : isListening && scanMode === "hardware"
            ? "border-green-200 bg-green-50"
            : "border-gray-200 bg-gray-50"
        }`}>
          <div className="flex items-center justify-center gap-3">
            {isProcessing ? (
              <>
                <div className="animate-spin rounded-full h-6 w-6 border-2 border-yellow-600 border-t-transparent"></div>
                <span className="text-yellow-700 font-medium">Processing...</span>
              </>
            ) : isListening && scanMode === "hardware" ? (
              <>
                <div className="w-3 h-3 bg-green-500 rounded-full animate-pulse"></div>
                <span className="text-green-700 font-medium">Listening for barcode...</span>
              </>
            ) : scanMode === "hardware" ? (
              <>
                <div className="w-3 h-3 bg-blue-500 rounded-full"></div>
                <span className="text-blue-700 font-medium">Ready to scan</span>
              </>
            ) : scanMode === "manual" ? (
              <>
                <Keyboard className="w-5 h-5 text-orange-600" />
                <span className="text-orange-700 font-medium">Manual input mode</span>
              </>
            ) : (
              <>
                <Scan className="w-5 h-5 text-gray-600" />
                <span className="text-gray-700 font-medium">Scanner ready</span>
              </>
            )}
          </div>
        </div>

        {/* Manual Input */}
        {scanMode === "manual" && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <input
                ref={inputRef}
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                onKeyPress={handleManualKeyPress}
                placeholder="Enter barcode manually..."
                className="flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent outline-none transition-all"
                disabled={isProcessing}
              />
              <Button
                onClick={handleManualSubmit}
                disabled={!manualInput.trim() || isProcessing}
                className="bg-orange-600 hover:bg-orange-700 text-white px-4"
              >
                <Check className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}

        {/* Instructions */}
        <div className="text-center text-sm text-gray-600 bg-white rounded-lg p-3 border">
          {scanMode === "hardware" && (
            <div>
              <p className="font-medium mb-1">Hardware Scanner Instructions:</p>
              <p>Point the Goojprt scanner at a barcode and press the trigger button</p>
            </div>
          )}
          {scanMode === "manual" && (
            <div>
              <p className="font-medium mb-1">Manual Input Instructions:</p>
              <p>Type or paste the barcode number and press Enter</p>
            </div>
          )}
        </div>

        {/* Last Scanned with Attendance Status */}
        {lastScannedCode && (
          <div className="bg-gradient-to-r from-green-50 to-emerald-50 border-2 border-green-200 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-2">
              <div className="w-3 h-3 bg-green-500 rounded-full"></div>
              <span className="text-green-700 font-medium text-sm">Last Scanned</span>
              {wsConnected && (
                <Badge variant="outline" className="text-xs text-green-600 border-green-300">
                  Live Status
                </Badge>
              )}
            </div>
            <div className="font-mono text-lg font-bold text-gray-900 break-all mb-2">
              {lastScannedCode}
            </div>
            
            {/* Attendance Status Display */}
            {attendanceStatus && (
              <div className="text-xs text-gray-600 bg-white rounded p-2 border">
                <div className="grid grid-cols-2 gap-1">
                  <span className={attendanceStatus.morning_in ? 'text-green-600' : 'text-gray-400'}>
                    Morning In: {attendanceStatus.morning_in ? '✓' : '○'}
                  </span>
                  <span className={attendanceStatus.morning_out ? 'text-green-600' : 'text-gray-400'}>
                    Morning Out: {attendanceStatus.morning_out ? '✓' : '○'}
                  </span>
                  <span className={attendanceStatus.afternoon_in ? 'text-green-600' : 'text-gray-400'}>
                    Afternoon In: {attendanceStatus.afternoon_in ? '✓' : '○'}
                  </span>
                  <span className={attendanceStatus.afternoon_out ? 'text-green-600' : 'text-gray-400'}>
                    Afternoon Out: {attendanceStatus.afternoon_out ? '✓' : '○'}
                  </span>
                  <span className={attendanceStatus.overtime_start ? 'text-green-600' : 'text-gray-400'}>
                    Overtime In: {attendanceStatus.overtime_start ? '✓' : '○'}
                  </span>
                  <span className={attendanceStatus.overtime_end ? 'text-green-600' : 'text-gray-400'}>
                    Overtime Out: {attendanceStatus.overtime_end ? '✓' : '○'}
                  </span>
                </div>
                {attendanceStatus.nextAction && (
                  <div className="mt-2 pt-2 border-t">
                    <span className="text-blue-600 font-medium">
                      Next: {attendanceStatus.nextAction.replace(/_/g, ' ').toUpperCase()}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Real-time Updates */}
        {wsConnected && realTimeUpdates.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-sm font-medium text-gray-700 flex items-center gap-2">
              <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
              Real-time Updates
            </h4>
            <div className="space-y-1 max-h-24 overflow-y-auto">
              {realTimeUpdates.map((update) => (
                <div
                  key={update.id}
                  className="flex items-center justify-between gap-2 p-2 bg-white rounded border text-xs"
                >
                  <span className={`flex-1 ${getUpdateTypeColor(update.type, update.level)}`}>
                    {update.message}
                  </span>
                  <span className="text-gray-500 whitespace-nowrap">
                    {formatTime(update.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Scan History */}
        {scanHistory.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-sm font-medium text-gray-700">Recent Scans</h4>
            <div className="space-y-1 max-h-32 overflow-y-auto">
              {scanHistory.slice(0, 5).map((scan) => (
                <div
                  key={scan.id}
                  className="flex items-center justify-between gap-2 p-2 bg-white rounded border text-xs"
                >
                  <span className="font-mono truncate flex-1">{scan.code}</span>
                  <span className="text-gray-500 whitespace-nowrap">
                    {formatTime(scan.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="mt-auto pt-4 text-center text-xs text-gray-500">
          <div className="flex items-center justify-center gap-4">
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 bg-blue-500 rounded-full"></div>
              <span>Goojprt Compatible</span>
            </div>
            <div className={`flex items-center gap-2 ${getWebSocketStatusColor()}`}>
              {getWebSocketStatusIcon()}
              <span>WebSocket {wsStatus}</span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}