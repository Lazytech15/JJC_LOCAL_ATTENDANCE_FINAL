"use client"

import { useState, useEffect, useRef } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card"
import { Button } from "../components/ui/button"
import { Input } from "../components/ui/input"
import { Label } from "../components/ui/label"
import { Badge } from "../components/ui/badge"
import { X, Server, Wifi, WifiOff, Database, Download, Timer, CheckCircle, AlertTriangle, Check } from "lucide-react"

const API_BASE = window.electronAPI?.getApiBaseUrl() || 'http://localhost:3001';

// Toast Component
function Toast({ message, type = "success", onClose }) {
  useEffect(() => {
    const timer = setTimeout(() => {
      onClose()
    }, 4000)

    return () => clearTimeout(timer)
  }, [onClose])

  return (
    <div className="fixed top-4 right-4 z-[60] animate-in slide-in-from-right-full duration-300">
      <div className={`
        px-4 py-3 rounded-lg shadow-lg border flex items-center gap-3 min-w-[300px]
        ${type === "success" ? "bg-green-50 border-green-200 text-green-800" : "bg-red-50 border-red-200 text-red-800"}
      `}>
        {type === "success" ? (
          <Check className="w-5 h-5 text-green-600" />
        ) : (
          <AlertTriangle className="w-5 h-5 text-red-600" />
        )}
        <span className="text-sm font-medium flex-1">{message}</span>
        <button
          onClick={onClose}
          className="text-gray-400 hover:text-gray-600 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}

export function SettingsModal({ onClose }) {
  const [serverUrl, setServerUrl] = useState("")
  const [isConnected, setIsConnected] = useState(false)
  const [isTestingConnection, setIsTestingConnection] = useState(false)
  const [lastSync, setLastSync] = useState(null)
  const [employeeCount, setEmployeeCount] = useState(0)
  const [connectionStatus, setConnectionStatus] = useState("disconnected")
  const [syncInfo, setSyncInfo] = useState(null)
  const [statusMessage, setStatusMessage] = useState("")
  const [toast, setToast] = useState(null)

  const connectionCheckRef = useRef(null)

  useEffect(() => {
    loadSettings()
    startConnectionStatusCheck()

    return () => {
      if (connectionCheckRef.current) {
        clearInterval(connectionCheckRef.current)
      }
    }
  }, [])

  const showToast = (message, type = "success") => {
    setToast({ message, type })
  }

  const hideToast = () => {
    setToast(null)
  }

  const startConnectionStatusCheck = () => {
    checkGlobalConnectionStatus()
    connectionCheckRef.current = setInterval(() => {
      checkGlobalConnectionStatus()
    }, 20000)
  }

  const checkGlobalConnectionStatus = async () => {
    try {
      const savedUrl = localStorage?.getItem?.("serverUrl")
      if (!savedUrl) {
        if (connectionStatus !== "no-url") {
          setConnectionStatus("no-url")
          setIsConnected(false)
          setStatusMessage("No server URL configured")
        }
        return
      }

      const response = await fetch(`${API_BASE}/api/test-connection`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ serverUrl: savedUrl, syncData: false }),
      })

      const result = await response.json()

      if (result.success) {
        if (connectionStatus !== "connected") {
          setConnectionStatus("connected")
          setIsConnected(true)
          setStatusMessage("Server connected")
        }
      } else {
        if (
          result.error &&
          (result.error.includes("Content Security Policy") ||
            result.error.includes("violates the following CSP directive") ||
            result.error.includes("connect-src"))
        ) {
          if (connectionStatus !== "csp-blocked") {
            setConnectionStatus("csp-blocked")
            setIsConnected(false)
            setStatusMessage("CSP blocked - localhost only")
          }
        } else {
          if (connectionStatus !== "error") {
            setConnectionStatus("error")
            setIsConnected(false)
            setStatusMessage(result.error || "Connection failed")
          }
        }
      }
    } catch (error) {
      if (connectionStatus !== "error") {
        setConnectionStatus("error")
        setIsConnected(false)
        setStatusMessage("Connection check failed")
      }
    }
  }

  const apiCall = async (endpoint, options = {}) => {
    const fullUrl = `${API_BASE}${endpoint}`

    try {
      const response = await fetch(fullUrl, {
        headers: {
          "Content-Type": "application/json",
          ...options.headers,
        },
        ...options,
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.message || `HTTP error! status: ${response.status}`)
      }

      return await response.json()
    } catch (error) {
      console.error("API call failed:", error)
      throw error
    }
  }

  const loadSettings = () => {
    try {
      const savedUrl = typeof localStorage !== 'undefined' ? localStorage.getItem("serverUrl") || "" : ""
      const savedLastSync = typeof localStorage !== 'undefined' ? localStorage.getItem("lastSync") : null
      const savedEmployeeCount = typeof localStorage !== 'undefined' ? localStorage.getItem("employeeCount") : null

      if (savedUrl) {
        setServerUrl(savedUrl)
      }
      if (savedLastSync) {
        setLastSync(new Date(savedLastSync))
      }
      if (savedEmployeeCount) {
        setEmployeeCount(Number.parseInt(savedEmployeeCount, 10))
      }

      apiCall("/employee-count")
        .then((countData) => {
          setEmployeeCount(countData.count)
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem("employeeCount", countData.count.toString())
          }
        })
        .catch((error) => {
          console.error("Error getting employee count:", error)
        })

      apiCall("/settings")
        .then((settings) => {
          if (settings.serverUrl && !savedUrl) {
            setServerUrl(settings.serverUrl)
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem("serverUrl", settings.serverUrl)
            }
          }
          if (settings.lastSync) {
            setLastSync(new Date(settings.lastSync))
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem("lastSync", settings.lastSync)
            }
          }
        })
        .catch((error) => {
          console.error("Error loading settings:", error)
        })
    } catch (error) {
      console.error("Error loading settings:", error)
    }
  }

  const saveUrlToStorage = async (url) => {
    try {
      // Save to memory-based storage
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem("serverUrl", url)
      }

      // Try to save to backend (optional, don't fail if it doesn't work)
      try {
        await apiCall("/settings", {
          method: "POST",
          body: JSON.stringify({ serverUrl: url }),
        })
      } catch (error) {
        console.warn("Could not save to backend, saved locally:", error)
      }
    } catch (error) {
      console.error("Error saving URL:", error)
      throw error
    }
  }

  const testConnectionAndSync = async () => {
    if (!serverUrl) return

    setIsTestingConnection(true)
    setSyncInfo(null)
    setStatusMessage("")

    try {
      setConnectionStatus("checking")
      const result = await apiCall("/api/test-connection", {
        method: "POST",
        body: JSON.stringify({ serverUrl, syncData: true }),
      })

      setIsConnected(result.success)

      if (result.success) {
        // Connection successful - save URL automatically
        await saveUrlToStorage(serverUrl)
        
        setConnectionStatus("connected")
        setStatusMessage(result.message)

        if (result.employeeCount !== undefined) {
          setEmployeeCount(result.employeeCount)
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem("employeeCount", result.employeeCount.toString())
          }
        }

        if (result.lastSync) {
          const syncDate = new Date(result.lastSync)
          setLastSync(syncDate)
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem("lastSync", result.lastSync)
          }
        }

        if (result.sync) {
          setSyncInfo(result.sync)
        }

        // Show success toast
        showToast(`Connection successful! ${result.employeeCount || 0} employees synced.`, "success")
      } else {
        // Connection failed - don't save URL
        if (
          result.error &&
          (result.error.includes("Content Security Policy") ||
            result.error.includes("violates the following CSP directive") ||
            result.error.includes("connect-src"))
        ) {
          setConnectionStatus("csp-blocked")
        } else {
          setConnectionStatus("error")
        }
        setStatusMessage(result.error || "Connection failed")
        showToast(result.error || "Connection failed", "error")
      }
    } catch (error) {
      console.error("Connection test failed:", error)
      setIsConnected(false)
      setConnectionStatus("error")
      setStatusMessage(error.message)
      showToast(error.message, "error")
    } finally {
      setIsTestingConnection(false)
    }
  }

  const getConnectionIcon = () => {
    switch (connectionStatus) {
      case "connected":
        return <Wifi className="w-4 h-4 text-green-600" />
      case "checking":
        return <Wifi className="w-4 h-4 text-yellow-600 animate-pulse" />
      case "csp-blocked":
        return <WifiOff className="w-4 h-4 text-orange-600" />
      case "error":
        return <WifiOff className="w-4 h-4 text-red-600" />
      case "no-url":
        return <Server className="w-4 h-4 text-gray-600" />
      default:
        return <WifiOff className="w-4 h-4 text-gray-400" />
    }
  }

  const getConnectionBadge = () => {
    const statusConfig = {
      connected: {
        icon: <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>,
        text: "Connected",
        className: "bg-gradient-to-r from-green-500 to-emerald-500 text-white shadow-sm border-none",
      },
      checking: {
        icon: <div className="w-2 h-2 bg-yellow-400 rounded-full animate-bounce"></div>,
        text: "Testing...",
        className: "bg-gradient-to-r from-yellow-500 to-orange-500 text-white shadow-sm border-none",
      },
      "csp-blocked": {
        icon: <div className="w-2 h-2 bg-orange-400 rounded-full"></div>,
        text: "CSP Blocked",
        className: "bg-gradient-to-r from-orange-500 to-red-500 text-white shadow-sm border-none",
      },
      error: {
        icon: <div className="w-2 h-2 bg-red-400 rounded-full"></div>,
        text: "Connection Failed",
        className: "bg-gradient-to-r from-red-500 to-pink-500 text-white shadow-sm border-none",
      },
      "no-url": {
        icon: <div className="w-2 h-2 bg-gray-400 rounded-full"></div>,
        text: "Not Configured",
        className: "bg-gradient-to-r from-gray-500 to-slate-500 text-white shadow-sm border-none",
      },
    }

    const config = statusConfig[connectionStatus] || {
      icon: <div className="w-2 h-2 bg-gray-400 rounded-full"></div>,
      text: "Disconnected",
      className: "bg-gradient-to-r from-gray-500 to-slate-500 text-white shadow-sm border-none",
    }

    return (
      <Badge className={`${config.className} px-2 py-1 text-xs font-medium flex items-center gap-1.5`}>
        {config.icon}
        <span>{config.text}</span>
      </Badge>
    )
  }

  return (
    <>
      {/* Toast notifications */}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={hideToast}
        />
      )}

      {/* Modal */}
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
        <Card className="w-full max-w-6xl bg-white border-gray-200 shadow-2xl flex flex-col h-[85vh]">
          {/* Header */}
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3 border-b border-gray-200 flex-shrink-0">
            <CardTitle className="text-lg font-semibold text-gray-900 flex items-center gap-2">
              <div className="p-1.5 bg-blue-50 rounded-lg">
                <Server className="w-4 h-4 text-blue-600" />
              </div>
              Settings & Configuration
            </CardTitle>
            <Button 
              variant="ghost" 
              size="sm" 
              onClick={onClose}
              className="hover:bg-gray-100 rounded-lg h-8 w-8 p-0"
            >
              <X className="w-4 h-4" />
            </Button>
          </CardHeader>

          {/* Content - Horizontal layout */}
          <CardContent className="p-4 flex-1 overflow-hidden">
            <div className="space-y-4 h-full flex flex-col">
              
              {/* Top Row - Server Configuration */}
              <Card className="bg-gradient-to-r from-blue-50 to-indigo-50 border-blue-200 flex-shrink-0">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-blue-100 rounded-lg">
                      <Server className="w-4 h-4 text-blue-600" />
                    </div>
                    <div>
                      <h3 className="text-base font-semibold text-gray-900">Server Configuration</h3>
                      <p className="text-xs text-gray-600">Configure and test your server connection</p>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="pt-0">
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {/* Server URL Input */}
                    <div className="lg:col-span-2 space-y-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="serverUrl" className="text-xs font-medium text-gray-700">Server URL</Label>
                        <Input
                          id="serverUrl"
                          type="url"
                          value={serverUrl}
                          onChange={(e) => setServerUrl(e.target.value)}
                          placeholder="https://your-server.com or http://localhost:3000"
                          disabled={isTestingConnection}
                          className="h-9 border-gray-300 focus:border-blue-500 focus:ring-blue-200 bg-white text-sm"
                        />
                      </div>

                      <Button
                        onClick={testConnectionAndSync}
                        disabled={!serverUrl || isTestingConnection}
                        className="w-full h-9 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white font-medium shadow-md hover:shadow-lg transition-all duration-200 text-sm"
                      >
                        {isTestingConnection ? (
                          <>
                            <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                            Testing...
                          </>
                        ) : (
                          <>
                            <Database className="w-3 h-3 mr-2" />
                            Connect & Sync
                          </>
                        )}
                      </Button>
                    </div>

                    {/* Connection Status */}
                    <div className="bg-white rounded-lg border border-gray-200 p-3">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-1.5">
                          {getConnectionIcon()}
                          <span className="text-xs font-medium text-gray-700">Status</span>
                        </div>
                        {getConnectionBadge()}
                      </div>

                      {statusMessage && (
                        <div className={`text-xs p-2 rounded ${
                          connectionStatus === "connected" 
                            ? "bg-green-50 text-green-700 border border-green-200" 
                            : connectionStatus === "csp-blocked"
                            ? "bg-orange-50 text-orange-700 border border-orange-200"
                            : "bg-red-50 text-red-700 border border-red-200"
                        }`}>
                          {statusMessage}
                          {connectionStatus === "csp-blocked" && (
                            <div className="mt-1 text-xs opacity-80">
                              Only localhost:3001 allowed
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Bottom Row - Employee Data */}
              <Card className="bg-gradient-to-r from-green-50 to-emerald-50 border-green-200 flex-1 overflow-hidden">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-green-100 rounded-lg">
                      <Download className="w-4 h-4 text-green-600" />
                    </div>
                    <div>
                      <h3 className="text-base font-semibold text-gray-900">Employee Data</h3>
                      <p className="text-xs text-gray-600">Local database status</p>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="pt-0 h-full overflow-hidden">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
                    <div className="bg-white rounded-lg border border-green-200 p-3">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-medium text-gray-700">Local Records</span>
                        <Badge variant="outline" className="font-mono text-sm font-bold px-1.5 py-0.5">
                          {employeeCount.toLocaleString()}
                        </Badge>
                      </div>
                      <div className="text-xs text-gray-500">
                        Employees stored locally
                      </div>
                    </div>

                    {lastSync ? (
                      <div className="bg-white rounded-lg border border-green-200 p-3">
                        <div className="text-xs font-medium text-gray-700 mb-1">Last Sync</div>
                        <div className="text-xs font-mono text-gray-600">
                          {lastSync.toLocaleDateString('en-US', { 
                            month: 'short', 
                            day: 'numeric'
                          })} at {lastSync.toLocaleTimeString('en-US', { 
                            hour: '2-digit', 
                            minute: '2-digit'
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="bg-white rounded-lg border border-green-200 p-3">
                        <div className="text-xs font-medium text-gray-700 mb-1">Sync Status</div>
                        <div className="text-xs text-gray-500">
                          No sync performed yet
                        </div>
                      </div>
                    )}

                    <div className="bg-white rounded-lg border border-green-200 p-3">
                      <div className="flex items-center gap-1.5 mb-1">
                        <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse"></div>
                        <span className="text-xs font-medium text-gray-700">Auto Monitor</span>
                      </div>
                      <div className="text-xs text-gray-500">
                        Checked every 20 seconds
                      </div>
                    </div>
                  </div>

                  {syncInfo && (
                    <div className="bg-white rounded-lg border border-green-200 p-3">
                      <div className="flex items-center gap-2 mb-1">
                        {syncInfo.success ? (
                          <CheckCircle className="w-3 h-3 text-green-600" />
                        ) : (
                          <AlertTriangle className="w-3 h-3 text-red-600" />
                        )}
                        <span className="text-xs font-medium">
                          Sync {syncInfo.success ? "Successful" : "Failed"}
                        </span>
                      </div>
                      
                      {syncInfo.syncedCount > 0 && (
                        <div className="space-y-1">
                          <div className="text-xs text-gray-600">
                            ✓ {syncInfo.syncedCount} employees synchronized
                            {syncInfo.total && syncInfo.total !== syncInfo.syncedCount && (
                              <span className="text-gray-500"> (of {syncInfo.total})</span>
                            )}
                          </div>
                          
                          {syncInfo.imageDownloads && (
                            <div className="space-y-1">
                              <div className="text-xs text-gray-600">
                                📸 Profile Images: {syncInfo.imageDownloads.successful} downloaded
                                {syncInfo.imageDownloads.failed > 0 && (
                                  <span className="text-orange-600">
                                    , {syncInfo.imageDownloads.failed} failed
                                  </span>
                                )}
                              </div>
                              
                              {/* Progress bar for image downloads */}
                              {syncInfo.imageDownloads.total > 0 && (
                                <div className="mt-1">
                                  <div className="flex justify-between text-xs text-gray-500 mb-1">
                                    <span>Image Download Progress</span>
                                    <span>{syncInfo.imageDownloads.successful + syncInfo.imageDownloads.failed}/{syncInfo.imageDownloads.total}</span>
                                  </div>
                                  <div className="w-full bg-gray-200 rounded-full h-1.5">
                                    <div 
                                      className="bg-green-500 h-1.5 rounded-full transition-all duration-300" 
                                      style={{
                                        width: `${((syncInfo.imageDownloads.successful + syncInfo.imageDownloads.failed) / syncInfo.imageDownloads.total) * 100}%`
                                      }}
                                    ></div>
                                  </div>
                                  {syncInfo.imageDownloads.failed > 0 && (
                                    <div className="text-xs text-orange-600 mt-1">
                                      Some images couldn't be downloaded (server may not have them)
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      
                      {syncInfo.error && (
                        <div className="text-xs text-red-600 mt-1">
                          Error: {syncInfo.error}
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  )
}