"use client"

import { useState, useEffect } from "react"

const API_BASE_URL = window.electronAPI?.getApiBaseUrl() || 'http://localhost:3001';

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

      const response = await fetch(`${API_BASE_URL}/api/test-connection`, {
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

  const getPulsingDot = () => {
    const statusConfig = {
      connected: {
        className: "w-3 h-3 bg-green-400 rounded-full animate-pulse shadow-lg shadow-green-400/50",
      },
      checking: {
        className: "w-3 h-3 bg-yellow-400 rounded-full animate-pulse shadow-lg shadow-yellow-400/50",
      },
      "csp-blocked": {
        className: "w-3 h-3 bg-orange-400 rounded-full animate-pulse shadow-lg shadow-orange-400/50",
      },
      error: {
        className: "w-3 h-3 bg-red-400 rounded-full animate-pulse shadow-lg shadow-red-400/50",
      },
      "no-url": {
        className: "w-3 h-3 bg-gray-400 rounded-full animate-pulse shadow-lg shadow-gray-400/50",
      },
    }

    const config = statusConfig[connectionStatus] || {
      className: "w-3 h-3 bg-gray-400 rounded-full animate-pulse shadow-lg shadow-gray-400/50",
    }

    return <div className={config.className}></div>
  }

  return (
    <div className="flex items-center">
      {getPulsingDot()}
    </div>
  )
}