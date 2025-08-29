"use client"

import { useState, useEffect } from "react"
import { Badge } from "../components/ui/badge"
import { Wifi, WifiOff, Server } from "lucide-react"

const API_BASE_URL = "http://localhost:3001/api"

export function ConnectionStatus() {
  const [connectionStatus, setConnectionStatus] = useState("checking")
  const [statusMessage, setStatusMessage] = useState("")
  const [serverUrl, setServerUrl] = useState("")
  const [isChecking, setIsChecking] = useState(false)

  useEffect(() => {
    loadServerUrlAndCheckConnection()

    const interval = setInterval(() => {
      if (!isChecking && serverUrl) {
        checkConnection()
      }
    }, 60000)

    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    const handleStorageChange = () => {
      const savedUrl = localStorage.getItem("serverUrl")
      if (savedUrl !== serverUrl) {
        setServerUrl(savedUrl || "")
        if (savedUrl && !isChecking) {
          checkConnection(savedUrl)
        }
      }
    }

    window.addEventListener("storage", handleStorageChange)
    return () => window.removeEventListener("storage", handleStorageChange)
  }, [serverUrl, isChecking])

  const loadServerUrlAndCheckConnection = () => {
    try {
      const savedUrl = localStorage.getItem("serverUrl")
      if (savedUrl) {
        setServerUrl(savedUrl)
        checkConnection(savedUrl)
      } else {
        setConnectionStatus("no-url")
        setStatusMessage("No server URL configured")
        setServerUrl("")
      }
    } catch (error) {
      console.error("Error loading from localStorage:", error)
      setConnectionStatus("error")
      setStatusMessage("Error loading settings")
    }
  }

  const checkConnection = async (url) => {
    const urlToCheck = url || serverUrl

    if (!urlToCheck || isChecking) {
      if (!urlToCheck) {
        setConnectionStatus("no-url")
        setStatusMessage("No server URL configured")
      }
      return
    }

    setIsChecking(true)
    setConnectionStatus("checking")

    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 10000)

      const response = await fetch(`${API_BASE_URL}/test-connection`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ serverUrl: urlToCheck, syncData: false }),
        signal: controller.signal,
      })

      clearTimeout(timeoutId)
      const result = await response.json()

      if (result.success) {
        setConnectionStatus("connected")
        setStatusMessage("Server connected")
      } else {
        if (
          result.error &&
          (result.error.includes("Content Security Policy") ||
            result.error.includes("violates the following CSP directive") ||
            result.error.includes("connect-src"))
        ) {
          setConnectionStatus("csp-blocked")
          setStatusMessage("CSP blocked - localhost only")
        } else {
          setConnectionStatus("error")
          setStatusMessage(result.error || "Connection failed")
        }
      }
    } catch (error) {
      if (error.name === "AbortError") {
        setConnectionStatus("error")
        setStatusMessage("Connection timeout")
      } else {
        console.error("Connection check failed:", error)
        setConnectionStatus("error")
        setStatusMessage("Connection failed")
      }
    } finally {
      setIsChecking(false)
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
        className: "bg-gradient-to-r from-green-500 to-emerald-500 text-white shadow-md border-none",
      },
      checking: {
        icon: <div className="w-2 h-2 bg-yellow-400 rounded-full animate-bounce"></div>,
        text: "Checking...",
        className: "bg-gradient-to-r from-yellow-500 to-orange-500 text-white shadow-md border-none",
      },
      "csp-blocked": {
        icon: <div className="w-2 h-2 bg-orange-400 rounded-full"></div>,
        text: "CSP Blocked",
        className: "bg-gradient-to-r from-orange-500 to-red-500 text-white shadow-md border-none",
      },
      error: {
        icon: <div className="w-2 h-2 bg-red-400 rounded-full"></div>,
        text: "Offline",
        className: "bg-gradient-to-r from-red-500 to-pink-500 text-white shadow-md border-none",
      },
      "no-url": {
        icon: <div className="w-2 h-2 bg-gray-400 rounded-full"></div>,
        text: "Not Configured",
        className: "bg-gradient-to-r from-gray-500 to-slate-500 text-white shadow-md border-none",
      },
    }

    const config = statusConfig[connectionStatus] || {
      icon: <div className="w-2 h-2 bg-gray-400 rounded-full"></div>,
      text: "Unknown",
      className: "bg-gradient-to-r from-gray-500 to-slate-500 text-white shadow-md border-none",
    }

    return (
      <Badge className={`${config.className} px-3 py-1 font-medium flex items-center gap-2`}>
        {config.icon}
        <span>{config.text}</span>
      </Badge>
    )
  }

  return (
    <div className="flex items-center gap-2">
      {getConnectionIcon()}
      {getConnectionBadge()}
    </div>
  )
}
