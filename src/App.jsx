import { useState, useEffect, useRef } from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import {
  Clock,
  Calendar,
  Users,
  User,
  Building,
  MapPin,
  Timer,
  RefreshCw,
  Settings,
  Wifi,
  WifiOff,
  TrendingUp,
  Activity,
} from "lucide-react";
import { SettingsModal } from "../components/settings-modal";
import { ConnectionStatus } from "../components/connection-test";
import { BarcodeScanner } from "../components/barcode-scanner";
import { io } from "socket.io-client";

const API_BASE_URL =
  window.electronAPI?.getApiBaseUrl() || "http://localhost:3001";

export default function AttendanceTracker() {
  const [currentTime, setCurrentTime] = useState(new Date());
  const [showSettings, setShowSettings] = useState(false);
  const [lastScannedEmployee, setLastScannedEmployee] = useState(null);
  const [attendanceAction, setAttendanceAction] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [employeeStatus, setEmployeeStatus] = useState(null);
  const [countdown, setCountdown] = useState(0);
  const [actionResult, setActionResult] = useState(null);

  // Attendance list states
  const [attendanceList, setAttendanceList] = useState([]);
  const [attendanceSummary, setAttendanceSummary] = useState(null);
  const [isLoadingAttendance, setIsLoadingAttendance] = useState(true);

  // WebSocket states
  const [socket, setSocket] = useState(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(null);
  const [connectionError, setConnectionError] = useState(null);

  const countdownInterval = useRef(null);
  const reconnectAttempts = useRef(0);
  const maxReconnectAttempts = 5;
  const [key, setKey] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setKey((prevKey) => prevKey + 1); // force re-render
    }, 5000);

    return () => clearInterval(interval);
  }, []);

  // Initialize WebSocket connection
  useEffect(() => {
    const initSocket = () => {
      console.log(
        "🔌 Attempting to connect to Socket.IO server at:",
        API_BASE_URL
      );

      const socketInstance = io(API_BASE_URL, {
        transports: ["websocket", "polling"],
        timeout: 20000,
        reconnection: true,
        reconnectionAttempts: 5,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        forceNew: true,
      });

      // Connection successful
      socketInstance.on("connect", () => {
        console.log("🔌 Connected to server with ID:", socketInstance.id);
        setSocketConnected(true);
        setSocket(socketInstance);
        setConnectionError(null);

        // Request initial data
        loadAttendanceData();
      });

      // Initial connection confirmation from server
      socketInstance.on("connected", (data) => {
        console.log("📡 Server confirmation:", data);
        setLastUpdate(data.timestamp);
      });

      // Handle disconnection
      socketInstance.on("disconnect", (reason) => {
        console.log(`🔌 Disconnected from server: ${reason}`);
        setSocketConnected(false);
        setConnectionError(`Disconnected: ${reason}`);
      });

      // Handle connection errors
      socketInstance.on("connect_error", (error) => {
        console.error("🔌 Connection error:", error.message);
        setSocketConnected(false);
        setConnectionError(`Connection failed: ${error.message}`);
      });

      // Listen for real-time attendance updates based on your server events
      socketInstance.on("clockIn", (data) => {
        console.log("📡 Clock In update:", data);
        setLastUpdate(new Date().toISOString());
        setTimeout(() => loadAttendanceData(), 500);
      });

      socketInstance.on("clockOut", (data) => {
        console.log("📡 Clock Out update:", data);
        setLastUpdate(new Date().toISOString());
        setTimeout(() => loadAttendanceData(), 500);
      });

      socketInstance.on("attendanceListUpdate", (data) => {
        console.log("📡 Attendance List update:", data);
        setAttendanceList(data.attendance);
        setLastUpdate(data.timestamp || new Date().toISOString());
      });

      socketInstance.on("attendanceSummaryUpdate", (data) => {
        console.log("📡 Attendance Summary update:", data);
        setAttendanceSummary(data.summary);
        setLastUpdate(data.timestamp || new Date().toISOString());
      });

      // Listen for employee sync updates
      socketInstance.on("employeeSync", (data) => {
        console.log("📡 Employee sync update:", data);
        setLastUpdate(new Date().toISOString());
      });

      // Listen for time updates
      socketInstance.on("timeUpdate", (data) => {
        // Update current time if needed
        setCurrentTime(new Date(data.time));
      });

      // Handle general errors
      socketInstance.on("error", (error) => {
        console.error("📡 Socket error:", error);
        setConnectionError(`Socket error: ${error.message}`);
      });

      return () => {
        console.log("🔌 Cleaning up socket connection");
        socketInstance.disconnect();
      };
    };

    const cleanup = initSocket();
    return cleanup;
  }, []);

  // Update time every second
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Load attendance data on component mount and refresh every 30 seconds
  useEffect(() => {
    loadAttendanceData();
    const interval = setInterval(loadAttendanceData, 30000);
    return () => clearInterval(interval);
  }, []);

  // Countdown effect for employee display
  useEffect(() => {
    if (countdown > 0) {
      countdownInterval.current = setInterval(() => {
        setCountdown((prev) => {
          if (prev <= 1) {
            setLastScannedEmployee(null);
            setAttendanceAction("");
            setEmployeeStatus(null);
            setActionResult(null);
            loadAttendanceData();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (countdownInterval.current) {
        clearInterval(countdownInterval.current);
      }
    }

    return () => {
      if (countdownInterval.current) {
        clearInterval(countdownInterval.current);
      }
    };
  }, [countdown]);

  const loadAttendanceData = async () => {
    try {
      setIsLoadingAttendance(true);

      const [listResponse, summaryResponse] = await Promise.all([
        apiCall("/api/attendance-list"),
        apiCall("/api/attendance-summary"),
      ]);

      if (listResponse.success) {
        setAttendanceList(listResponse.attendance);
      }

      if (summaryResponse.success) {
        setAttendanceSummary(summaryResponse.summary);
      }
    } catch (error) {
      console.error("Error loading attendance data:", error);
    } finally {
      setIsLoadingAttendance(false);
    }
  };

  const apiCall = async (endpoint, options = {}) => {
    try {
      const response = await fetch(`${API_BASE_URL}${endpoint}`, {
        headers: {
          "Content-Type": "application/json",
          ...options.headers,
        },
        ...options,
      });

      const responseData = await response.json();

      if (!response.ok) {
        throw new Error(
          responseData.message || `HTTP error! status: ${response.status}`
        );
      }

      return responseData;
    } catch (error) {
      console.error("API call failed:", error);
      throw error;
    }
  };

  const getEmployeeByBarcode = async (barcode) => {
    const data = await apiCall(`/api/employee/${barcode}`);
    return data.employee;
  };

  const getAttendanceStatus = async (barcode) => {
    const data = await apiCall(`/api/attendance-status/${barcode}`);
    return data.status;
  };

  const morningClockIn = async (employee) => {
    const result = await apiCall("/api/morning-clock-in", {
      method: "POST",
      body: JSON.stringify(employee),
    });
    return result;
  };

  const morningClockOut = async (employee) => {
    const result = await apiCall("/api/morning-clock-out", {
      method: "POST",
      body: JSON.stringify(employee),
    });
    return result;
  };

  const afternoonClockIn = async (employee) => {
    const result = await apiCall("/api/afternoon-clock-in", {
      method: "POST",
      body: JSON.stringify(employee),
    });
    return result;
  };

  const afternoonClockOut = async (employee) => {
    const result = await apiCall("/api/afternoon-clock-out", {
      method: "POST",
      body: JSON.stringify(employee),
    });
    return result;
  };

  const overtimeClockIn = async (employee) => {
    const result = await apiCall("/api/overtime-clock-in", {
      method: "POST",
      body: JSON.stringify(employee),
    });
    return result;
  };

  const overtimeClockOut = async (employee) => {
    const result = await apiCall("/api/overtime-clock-out", {
      method: "POST",
      body: JSON.stringify(employee),
    });
    return result;
  };

  const formatTime = (date) => {
    return date.toLocaleTimeString("en-US", {
      hour12: true,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  };

  const formatTimeOnly = (timeString) => {
    if (!timeString) return "--:--";

    if (timeString.includes("T")) {
      return new Date(timeString).toLocaleTimeString("en-US", {
        hour12: true,
        hour: "2-digit",
        minute: "2-digit",
      });
    }

    return new Date(`2000-01-01T${timeString}`).toLocaleTimeString("en-US", {
      hour12: true,
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const formatDate = (date) => {
    return date.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  };

  const getCurrentTimeString = () => {
    const now = new Date();
    return now.toTimeString().slice(0, 5);
  };

  const isTimeInRange = (currentTime, startTime, endTime) => {
    return currentTime >= startTime && currentTime <= endTime;
  };

  const determineNextAction = (status, currentTimeString) => {
    // Convert time to minutes for proper comparison
    const timeToMinutes = (time) => {
      const [hours, minutes] = time.split(":").map(Number);
      return hours * 60 + minutes;
    };

    const currentMinutes = timeToMinutes(currentTimeString);
    const morning_start = timeToMinutes("06:00");
    const morning_end = timeToMinutes("12:00");
    const afternoon_start = timeToMinutes("12:00");
    const afternoon_end = timeToMinutes("17:00");
    const overtime_start = timeToMinutes("17:10");
    const overtime_end = timeToMinutes("22:00");

    // Morning shift logic (6:00 AM - 12:00 PM)
    if (currentMinutes >= morning_start && currentMinutes <= morning_end) {
      if (!status.morning_in) {
        return "morning_in";
      }
      if (status.morning_in && !status.morning_out) {
        return "morning_out";
      }
    }

    // Afternoon shift logic (12:00 PM - 5:00 PM)
    if (currentMinutes >= afternoon_start && currentMinutes <= afternoon_end) {
      if (!status.afternoon_in) {
        return "afternoon_in";
      }
      if (status.afternoon_in && !status.afternoon_out) {
        return "afternoon_out";
      }
    }

    // Overtime logic (5:10 PM - 10:00 PM)
    if (currentMinutes >= overtime_start && currentMinutes <= overtime_end) {
      // Must complete afternoon shift first
      if (status.afternoon_out && !status.overtime_start) {
        return "overtime_in";
      }
      if (status.overtime_start && !status.overtime_end) {
        return "overtime_out";
      }
    }

    return null;
  };

  const handleBarcodeScanned = async (barcode) => {
    if (isProcessing) return;

    console.log("Barcode scanned:", barcode);
    setIsProcessing(true);
    setActionResult(null);

    try {
      const employee = await getEmployeeByBarcode(barcode);

      if (!employee) {
        setActionResult({
          success: false,
          message: "Employee not found. Please sync employee data first.",
        });
        setTimeout(() => {
          setActionResult(null);
          setIsProcessing(false);
        }, 3000);
        return;
      }

      const status = await getAttendanceStatus(barcode);
      setEmployeeStatus(status);

      const currentTimeString = getCurrentTimeString();
      const nextAction = determineNextAction(status, currentTimeString);

      if (!nextAction) {
        setActionResult({
          success: false,
          message: "No valid action available at this time.",
        });
        setTimeout(() => {
          setActionResult(null);
          setIsProcessing(false);
        }, 3000);
        return;
      }

      let result;
      let actionText = "";

      switch (nextAction) {
        case "morning_in":
          result = await morningClockIn(employee);
          actionText = "Morning Time In";
          break;
        case "morning_out":
          result = await morningClockOut(employee);
          actionText = "Morning Time Out";
          break;
        case "afternoon_in":
          result = await afternoonClockIn(employee);
          actionText = "Afternoon Time In";
          break;
        case "afternoon_out":
          result = await afternoonClockOut(employee);
          actionText = "Afternoon Time Out";
          break;
        case "overtime_in":
          result = await overtimeClockIn(employee);
          actionText = "Overtime In";
          break;
        case "overtime_out":
          result = await overtimeClockOut(employee);
          actionText = "Overtime Out";
          break;
        default:
          setActionResult({
            success: false,
            message: "Invalid action",
          });
          setTimeout(() => {
            setActionResult(null);
            setIsProcessing(false);
          }, 3000);
          return;
      }

      if (result.success) {
        setLastScannedEmployee(employee);
        setAttendanceAction(actionText);
        setActionResult(result);

        // Update action text with status indicators
        if (result.isLate) {
          setAttendanceAction((prev) => prev + " (Late)");
        } else if (result.isUndertime) {
          setAttendanceAction((prev) => prev + " (Undertime)");
        }

        setCountdown(15); // Increased to show more details

        // Force refresh attendance data after successful action
        setTimeout(() => loadAttendanceData(), 1000);
      } else {
        setActionResult({
          success: false,
          message: result.message || "Unknown error occurred",
        });
        setTimeout(() => {
          setActionResult(null);
          setIsProcessing(false);
        }, 5000);
      }
    } catch (error) {
      console.error("Error processing barcode:", error);
      setActionResult({
        success: false,
        message: `Error processing attendance: ${error.message}`,
      });
      setTimeout(() => {
        setActionResult(null);
        setIsProcessing(false);
      }, 5000);
    } finally {
      if (!actionResult || !actionResult.success) {
        setIsProcessing(false);
      }
    }
  };

  const getShiftStatus = () => {
    const currentTimeString = getCurrentTimeString();

    if (isTimeInRange(currentTimeString, "08:00", "12:00")) {
      return { text: "Morning Shift", color: "bg-blue-500" };
    } else if (isTimeInRange(currentTimeString, "13:00", "17:00")) {
      return { text: "Afternoon Shift", color: "bg-green-500" };
    } else if (currentTimeString >= "17:10" && currentTimeString <= "22:00") {
      return { text: "Overtime Available", color: "bg-orange-500" };
    } else if (isTimeInRange(currentTimeString, "12:00", "13:00")) {
      return { text: "Lunch Break", color: "bg-yellow-500" };
    } else {
      return { text: "Outside Working Hours", color: "bg-gray-500" };
    }
  };

  // Updated function to use green for "In" and red for "Out"
  const getActionColor = (action) => {
    if (action.includes("In")) {
      return "bg-green-500 rounded-lg";
    } else if (action.includes("Out")) {
      return "bg-red-500 rounded-lg";
    }
    return "bg-gray-500";
  };

  // New function to get background gradient based on action type
  const getActionGradient = (action) => {
    if (action.includes("In")) {
      return "bg-gradient-to-r from-green-50 to-emerald-50 border-green-200";
    } else if (action.includes("Out")) {
      return "bg-gradient-to-r from-red-50 to-rose-50 border-red-200";
    }
    return "bg-gradient-to-r from-gray-50 to-slate-50 border-gray-200";
  };

  // New function to get success message color
  const getSuccessMessageColor = (action) => {
    if (action.includes("In")) {
      return "text-green-700";
    } else if (action.includes("Out")) {
      return "text-red-700";
    }
    return "text-gray-700";
  };

  // New function to get animated dot color
  const getAnimatedDotColor = (action) => {
    if (action.includes("In")) {
      return "bg-green-500";
    } else if (action.includes("Out")) {
      return "bg-red-500";
    }
    return "bg-gray-500";
  };

  const getStatusMessage = () => {
    if (!employeeStatus) return "";

    const messages = [];
    if (employeeStatus.morning_in && !employeeStatus.morning_out) {
      messages.push("Currently in morning shift");
    }
    if (employeeStatus.afternoon_in && !employeeStatus.afternoon_out) {
      messages.push("Currently in afternoon shift");
    }
    if (employeeStatus.overtime_start && !employeeStatus.overtime_end) {
      messages.push("Currently in overtime");
    }

    return messages.join(" • ");
  };

  const getAttendanceStatusBadge = (record) => {
    const { status, currentStatus } = record;

    if (status.late_morning || status.late_afternoon || status.late_overtime) {
      return <Badge className="bg-red-500 text-white">Late</Badge>;
    }
    if (status.undertime_morning || status.undertime_afternoon || status.undertime_overtime) {
      return <Badge className="bg-yellow-500 text-white">Undertime</Badge>;
    }

    if (currentStatus === "Completed") {
      return <Badge className="bg-green-500 text-white">Complete</Badge>;
    }
    if (currentStatus.includes("In") || currentStatus.includes("Active")) {
      return <Badge className="bg-blue-500 text-white">Active</Badge>;
    }

    return <Badge className="bg-gray-500 text-white">Partial</Badge>;
  };

  const formatRenderingHours = (hours) => {
    if (!hours || hours === 0) return "0 hrs";
    return `${hours} hrs`;
  };

  const shiftStatus = getShiftStatus();

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex gap-6 p-6">
      {/* Left Side - Main Content */}
      <div className="flex-1 space-y-6 overflow-auto">
        {/* Header */}
        <Card className="bg-gradient-to-br from-slate-50 to-blue-50 border-none shadow-lg">
          <CardContent className="p-8">
            <div className="space-y-8">
              {/* Header */}
              <div className="flex justify-between items-center">
                <h1 className="text-2xl font-bold text-gray-900">
                  JJC Engineering Works & General Services
                </h1>
                <div className="flex items-center gap-4">
                  {/* WebSocket Connection Status */}
                  <div className="flex items-center gap-2">
                    {socketConnected ? (
                      <div className="w-3 h-3 bg-green-400 rounded-full animate-pulse shadow-lg shadow-green-400/50"></div>
                    ) : (
                      <div className="w-3 h-3 bg-red-400 rounded-full animate-pulse shadow-lg shadow-red-400/50"></div>
                    )}
                    {connectionError && (
                      <div
                        className="text-xs text-gray-500 max-w-xs truncate"
                        title={connectionError}
                      >
                        {connectionError}
                      </div>
                    )}
                  </div>

                  <ConnectionStatus key={key} />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowSettings(true)}
                    className="group flex items-center gap-2 bg-gradient-to-r from-white/80 to-slate-50/80 hover:from-blue-50 hover:to-indigo-50 border-gray-200 hover:border-blue-300 text-gray-700 hover:text-blue-700 shadow-sm hover:shadow-md transition-all duration-200 rounded-lg px-4 py-2 backdrop-blur-sm"
                  >
                    <div className="p-1 bg-gray-100 group-hover:bg-blue-100 rounded-md transition-colors duration-200">
                      <Settings className="w-4 h-4 group-hover:rotate-90 transition-transform duration-300" />
                    </div>
                    <span className="font-medium">Settings</span>
                  </Button>
                </div>
              </div>

              {/* Time display */}
              <div className="text-center space-y-4">
                <div className="flex items-center justify-center gap-3">
                  <Clock className="w-8 h-8 text-blue-600" />
                  <span className="text-4xl md:text-9xl font-mono font-bold text-gray-900">
                    {formatTime(currentTime)}
                  </span>
                </div>
                <div className="flex items-center justify-center gap-2 text-gray-600">
                  <Calendar className="w-5 h-5" />
                  <span className="text-lg font-medium">
                    {formatDate(currentTime)}
                  </span>
                </div>
                <Badge
                  className={`${shiftStatus.color} text-white px-4 py-2 text-sm font-medium shadow-md`}
                >
                  {shiftStatus.text}
                </Badge>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Employee Display or Error Message */}
        {actionResult && !actionResult.success ? (
          <Card className="bg-gradient-to-r from-red-50 to-rose-50 border-2 border-red-200 shadow-lg">
            <CardContent className="p-6">
              <div className="text-center">
                <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Activity className="w-8 h-8 text-red-600" />
                </div>
                <h3 className="text-lg font-semibold text-red-800 mb-2">
                  Action Failed
                </h3>
                <p className="text-red-700">{actionResult.message}</p>
              </div>
            </CardContent>
          </Card>
        ) : lastScannedEmployee ? (
          <Card className="bg-white/90 backdrop-blur-sm border-2 border-green-200 shadow-lg">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle
                  className={`${getActionColor(
                    attendanceAction
                  )} text-white px-3 py-1`}
                >
                  Attendance Recorded
                </CardTitle>
                <div className="flex items-center gap-3">
                  <Badge
                    className={`${getActionColor(
                      attendanceAction
                    )} text-white px-3 py-1`}
                  >
                    {attendanceAction}
                  </Badge>
                  {countdown > 0 && (
                    <div className="flex items-center gap-1 text-sm text-gray-600">
                      <Timer className="w-4 h-4" />
                      <span>{countdown}s</span>
                    </div>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-start gap-8">
                {/* Large Image on the Left */}
                <div className="flex-shrink-0 w-32">
                  {lastScannedEmployee.profile_picture ? (
                    <img
                      src={
                        lastScannedEmployee.profile_picture ||
                        "/placeholder.svg"
                      }
                      alt={`${lastScannedEmployee.emp_fname} ${lastScannedEmployee.emp_lname}`}
                      className="w-32 h-32 rounded-xl object-cover border-4 border-green-200 shadow-lg"
                      onError={(e) => {
                        e.target.style.display = "none";
                        e.target.nextSibling.style.display = "flex";
                      }}
                    />
                  ) : null}
                  <div
                    className={`w-32 h-32 bg-gradient-to-br from-green-100 to-green-200 rounded-xl flex items-center justify-center border-4 border-green-200 shadow-lg ${
                      lastScannedEmployee.profile_picture ? "hidden" : "flex"
                    }`}
                  >
                    <User className="w-16 h-16 text-green-600" />
                  </div>
                </div>

                {/* Employee Details on the Right */}
                <div className="flex-1 space-y-6">
                  <div>
                    <h3 className="text-2xl font-bold text-gray-900 mb-3">
                      {lastScannedEmployee.emp_fname}{" "}
                      {lastScannedEmployee.emp_mname
                        ? lastScannedEmployee.emp_mname + " "
                        : ""}
                      {lastScannedEmployee.emp_lname}
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="flex items-center gap-3 text-gray-700 bg-gray-50 rounded-lg p-3">
                        <Building className="w-5 h-5 text-blue-600 flex-shrink-0" />
                        <div>
                          <p className="text-xs text-gray-500 uppercase tracking-wide font-medium">
                            Position
                          </p>
                          <p className="font-semibold">
                            {lastScannedEmployee.position}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 text-gray-700 bg-gray-50 rounded-lg p-3">
                        <MapPin className="w-5 h-5 text-green-600 flex-shrink-0" />
                        <div>
                          <p className="text-xs text-gray-500 uppercase tracking-wide font-medium">
                            Department
                          </p>
                          <p className="font-semibold">
                            {lastScannedEmployee.department}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Time and Status - Updated with dynamic colors */}
                  <div
                    className={`${getActionGradient(
                      attendanceAction
                    )} rounded-xl p-6 border`}
                  >
                    <div className="flex items-center justify-center gap-3 mb-4">
                      <Clock className="w-6 h-6 text-blue-600" />
                      <span className="text-2xl font-mono font-bold text-gray-900">
                        {formatTime(currentTime)}
                      </span>
                    </div>

                    <div className="text-center space-y-3">
                      <div className="flex items-center justify-center gap-2">
                        <div
                          className={`w-3 h-3 ${getAnimatedDotColor(
                            attendanceAction
                          )} rounded-full animate-pulse`}
                        ></div>
                        <p
                          className={`${getSuccessMessageColor(
                            attendanceAction
                          )} font-bold text-lg`}
                        >
                          {actionResult?.message || `${attendanceAction} recorded successfully`}
                        </p>
                      </div>

                      {/* Rendering Hours Display */}
                      {actionResult && actionResult.renderingHours !== undefined && (
                        <div className="bg-white rounded-lg p-4 border border-gray-200">
                          <div className="flex items-center justify-center gap-2 mb-2">
                            <TrendingUp className="w-5 h-5 text-blue-600" />
                            <span className="font-semibold text-gray-700">
                              Hours Rendered
                            </span>
                          </div>
                          <div className="text-2xl font-bold text-blue-600 mb-1">
                            {formatRenderingHours(actionResult.renderingHours)}
                          </div>
                          {actionResult.isUndertime && (
                            <div className="text-sm text-orange-600 font-medium">
                              Undertime detected
                            </div>
                          )}
                        </div>
                      )}

                      {getStatusMessage() && (
                        <p className="text-gray-600 text-sm bg-white rounded-lg px-4 py-2 inline-block">
                          {getStatusMessage()}
                        </p>
                      )}

                      {countdown > 0 && (
                        <div className="flex items-center justify-center gap-2 text-gray-600">
                          <Timer className="w-4 h-4" />
                          <p className="text-sm">
                            Returning to attendance list in {countdown}{" "}
                            seconds...
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card className="bg-gradient-to-br from-white to-slate-50 border-none shadow-lg">
            <CardHeader className="pb-4">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-3">
                  <div className="p-2 bg-blue-100 rounded-lg">
                    <Users className="w-5 h-5 text-blue-600" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-gray-900">
                      Today's Attendance
                    </h3>
                    <div className="flex items-center gap-2">
                      <p className="text-sm text-gray-500 font-normal">
                        Live attendance tracking
                      </p>
                      {lastUpdate && (
                        <div className="flex items-center gap-1 text-xs text-green-600">
                          <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse"></div>
                          <span>
                            Updated {new Date(lastUpdate).toLocaleTimeString()}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </CardTitle>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={loadAttendanceData}
                  disabled={isLoadingAttendance}
                  className="flex items-center gap-2 hover:bg-blue-50 border-blue-200 bg-transparent"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${
                      isLoadingAttendance
                        ? "animate-spin text-blue-600"
                        : "text-blue-600"
                    }`}
                  />
                  Refresh
                </Button>
              </div>

              {attendanceSummary && (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-4">
                  <div className="bg-gradient-to-r from-blue-500 to-blue-600 p-3 rounded-lg text-white">
                    <div className="text-xs opacity-90">Total Present</div>
                    <div className="text-xl font-bold">
                      {attendanceSummary.total_attendance}
                    </div>
                  </div>
                  <div className="bg-gradient-to-r from-green-500 to-emerald-600 p-3 rounded-lg text-white">
                    <div className="text-xs opacity-90">Morning</div>
                    <div className="text-xl font-bold">
                      {attendanceSummary.morning_in_count}
                    </div>
                  </div>
                  <div className="bg-gradient-to-r from-orange-500 to-amber-600 p-3 rounded-lg text-white">
                    <div className="text-xs opacity-90">Afternoon</div>
                    <div className="text-xl font-bold">
                      {attendanceSummary.afternoon_in_count}
                    </div>
                  </div>
                  <div className="bg-gradient-to-r from-purple-500 to-violet-600 p-3 rounded-lg text-white">
                    <div className="text-xs opacity-90">Overtime</div>
                    <div className="text-xl font-bold">
                      {attendanceSummary.overtime_count || 0}
                    </div>
                  </div>
                  <div className="bg-gradient-to-r from-red-500 to-pink-600 p-3 rounded-lg text-white">
                    <div className="text-xs opacity-90">Late</div>
                    <div className="text-xl font-bold">
                      {(attendanceSummary.late_morning_count || 0) +
                        (attendanceSummary.late_afternoon_count || 0)}
                    </div>
                  </div>
                </div>
              )}

              {/* Enhanced Summary with Hours */}
              {attendanceSummary && (
                <div className="bg-gray-50 rounded-lg p-4 mt-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
                    <div className="space-y-1">
                      <div className="text-sm font-medium text-gray-600">
                        Total Regular Hours
                      </div>
                      <div className="text-2xl font-bold text-blue-600">
                        {attendanceSummary.total_regular_hours || 0}
                      </div>
                      <div className="text-xs text-gray-500">
                        Avg: {attendanceSummary.average_regular_hours || 0}/employee
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-medium text-gray-600">
                        Total Overtime Hours
                      </div>
                      <div className="text-2xl font-bold text-orange-600">
                        {attendanceSummary.total_all_overtime_hours || 0}
                      </div>
                      <div className="text-xs text-gray-500">
                        Avg: {attendanceSummary.average_overtime_hours || 0}/employee
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-medium text-gray-600">
                        Total Rendering Hours
                      </div>
                      <div className="text-2xl font-bold text-green-600">
                        {attendanceSummary.total_rendering_hours || 0}
                      </div>
                      <div className="text-xs text-gray-500">
                        Efficiency: {attendanceSummary.regular_hours_efficiency || 0}%
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </CardHeader>

            <CardContent className="pt-0">
              {isProcessing && (
                <div className="flex items-center justify-center gap-3 py-8 bg-blue-50 rounded-lg mb-4">
                  <div className="animate-spin rounded-full h-6 w-6 border-2 border-blue-600 border-t-transparent"></div>
                  <p className="text-blue-600 font-medium">
                    Processing attendance...
                  </p>
                </div>
              )}

              {isLoadingAttendance ? (
                <div className="flex items-center justify-center py-12 bg-gray-50 rounded-lg">
                  <div className="text-center">
                    <div className="animate-spin rounded-full h-8 w-8 border-2 border-gray-400 border-t-transparent mx-auto mb-3"></div>
                    <span className="text-gray-600 font-medium">
                      Loading attendance data...
                    </span>
                  </div>
                </div>
              ) : attendanceList.length === 0 ? (
                <div className="text-center py-12 bg-gradient-to-br from-gray-50 to-gray-100 rounded-lg">
                  <div className="p-4 bg-white rounded-full w-20 h-20 mx-auto mb-4 shadow-md">
                    <Users className="w-12 h-12 text-gray-400 mx-auto" />
                  </div>
                  <p className="text-gray-700 font-medium mb-2">
                    No attendance records found
                  </p>
                  <p className="text-sm text-gray-500">
                    Use the scanner to record employee attendance
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
                  {attendanceList.map((record) => (
                    <div
                      key={record.id}
                      className="group flex items-center gap-4 p-4 bg-white rounded-xl border border-gray-100 hover:border-blue-200 hover:shadow-md transition-all duration-200"
                    >
                      <div className="flex-shrink-0 relative">
                        {record.profile_picture ? (
                          <img
                            src={record.profile_picture || "/placeholder.svg"}
                            alt={record.fullName}
                            className="w-12 h-12 rounded-full object-cover ring-2 ring-gray-100 group-hover:ring-blue-200 transition-all"
                            onError={(e) => {
                              e.target.style.display = "none";
                              e.target.nextSibling.style.display = "flex";
                            }}
                          />
                        ) : null}
                        <div
                          className={`w-12 h-12 bg-gradient-to-br from-blue-100 to-blue-200 rounded-full flex items-center justify-center ring-2 ring-gray-100 group-hover:ring-blue-200 transition-all ${
                            record.profile_picture ? "hidden" : "flex"
                          }`}
                        >
                          <User className="w-6 h-6 text-blue-600" />
                        </div>
                        <div className="absolute -top-1 -right-1 w-4 h-4 bg-green-500 rounded-full border-2 border-white"></div>
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-3 mb-2">
                          <h4 className="font-semibold text-gray-900 truncate text-base">
                            {record.fullName}
                          </h4>
                          {getAttendanceStatusBadge(record)}
                        </div>
                        <div className="flex items-center gap-2 text-sm text-gray-500 mb-1">
                          <span className="font-medium">{record.position}</span>
                          <span className="w-1 h-1 bg-gray-400 rounded-full"></span>
                          <span>{record.department}</span>
                        </div>
                        <p className="text-sm text-blue-600 font-medium">
                          {record.currentStatus}
                        </p>
                      </div>

                      <div className="flex-shrink-0 text-right bg-gray-50 rounded-lg p-3 min-w-0">
                        <div className="grid grid-cols-1 gap-2 text-xs">
                          <div className="flex justify-between items-center gap-4">
                            <span className="text-gray-600 font-medium">
                              Morning:
                            </span>
                            <div className="font-mono font-semibold text-gray-900">
                              {formatTimeOnly(record.morning_in)} -{" "}
                              {formatTimeOnly(record.morning_out)}
                            </div>
                          </div>
                          <div className="flex justify-between items-center gap-4">
                            <span className="text-gray-600 font-medium">
                              Afternoon:
                            </span>
                            <div className="font-mono font-semibold text-gray-900">
                              {formatTimeOnly(record.afternoon_in)} -{" "}
                              {formatTimeOnly(record.afternoon_out)}
                            </div>
                          </div>
                          {(record.overtime_start || record.overtime_end) && (
                            <div className="flex justify-between items-center gap-4 pt-1 border-t border-gray-200">
                              <span className="text-orange-600 font-medium">
                                Overtime:
                              </span>
                              <div className="font-mono font-semibold text-orange-600">
                                {formatTimeOnly(record.overtime_start)} -{" "}
                                {formatTimeOnly(record.overtime_end)}
                              </div>
                            </div>
                          )}
                          {/* Enhanced hours display */}
                          <div className="pt-1 border-t border-gray-200">
                            <div className="flex justify-between items-center gap-2">
                              <span className="text-xs text-gray-500">Hours:</span>
                              <div className="flex gap-2 text-xs">
                                <span className="bg-blue-100 text-blue-700 px-2 py-1 rounded">
                                  {formatRenderingHours(
                                    (record.morning_rendering_hours || 0) + 
                                    (record.afternoon_rendering_hours || 0) + 
                                    (record.overtime_rendering_hours || 0)
                                  )}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Right Side - Barcode Scanner */}
      <div className="w-96 flex-shrink-0">
        <BarcodeScanner
          onBarcodeScanned={handleBarcodeScanned}
          isProcessing={isProcessing}
        />
      </div>

      {/* Settings Modal */}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
    </div>
  );
}