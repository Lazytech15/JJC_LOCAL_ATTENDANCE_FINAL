import { app, BrowserWindow, dialog } from "electron";
import path from "path";
import { fileURLToPath } from "url";
import Database from "better-sqlite3";
import Store from "electron-store";
import fetch from "node-fetch";
import express from "express";
import cors from "cors";
import fs from "fs/promises";
import { existsSync, mkdirSync } from "fs";
import { createServer } from "http";
import { Server } from "socket.io";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = process.env.NODE_ENV === "development";

// Initialize electron store for settings
const store = new Store();

// Database setup
let db;

const httpApp = express();
const httpServer = createServer(httpApp);
const HTTP_PORT = 3001;

// Initialize Socket.IO
const io = new Server(httpServer, {
  cors: {
    origin: isDev ? "http://localhost:3000" : "*",
    methods: ["GET", "POST"],
  },
});

// Middleware
httpApp.use(cors());
httpApp.use(express.json());

// Socket.IO connection handling
io.on("connection", (socket) => {
  console.log(`Client connected: ${socket.id}`);

  // Send initial connection confirmation
  socket.emit("connected", {
    message: "Connected to attendance system",
    timestamp: new Date().toISOString(),
  });

  // Handle disconnect
  socket.on("disconnect", () => {
    console.log(`Client disconnected: ${socket.id}`);
  });

  // Handle real-time attendance status requests
  socket.on("requestAttendanceStatus", (barcode) => {
    try {
      const today = new Date().toISOString().split("T")[0];
      const currentTime = getCurrentTime();

      const stmt = db.prepare(`
        SELECT * FROM attendance 
        WHERE id_barcode = ? AND date = ?
      `);
      const attendance = stmt.get(barcode, today);

      const status = getAttendanceStatus(attendance, currentTime);

      socket.emit("attendanceStatusUpdate", {
        barcode,
        status,
        attendance,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      socket.emit("error", { message: error.message });
    }
  });

  // Handle real-time attendance list requests
  socket.on("requestAttendanceList", (date) => {
    try {
      const targetDate = date || new Date().toISOString().split("T")[0];
      const attendanceList = getAttendanceList(targetDate);

      socket.emit("attendanceListUpdate", {
        attendance: attendanceList,
        date: targetDate,
        count: attendanceList.length,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      socket.emit("error", { message: error.message });
    }
  });
});

// Helper function to get attendance status
function getAttendanceStatus(attendance, currentTime) {
  if (!attendance) {
    let nextAction = null;
    let canClockIn = false;

    if (currentTime <= "12:00") {
      nextAction = "morning_in";
      canClockIn = true;
    } else if (currentTime <= "17:00") {
      nextAction = "afternoon_in";
      canClockIn = true;
    } else if (currentTime >= "17:05") {
      nextAction = "overtime_in";
      canClockIn = true;
    }

    return {
      morning_in: false,
      morning_out: false,
      afternoon_in: false,
      afternoon_out: false,
      overtime_start: false,
      overtime_end: false,
      canClockIn: canClockIn,
      nextAction: nextAction,
    };
  }

  const status = {
    morning_in: !!attendance.morning_in,
    morning_out: !!attendance.morning_out,
    afternoon_in: !!attendance.afternoon_in,
    afternoon_out: !!attendance.afternoon_out,
    overtime_start: !!attendance.overtime_start,
    overtime_end: !!attendance.overtime_end,
    late_morning: !!attendance.late_morning,
    late_afternoon: !!attendance.late_afternoon,
    undertime_morning: !!attendance.undertime_morning,
    undertime_afternoon: !!attendance.undertime_afternoon,
  };

  // Determine next available action
  let nextAction = null;
  let canClockIn = false;

  if (!status.morning_in && currentTime <= "12:00") {
    nextAction = "morning_in";
    canClockIn = true;
  } else if (
    status.morning_in &&
    !status.morning_out &&
    currentTime <= "12:00"
  ) {
    nextAction = "morning_out";
    canClockIn = true;
  } else if (
    !status.afternoon_in &&
    currentTime > "12:00" &&
    currentTime <= "17:00"
  ) {
    nextAction = "afternoon_in";
    canClockIn = true;
  } else if (
    status.afternoon_in &&
    !status.afternoon_out &&
    currentTime <= "17:00"
  ) {
    nextAction = "afternoon_out";
    canClockIn = true;
  } else if (
    !status.overtime_start &&
    status.afternoon_out &&
    currentTime >= "17:05"
  ) {
    nextAction = "overtime_in";
    canClockIn = true;
  } else if (status.overtime_start && !status.overtime_end) {
    nextAction = "overtime_out";
    canClockIn = true;
  }

  status.nextAction = nextAction;
  status.canClockIn = canClockIn;

  return status;
}

function createDatabase() {
  try {
    // Create localDatabase folder in the project root directory
    const projectRoot = path.join(__dirname, "../../"); // Always go to project root
    const databaseDir = path.join(projectRoot, "localDatabase");

    // Ensure the localDatabase directory exists - FIXED: use existsSync properly
    if (!existsSync(databaseDir)) {
      mkdirSync(databaseDir, { recursive: true });
      console.log("Created localDatabase directory at:", databaseDir);
    }

    const dbPath = path.join(databaseDir, "attendance.db");
    console.log("Creating database at:", dbPath);

    // Create database connection
    db = new Database(dbPath);

    // Enable foreign keys
    db.pragma("foreign_keys = ON");

    // Create tables with updated attendance structure
    const createTables = `
      CREATE TABLE IF NOT EXISTS employees (
        uid INTEGER PRIMARY KEY,
        last_name TEXT,
        first_name TEXT,
        middle_name TEXT,
        username TEXT,
        access_level TEXT,
        department TEXT,
        philhealth_number TEXT,
        age INTEGER,
        birth_date TEXT,
        contact_number TEXT,
        email TEXT,
        civil_status TEXT,
        address TEXT,
        hire_date TEXT,
        position TEXT,
        status TEXT DEFAULT 'Active',
        salary TEXT,
        id_number TEXT,
        id_barcode TEXT UNIQUE,
        profile_picture TEXT,
        tin_number TEXT,
        sss_number TEXT,
        pagibig_number TEXT,
        work_hours_start TEXT,
        synced INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_uid INTEGER,
    id_barcode TEXT,
    morning_in DATETIME,
    morning_out DATETIME,
    afternoon_in DATETIME,
    afternoon_out DATETIME,
    break_start DATETIME,
    break_end DATETIME,
    overtime_start DATETIME,
    overtime_end DATETIME,
    date TEXT,
    status TEXT DEFAULT 'active',
    undertime_morning BOOLEAN DEFAULT 0,
    undertime_afternoon BOOLEAN DEFAULT 0,
    late_morning BOOLEAN DEFAULT 0,
    late_afternoon BOOLEAN DEFAULT 0,
    synced INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    morning_regular_hours REAL DEFAULT 0,
    morning_overtime_hours REAL DEFAULT 0,
    afternoon_regular_hours REAL DEFAULT 0,
    afternoon_overtime_hours REAL DEFAULT 0,
    morning_rendering_hours REAL DEFAULT 0,
    afternoon_rendering_hours REAL DEFAULT 0,
    overtime_rendering_hours REAL DEFAULT 0,
    late_overtime INTEGER DEFAULT 0,
    undertime_overtime INTEGER DEFAULT 0,
    FOREIGN KEY (employee_uid) REFERENCES employees (uid)
);

      CREATE TABLE IF NOT EXISTS sync_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT,
        record_id INTEGER,
        action TEXT,
        data TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `;

    // Execute table creation
    db.exec(createTables);

    // Test the database connection
    const testQuery = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table'"
    );
    const tables = testQuery.all();
    console.log(
      "Database tables created:",
      tables.map((t) => t.name)
    );

    return true;
  } catch (error) {
    console.error("Database creation error:", error);
    throw error;
  }
}

// Helper function to get current time in HH:MM format
function getCurrentTime() {
  const now = new Date();
  return now.toTimeString().slice(0, 5); // Returns HH:MM
}

// Fixed helper function to compare times properly
function isTimeInRange(currentTime, startTime, endTime) {
  // Convert time strings to minutes for proper comparison
  const timeToMinutes = (time) => {
    const [hours, minutes] = time.split(":").map(Number);
    return hours * 60 + minutes;
  };

  const current = timeToMinutes(currentTime);
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);

  return current >= start && current <= end;
}

// Fixed downloadEmployeeImage function
async function downloadEmployeeImage(serverUrl, idNumber, profileDir) {
  try {
    const imageUrl = `${serverUrl}/api/files/employee/${idNumber}/profile`;
    console.log(`Downloading image for employee ${idNumber}...`);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    const response = await fetch(imageUrl, {
      method: "GET",
      signal: controller.signal,
      headers: {
        Accept: "image/*",
        "User-Agent": "Electron-Attendance-App",
      },
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      console.log(
        `No image found for employee ${idNumber} (${response.status})`
      );
      return { success: false, error: `HTTP ${response.status}` };
    }

    // Get the content type to determine file extension
    const contentType = response.headers.get("content-type");
    let extension = ".jpg"; // default

    if (contentType) {
      if (contentType.includes("png")) extension = ".png";
      else if (contentType.includes("jpeg") || contentType.includes("jpg"))
        extension = ".jpg";
      else if (contentType.includes("gif")) extension = ".gif";
      else if (contentType.includes("webp")) extension = ".webp";
    }

    const fileName = `profile${extension}`;
    const filePath = path.join(profileDir, fileName);

    // Get the image data as buffer
    const imageBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(imageBuffer);

    // Write the image file using promises version - FIXED
    await fs.writeFile(filePath, buffer);

    console.log(`Successfully downloaded image for employee ${idNumber}`);
    return {
      success: true,
      fileName: fileName,
      filePath: filePath,
      size: buffer.length,
    };
  } catch (error) {
    if (error.name === "AbortError") {
      console.log(`Image download timeout for employee ${idNumber}`);
      return { success: false, error: "Download timeout" };
    }
    console.log(
      `Error downloading image for employee ${idNumber}:`,
      error.message
    );
    return { success: false, error: error.message };
  }
}

function setupAPIRoutes() {
  // Add middleware to check database connection
  httpApp.use((req, res, next) => {
    if (!db) {
      return res.status(500).json({
        success: false,
        message: "Database not initialized",
      });
    }
    next();
  });

  // Helper function to calculate rendering hours with hourly grace period logic
  function calculateRenderingHours(timeIn, timeOut, shift) {
    if (!timeIn || !timeOut) return 0;

    const timeInDate = new Date(timeIn);
    const timeOutDate = new Date(timeOut);

    // Extract time in HH:MM format
    const timeInStr = timeInDate.toTimeString().substring(0, 5);
    const timeOutStr = timeOutDate.toTimeString().substring(0, 5);

    // Convert time strings to minutes for easier calculation
    function timeToMinutes(timeStr) {
      const [hours, minutes] = timeStr.split(":").map(Number);
      return hours * 60 + minutes;
    }

    const timeInMinutes = timeToMinutes(timeInStr);
    const timeOutMinutes = timeToMinutes(timeOutStr);

    let startHour, endHour;

    if (shift === "morning") {
      startHour = 8; // 8:00 AM
      endHour = 12; // 12:00 PM
    } else if (shift === "afternoon") {
      startHour = 13; // 1:00 PM
      endHour = 17; // 5:00 PM
    } else if (shift === "overtime") {
      startHour = 17; // 5:00 PM (17:15 start but we count from 17:00 for calculation)
      endHour = 22; // 10:00 PM
    }

    let totalHours = 0;

    // Calculate hour by hour with grace period logic
    for (let hour = startHour; hour < endHour; hour++) {
      const hourStart = hour * 60; // Start of this hour in minutes
      const hourEnd = (hour + 1) * 60; // End of this hour in minutes
      const graceMinutes = hourStart + 5; // Grace period: 5 minutes past the hour

      // Check if employee was present during this hour
      let hourCounted = false;

      // For the first hour of the shift
      if (hour === startHour) {
        // Special case for overtime - starts at 17:15
        if (shift === "overtime") {
          const overtimeStart = 17 * 60 + 15; // 17:15 in minutes
          if (
            timeInMinutes <= overtimeStart + 5 &&
            timeOutMinutes > overtimeStart
          ) {
            hourCounted = true;
          }
        } else {
          // Normal shifts - count if clocked in within grace period and stayed for the hour
          if (timeInMinutes <= graceMinutes && timeOutMinutes > hourStart) {
            hourCounted = true;
          }
        }
      }
      // For the last hour of the shift
      else if (hour === endHour - 1) {
        // Count if they were present at start of hour and stayed until grace period of the end
        const endGraceMinutes = hourEnd - 5; // 5 minutes before the hour ends
        if (timeInMinutes < hourStart && timeOutMinutes >= endGraceMinutes) {
          hourCounted = true;
        }
      }
      // For middle hours
      else {
        // Count if they were present for the entire hour (arrived before hour starts, left after hour ends)
        if (timeInMinutes < hourStart && timeOutMinutes > hourEnd) {
          hourCounted = true;
        }
      }

      if (hourCounted) {
        totalHours += 1;
      }
    }

    return totalHours;
  }

  // Helper function to determine time status with hourly grace period logic
  function getTimeStatus(timeIn, timeOut, shift) {
    if (!timeIn) return { isLate: false, isUndertime: false };

    const timeInDate = new Date(timeIn);
    const timeInStr = timeInDate.toTimeString().substring(0, 5);

    // Convert time to minutes for easier calculation
    function timeToMinutes(timeStr) {
      const [hours, minutes] = timeStr.split(":").map(Number);
      return hours * 60 + minutes;
    }

    const timeInMinutes = timeToMinutes(timeInStr);

    let shiftStartHour,
      shiftEndHour,
      isLate = false,
      isUndertime = false;

    if (shift === "morning") {
      shiftStartHour = 8; // 8:00 AM
      shiftEndHour = 12; // 12:00 PM
      // Late if clocked in after 8:05
      isLate = timeInMinutes > 8 * 60 + 5; // After 8:05
    } else if (shift === "afternoon") {
      shiftStartHour = 13; // 1:00 PM
      shiftEndHour = 17; // 5:00 PM
      // Late if clocked in after 13:05
      isLate = timeInMinutes > 13 * 60 + 5; // After 13:05
    } else if (shift === "overtime") {
      shiftStartHour = 17; // 5:00 PM (but actual start is 17:15)
      shiftEndHour = 22; // 10:00 PM
      // Late if clocked in after 17:20 (17:15 + 5 minute grace)
      isLate = timeInMinutes > 17 * 60 + 20; // After 17:20
    }

    // Check for undertime if timeOut is provided
    if (timeOut) {
      const timeOutDate = new Date(timeOut);
      const timeOutStr = timeOutDate.toTimeString().substring(0, 5);
      const timeOutMinutes = timeToMinutes(timeOutStr);

      if (shift === "morning") {
        // Undertime if clocked out before 11:55 (5 minutes before 12:00)
        isUndertime = timeOutMinutes < 12 * 60 - 5; // Before 11:55
      } else if (shift === "afternoon") {
        // Undertime if clocked out before 16:55 (5 minutes before 17:00)
        isUndertime = timeOutMinutes < 17 * 60 - 5; // Before 16:55
      } else if (shift === "overtime") {
        // Undertime if clocked out before 21:55 (5 minutes before 22:00)
        isUndertime = timeOutMinutes < 22 * 60 - 5; // Before 21:55
      }
    }

    return { isLate, isUndertime };
  }

  httpApp.post("/api/test-connection", async (req, res) => {
    try {
      const { serverUrl, syncData = false } = req.body;

      if (!serverUrl) {
        return res.status(400).json({
          online: false,
          success: false,
          error: "Server URL is required",
        });
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      const response = await fetch(`${serverUrl}/api/tables/emp_list/data`, {
        method: "GET",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
        },
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        return res.json({
          online: false,
          success: false,
          error: `Server responded with status: ${response.status} ${response.statusText}`,
          status: response.status,
        });
      }

      const data = await response.json();
      console.log("Server response:", data);

      const isHealthy =
        data.status === "OK" ||
        data.status === "healthy" ||
        data.status === "success" ||
        Array.isArray(data) ||
        (data.data && Array.isArray(data.data)) ||
        data.success === true;

      if (!isHealthy) {
        return res.json({
          online: false,
          success: false,
          message: "Server response indicates unhealthy state",
          serverStatus: data.status || "unknown",
          databaseStatus: data.database || "unknown",
          warning:
            data.database && data.database !== "connected"
              ? "Database is not connected"
              : null,
          serverData: data,
        });
      }

      let syncResult = null;
      let employeeCount = 0;

      if (syncData !== false) {
        try {
          console.log(
            "Connection successful, attempting to sync employee data and images..."
          );
          syncResult = await syncEmployeesFromServer(serverUrl);

          if (syncResult.success) {
            employeeCount = syncResult.count;
            console.log(
              `Successfully synced ${employeeCount} employees with ${syncResult.imageDownloads.successful} profile images`
            );
            store.set("lastSync", new Date().toISOString());

            // Broadcast sync update
            broadcastAttendanceUpdate("employeeSync", {
              message: `Synced ${employeeCount} employees`,
              count: employeeCount,
              imageDownloads: syncResult.imageDownloads,
            });
          }
        } catch (syncError) {
          console.error("Employee sync failed:", syncError);
          syncResult = {
            success: false,
            error: syncError.message,
            count: 0,
          };
        }
      }

      try {
        const countResult = db
          .prepare("SELECT COUNT(*) as count FROM employees WHERE status = ?")
          .get("Active");
        employeeCount = countResult.count;
      } catch (dbError) {
        console.error("Error getting employee count:", dbError);
      }

      const response_data = {
        online: true,
        success: true,
        message:
          syncResult && syncResult.success
            ? `Connection successful - Synced ${
                syncResult.count
              } employees with ${
                syncResult.imageDownloads?.successful || 0
              } profile images`
            : "Connection successful - Server is accessible",
        serverStatus: data.status,
        databaseStatus: data.database || "connected",
        environment: data.environment,
        timestamp: data.timestamp,
        serverData: data,
        employeeCount: employeeCount,
        lastSync: store.get("lastSync", null),
      };

      if (syncResult) {
        response_data.sync = {
          success: syncResult.success,
          syncedCount: syncResult.count || 0,
          imageDownloads: syncResult.imageDownloads || {
            successful: 0,
            failed: 0,
            total: 0,
          },
          error: syncResult.error || null,
        };
      }

      res.json(response_data);
    } catch (error) {
      console.error("Connection test error:", error);

      let errorMessage = error.message;
      if (error.name === "AbortError") {
        errorMessage =
          "Connection timeout - server did not respond within 10 seconds";
      } else if (error.code === "ECONNREFUSED") {
        errorMessage =
          "Connection refused - server is not running or URL is incorrect";
      } else if (error.code === "ENOTFOUND") {
        errorMessage = "Server not found - check the URL";
      } else if (error.code === "ECONNRESET") {
        errorMessage = "Connection reset by server";
      } else if (error.code === "ETIMEDOUT") {
        errorMessage = "Connection timed out";
      }

      res.json({
        online: false,
        success: false,
        error: errorMessage,
        code: error.code || "UNKNOWN",
      });
    }
  });

  // Get today's attendance list with employee details
httpApp.get("/api/attendance-list", (req, res) => {
  try {
    const { date } = req.query;
    // Ensure consistent date formatting - use the same format as your database
    const targetDate = date || new Date().toISOString().split('T')[0]; // YYYY-MM-DD format
    
    console.log(`Fetching attendance for date: ${targetDate}`); // Debug log
    
    const attendanceList = getAttendanceList(targetDate);

    console.log(`Found ${attendanceList.length} attendance records`); // Debug log

    res.json({
      success: true,
      attendance: attendanceList,
      date: targetDate,
      count: attendanceList.length,
    });
  } catch (error) {
    console.error("Attendance list error:", error);
    res.status(500).json({ 
      success: false, 
      message: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

// Get attendance summary for today
httpApp.get("/api/attendance-summary", (req, res) => {
  try {
    const { date } = req.query;
    // Ensure consistent date formatting - use the same format as your database
    const targetDate = date || new Date().toISOString().split('T')[0]; // YYYY-MM-DD format
    
    console.log(`Fetching attendance summary for date: ${targetDate}`); // Debug log

    const stmt = db.prepare(`
      SELECT 
        COUNT(*) as total_attendance,
        COUNT(CASE WHEN morning_in IS NOT NULL THEN 1 END) as morning_in_count,
        COUNT(CASE WHEN morning_out IS NOT NULL THEN 1 END) as morning_out_count,
        COUNT(CASE WHEN afternoon_in IS NOT NULL THEN 1 END) as afternoon_in_count,
        COUNT(CASE WHEN afternoon_out IS NOT NULL THEN 1 END) as afternoon_out_count,
        COUNT(CASE WHEN overtime_start IS NOT NULL THEN 1 END) as overtime_count,
        COUNT(CASE WHEN late_morning = 1 THEN 1 END) as late_morning_count,
        COUNT(CASE WHEN late_afternoon = 1 THEN 1 END) as late_afternoon_count,
        COUNT(CASE WHEN undertime_morning = 1 THEN 1 END) as undertime_morning_count,
        COUNT(CASE WHEN undertime_afternoon = 1 THEN 1 END) as undertime_afternoon_count,
        COUNT(CASE WHEN undertime_overtime = 1 THEN 1 END) as undertime_overtime_count,
        ROUND(SUM(COALESCE(morning_regular_hours, 0)), 2) as total_morning_regular_hours,
        ROUND(SUM(COALESCE(morning_overtime_hours, 0)), 2) as total_morning_overtime_hours,
        ROUND(SUM(COALESCE(afternoon_regular_hours, 0)), 2) as total_afternoon_regular_hours,
        ROUND(SUM(COALESCE(afternoon_overtime_hours, 0)), 2) as total_afternoon_overtime_hours,
        ROUND(SUM(COALESCE(overtime_rendering_hours, 0)), 2) as total_overtime_hours,
        ROUND(SUM(COALESCE(morning_regular_hours, 0) + COALESCE(afternoon_regular_hours, 0)), 2) as total_regular_hours,
        ROUND(SUM(COALESCE(morning_overtime_hours, 0) + COALESCE(afternoon_overtime_hours, 0) + COALESCE(overtime_rendering_hours, 0)), 2) as total_all_overtime_hours,
        ROUND(SUM(COALESCE(morning_rendering_hours, 0) + COALESCE(afternoon_rendering_hours, 0) + COALESCE(overtime_rendering_hours, 0)), 2) as total_rendering_hours
      FROM attendance 
      WHERE date = ? AND status = 'active'
    `);

    const summary = stmt.get(targetDate);
    
    console.log(`Summary query result:`, summary); // Debug log

    // Add calculated fields
    summary.average_regular_hours =
      summary.total_attendance > 0
        ? Math.round(
            (summary.total_regular_hours / summary.total_attendance) * 100
          ) / 100
        : 0;

    summary.average_overtime_hours =
      summary.total_attendance > 0
        ? Math.round(
            (summary.total_all_overtime_hours / summary.total_attendance) *
              100
          ) / 100
        : 0;

    // Calculate productivity metrics
    const expectedRegularHours = summary.total_attendance * 8; // 8 hours per employee
    summary.regular_hours_efficiency =
      expectedRegularHours > 0
        ? Math.round(
            (summary.total_regular_hours / expectedRegularHours) * 100
          )
        : 0;

    res.json({
      success: true,
      summary: summary,
      date: targetDate,
      metrics: {
        expectedRegularHours: expectedRegularHours,
        regularHoursDeficit: Math.max(
          0,
          expectedRegularHours - summary.total_regular_hours
        ),
        overtimeRatio:
          summary.total_regular_hours > 0
            ? Math.round(
                (summary.total_all_overtime_hours /
                  summary.total_regular_hours) *
                  100
              ) / 100
            : 0,
      },
    });
  } catch (error) {
    console.error("Attendance summary error:", error);
    res.status(500).json({ 
      success: false, 
      message: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

  // Get current attendance status for an employee (Updated logic)
  httpApp.get("/api/attendance-status/:barcode", (req, res) => {
    try {
      const { barcode } = req.params;
      const currentTime = getCurrentTime();
      const status = getAttendanceStatus(
        db
          .prepare(`SELECT * FROM attendance WHERE id_barcode = ? AND date = ?`)
          .get(barcode, new Date().toISOString().split("T")[0]),
        currentTime
      );

      res.json({ success: true, status });
    } catch (error) {
      console.error("Attendance status error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  });

  // Health check endpoint
  httpApp.get("/api/health", (req, res) => {
    try {
      // Test database connection
      db.prepare("SELECT 1").get();
      res.json({
        status: "ok",
        timestamp: new Date().toISOString(),
        database: "connected",
        websocket: "active",
        connectedClients: io.sockets.sockets.size,
      });
    } catch (error) {
      res.status(500).json({
        status: "error",
        timestamp: new Date().toISOString(),
        database: "disconnected",
        websocket: "active",
        connectedClients: io.sockets.sockets.size,
        error: error.message,
      });
    }
  });

  // Get employee by barcode
  httpApp.get("/api/employee/:barcode", (req, res) => {
    try {
      const { barcode } = req.params;
      const stmt = db.prepare(
        "SELECT * FROM employees WHERE id_barcode = ? AND status = ?"
      );
      const employee = stmt.get(barcode, "Active");

      if (employee) {
        res.json({ success: true, employee });
      } else {
        res.status(404).json({ success: false, message: "Employee not found" });
      }
    } catch (error) {
      console.error("Database error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  });

  // Morning Clock In (8:00 AM - 12:00 PM, grace period until 8:05 AM)
  httpApp.post("/api/morning-clock-in", (req, res) => {
    try {
      const employeeData = req.body;
      const today = new Date().toISOString().split("T")[0];
      const now = new Date().toISOString();
      const currentTime = getCurrentTime();

      // Check if it's within morning shift window (6:00 AM - 12:00 PM)
      if (!isTimeInRange(currentTime, "06:00", "12:00")) {
        return res.status(400).json({
          success: false,
          message:
            "Morning clock-in is only allowed between 6:00 AM and 12:00 PM",
        });
      }

      // Check if already clocked in this morning
      const existing = db
        .prepare(
          "SELECT * FROM attendance WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL"
        )
        .get(employeeData.id_barcode, today);

      if (existing) {
        return res
          .status(400)
          .json({ success: false, message: "Already clocked in this morning" });
      }

      // Ensure attendance record exists for today
      const attendanceId = ensureAttendanceRecord(employeeData, today);

      // Determine status based on new logic
      const { isLate, isUndertime } = getTimeStatus(now, null, "morning");

      let message = "";
      if (isTimeInRange(currentTime, "08:00", "08:05")) {
        message = "Clocked in on time for morning shift";
      } else if (currentTime > "08:05") {
        message = "Clocked in late for morning shift";
      } else {
        message = "Clocked in early for morning shift";
      }

      // Update the existing record
      const updateStmt = db.prepare(`
        UPDATE attendance 
        SET morning_in = ?, late_morning = ?, undertime_morning = ?
        WHERE id = ?
      `);

      const result = updateStmt.run(
        now,
        isLate ? 1 : 0,
        0, // Will be determined at clock out
        attendanceId
      );

      if (result.changes === 0) {
        return res
          .status(400)
          .json({ success: false, message: "Failed to record attendance" });
      }

      const responseData = {
        success: true,
        id: attendanceId,
        employee: employeeData,
        isLate: isLate,
        message: message,
      };

      // Broadcast real-time update
      broadcastAttendanceUpdate("clockIn", {
        type: "morning_in",
        employee: employeeData,
        isLate,
        message,
        attendanceId: attendanceId,
      });

      // Broadcast updated attendance list and summary
      setTimeout(() => {
        broadcastAttendanceUpdate("attendanceListUpdate", {
          attendance: getAttendanceList(today),
          date: today,
          count: getAttendanceList(today).length,
        });
        broadcastAttendanceSummary();
      }, 100);

      res.json(responseData);
    } catch (error) {
      console.error("Morning clock in error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  });

  // Morning Clock Out
  httpApp.post("/api/morning-clock-out", (req, res) => {
    try {
      const employeeData = req.body;
      const today = new Date().toISOString().split("T")[0];
      const now = new Date().toISOString();

      // Get existing record
      const existingRecord = db
        .prepare(
          `
        SELECT * FROM attendance 
        WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL AND morning_out IS NULL
      `
        )
        .get(employeeData.id_barcode, today);

      if (!existingRecord) {
        return res.status(400).json({
          success: false,
          message: "No active morning clock-in found",
        });
      }

      // Calculate rendering hours and status
      const renderingHours = calculateRenderingHours(
        existingRecord.morning_in,
        now,
        "morning"
      );
      const { isUndertime } = getTimeStatus(
        existingRecord.morning_in,
        now,
        "morning"
      );

      const stmt = db.prepare(`
        UPDATE attendance 
        SET morning_out = ?, 
            undertime_morning = ?,
            morning_rendering_hours = ?
        WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL AND morning_out IS NULL
      `);

      const result = stmt.run(
        now,
        isUndertime ? 1 : 0,
        renderingHours,
        employeeData.id_barcode,
        today
      );

      if (result.changes === 0) {
        return res.status(400).json({
          success: false,
          message: "Failed to update morning clock-out",
        });
      }

      const responseData = {
        success: true,
        employee: employeeData,
        isUndertime: isUndertime,
        renderingHours: renderingHours,
        message: isUndertime
          ? `Clocked out early (undertime) - ${renderingHours} hours rendered`
          : `Clocked out on time - ${renderingHours} hours rendered`,
      };

      // Broadcast real-time update
      broadcastAttendanceUpdate("clockOut", {
        type: "morning_out",
        employee: employeeData,
        isUndertime: isUndertime,
        renderingHours: renderingHours,
        message: responseData.message,
      });

      // Broadcast updated attendance list and summary
      setTimeout(() => {
        broadcastAttendanceUpdate("attendanceListUpdate", {
          attendance: getAttendanceList(today),
          date: today,
          count: getAttendanceList(today).length,
        });
        broadcastAttendanceSummary();
      }, 100);

      res.json(responseData);
    } catch (error) {
      console.error("Morning clock out error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  });

// Simplified Afternoon Clock In
httpApp.post("/api/afternoon-clock-in", (req, res) => {
  try {
    const employeeData = req.body;
    const today = new Date().toISOString().split("T")[0];
    const now = new Date().toISOString();
    const currentTime = getCurrentTime();

    console.log(`Afternoon clock-in attempt for ${employeeData.id_barcode} at ${currentTime}`);

    // FIRST: Check if there's an active morning session that needs to be closed
    const activeMorningSession = db
      .prepare(
        "SELECT * FROM attendance WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL AND morning_out IS NULL"
      )
      .get(employeeData.id_barcode, today);

    if (activeMorningSession) {
      console.log(`Found active morning session for ${employeeData.id_barcode}, closing it first`);
      
      // Automatically close the morning session
      const renderingHours = calculateRenderingHours(
        activeMorningSession.morning_in,
        now,
        "morning"
      );
      const { isUndertime } = getTimeStatus(
        activeMorningSession.morning_in,
        now,
        "morning"
      );

      const closeMorningStmt = db.prepare(`
        UPDATE attendance 
        SET morning_out = ?, 
            undertime_morning = ?,
            morning_rendering_hours = ?
        WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL AND morning_out IS NULL
      `);

      closeMorningStmt.run(
        now,
        isUndertime ? 1 : 0,
        renderingHours,
        employeeData.id_barcode,
        today
      );

      console.log(`Automatically closed morning session with ${renderingHours} hours rendered`);
      
      // Broadcast morning clock-out
      broadcastAttendanceUpdate("clockOut", {
        type: "morning_out_auto",
        employee: employeeData,
        isUndertime: isUndertime,
        renderingHours: renderingHours,
        message: `Morning shift auto-closed - ${renderingHours} hours rendered`,
      });
    }

    // Now proceed with afternoon clock-in
    // Check if already clocked in this afternoon
    const existingAfternoon = db
      .prepare(
        "SELECT * FROM attendance WHERE id_barcode = ? AND date = ? AND afternoon_in IS NOT NULL"
      )
      .get(employeeData.id_barcode, today);

    if (existingAfternoon) {
      console.log(`Already clocked in for afternoon: ${employeeData.id_barcode}`);
      return res.status(400).json({
        success: false,
        message: "Already clocked in this afternoon",
      });
    }

    // Ensure attendance record exists for today
    const attendanceId = ensureAttendanceRecord(employeeData, today);
    console.log(`Using attendance record ID: ${attendanceId}`);

    // Determine status based on new logic
    const { isLate } = getTimeStatus(now, null, "afternoon");

    let message = "";
    if (isTimeInRange(currentTime, "13:00", "13:05")) {
      message = "Clocked in on time for afternoon shift";
    } else if (currentTime > "13:05") {
      message = "Clocked in late for afternoon shift";
    } else {
      message = "Clocked in early for afternoon shift";
    }

    // Update the existing record
    const updateStmt = db.prepare(`
      UPDATE attendance 
      SET afternoon_in = ?, late_afternoon = ?
      WHERE id = ?
    `);

    const result = updateStmt.run(now, isLate ? 1 : 0, attendanceId);
    console.log(`Update result: ${result.changes} rows affected`);

    if (result.changes === 0) {
      console.error(`Failed to update afternoon clock-in for attendance ID: ${attendanceId}`);
      return res.status(400).json({
        success: false,
        message: "Failed to record attendance",
      });
    }

    const responseData = {
      success: true,
      employee: employeeData,
      isLate: isLate,
      message: message,
      type: "afternoon_clock_in",
    };

    console.log(`Afternoon clock-in successful for ${employeeData.id_barcode}`);

    // Broadcast real-time update
    broadcastAttendanceUpdate("clockIn", {
      type: "afternoon_in",
      employee: employeeData,
      isLate,
      message,
    });

    // Broadcast updated attendance list and summary
    setTimeout(() => {
      broadcastAttendanceUpdate("attendanceListUpdate", {
        attendance: getAttendanceList(today),
        date: today,
        count: getAttendanceList(today).length,
      });
      broadcastAttendanceSummary();
    }, 100);

    res.json(responseData);
  } catch (error) {
    console.error("Afternoon clock in error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Fixed Afternoon Clock Out
httpApp.post("/api/afternoon-clock-out", (req, res) => {
  try {
    const employeeData = req.body;
    const today = new Date().toISOString().split("T")[0];
    const now = new Date().toISOString();

    console.log(`Afternoon clock-out attempt for ${employeeData.id_barcode} at ${now}`);

    // Get existing record - look for active afternoon session
    const existingRecord = db
      .prepare(
        `SELECT * FROM attendance 
         WHERE id_barcode = ? AND date = ? AND afternoon_in IS NOT NULL AND afternoon_out IS NULL`
      )
      .get(employeeData.id_barcode, today);

    if (!existingRecord) {
      console.log(`No active afternoon session found for ${employeeData.id_barcode}`);
      
      // Check if there's any afternoon_in record at all
      const anyAfternoonRecord = db
        .prepare(
          `SELECT * FROM attendance 
           WHERE id_barcode = ? AND date = ? AND afternoon_in IS NOT NULL`
        )
        .get(employeeData.id_barcode, today);

      if (anyAfternoonRecord) {
        return res.status(400).json({
          success: false,
          message: "Already clocked out from afternoon shift",
          debug: {
            afternoon_in: anyAfternoonRecord.afternoon_in,
            afternoon_out: anyAfternoonRecord.afternoon_out,
          }
        });
      } else {
        return res.status(400).json({
          success: false,
          message: "No afternoon clock-in found. Please clock in first.",
        });
      }
    }

    console.log(`Found active afternoon session: ${JSON.stringify(existingRecord)}`);

    // Calculate rendering hours and status
    const renderingHours = calculateRenderingHours(
      existingRecord.afternoon_in,
      now,
      "afternoon"
    );
    const { isUndertime } = getTimeStatus(
      existingRecord.afternoon_in,
      now,
      "afternoon"
    );

    console.log(`Calculated rendering hours: ${renderingHours}, undertime: ${isUndertime}`);

    const stmt = db.prepare(`
      UPDATE attendance 
      SET afternoon_out = ?, 
          undertime_afternoon = ?,
          afternoon_rendering_hours = ?
      WHERE id_barcode = ? AND date = ? AND afternoon_in IS NOT NULL AND afternoon_out IS NULL
    `);

    const result = stmt.run(
      now,
      isUndertime ? 1 : 0,
      renderingHours,
      employeeData.id_barcode,
      today
    );

    console.log(`Afternoon clock-out update result: ${result.changes} rows affected`);

    if (result.changes === 0) {
      console.error(`Failed to update afternoon clock-out for ${employeeData.id_barcode}`);
      return res.status(400).json({
        success: false,
        message: "Failed to update afternoon clock-out",
      });
    }

    const responseData = {
      success: true,
      employee: employeeData,
      isUndertime: isUndertime,
      renderingHours: renderingHours,
      message: isUndertime
        ? `Clocked out early (undertime) - ${renderingHours} hours rendered`
        : `Clocked out on time - ${renderingHours} hours rendered`,
    };

    console.log(`Afternoon clock-out successful for ${employeeData.id_barcode}`);

    // Broadcast real-time update
    broadcastAttendanceUpdate("clockOut", {
      type: "afternoon_out",
      employee: employeeData,
      isUndertime: isUndertime,
      renderingHours: renderingHours,
      message: responseData.message,
    });

    // Broadcast updated attendance list and summary
    setTimeout(() => {
      broadcastAttendanceUpdate("attendanceListUpdate", {
        attendance: getAttendanceList(today),
        date: today,
        count: getAttendanceList(today).length,
      });
      broadcastAttendanceSummary();
    }, 100);

    res.json(responseData);
  } catch (error) {
    console.error("Afternoon clock out error:", error);
    res.status(500).json({ success: false, message: error.message, stack: error.stack });
  }
});

  // Overtime Clock In (starts at 17:15, ends at 22:00)
  httpApp.post("/api/overtime-clock-in", (req, res) => {
    try {
      const employeeData = req.body;
      const today = new Date().toISOString().split("T")[0];
      const now = new Date().toISOString();
      const currentTime = getCurrentTime();

      // Check if it's within overtime window (17:10 - 22:00)
      if (!isTimeInRange(currentTime, "17:10", "22:00")) {
        return res.status(400).json({
          success: false,
          message:
            "Overtime clock-in is only allowed between 5:10 PM and 10:00 PM",
        });
      }

      // Check if afternoon shift is completed
      const attendanceCheck = db
        .prepare(
          `SELECT * FROM attendance 
           WHERE id_barcode = ? AND date = ? AND afternoon_out IS NOT NULL`
        )
        .get(employeeData.id_barcode, today);

      if (!attendanceCheck) {
        return res.status(400).json({
          success: false,
          message: "Must complete afternoon shift before starting overtime",
        });
      }

      // Check if overtime already started
      if (attendanceCheck.overtime_start) {
        return res.status(400).json({
          success: false,
          message: "Overtime already started for today",
        });
      }

      const { isLate } = getTimeStatus(now, null, "overtime");

      let message = "";
      if (isTimeInRange(currentTime, "17:15", "17:20")) {
        message = "Started overtime on time";
      } else if (currentTime > "17:20") {
        message = "Started overtime late";
      } else {
        message = "Started overtime early";
      }

      const stmt = db.prepare(`
        UPDATE attendance 
        SET overtime_start = ?, late_overtime = ?
        WHERE id_barcode = ? AND date = ? AND afternoon_out IS NOT NULL AND overtime_start IS NULL
      `);

      const result = stmt.run(
        now,
        isLate ? 1 : 0,
        employeeData.id_barcode,
        today
      );

      if (result.changes === 0) {
        return res.status(400).json({
          success: false,
          message:
            "Failed to start overtime. Ensure afternoon shift is completed.",
        });
      }

      const responseData = {
        success: true,
        employee: employeeData,
        isLate: isLate,
        message: message,
      };

      // Broadcast real-time update
      broadcastAttendanceUpdate("clockIn", {
        type: "overtime_in",
        employee: employeeData,
        isLate,
        message: message,
      });

      // Broadcast updated attendance list and summary
      setTimeout(() => {
        broadcastAttendanceUpdate("attendanceListUpdate", {
          attendance: getAttendanceList(today),
          date: today,
          count: getAttendanceList(today).length,
        });
        broadcastAttendanceSummary();
      }, 100);

      res.json(responseData);
    } catch (error) {
      console.error("Overtime clock in error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  });

  // Overtime Clock Out
  httpApp.post("/api/overtime-clock-out", (req, res) => {
    try {
      const employeeData = req.body;
      const today = new Date().toISOString().split("T")[0];
      const now = new Date().toISOString();

      // Get existing record
      const existingRecord = db
        .prepare(
          `
        SELECT * FROM attendance 
        WHERE id_barcode = ? AND date = ? AND overtime_start IS NOT NULL AND overtime_end IS NULL
      `
        )
        .get(employeeData.id_barcode, today);

      if (!existingRecord) {
        return res.status(400).json({
          success: false,
          message: "No active overtime found or overtime already ended",
        });
      }

      // Calculate rendering hours and status
      const renderingHours = calculateRenderingHours(
        existingRecord.overtime_start,
        now,
        "overtime"
      );
      const { isUndertime } = getTimeStatus(
        existingRecord.overtime_start,
        now,
        "overtime"
      );

      const stmt = db.prepare(`
        UPDATE attendance 
        SET overtime_end = ?, 
            undertime_overtime = ?,
            overtime_rendering_hours = ?
        WHERE id_barcode = ? AND date = ? AND overtime_start IS NOT NULL AND overtime_end IS NULL
      `);

      const result = stmt.run(
        now,
        isUndertime ? 1 : 0,
        renderingHours,
        employeeData.id_barcode,
        today
      );

      if (result.changes === 0) {
        return res.status(400).json({
          success: false,
          message: "Failed to update overtime clock-out",
        });
      }

      const responseData = {
        success: true,
        employee: employeeData,
        isUndertime: isUndertime,
        renderingHours: renderingHours,
        message: isUndertime
          ? `Overtime ended early (undertime) - ${renderingHours} hours rendered`
          : `Overtime completed - ${renderingHours} hours rendered`,
      };

      // Broadcast real-time update
      broadcastAttendanceUpdate("clockOut", {
        type: "overtime_out",
        employee: employeeData,
        isUndertime: isUndertime,
        renderingHours: renderingHours,
        message: responseData.message,
      });

      // Broadcast updated attendance list and summary
      setTimeout(() => {
        broadcastAttendanceUpdate("attendanceListUpdate", {
          attendance: getAttendanceList(today),
          date: today,
          count: getAttendanceList(today).length,
        });
        broadcastAttendanceSummary();
      }, 100);

      res.json(responseData);
    } catch (error) {
      console.error("Overtime clock out error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  });

  // NEW ROUTE: Calculate and update rendering hours for existing records
  httpApp.post("/api/calculate-rendering-hours", (req, res) => {
    try {
      const { date, id_barcode } = req.body;
      const targetDate = date || new Date().toISOString().split("T")[0];

      let whereClause = "WHERE date = ?";
      let params = [targetDate];

      if (id_barcode) {
        whereClause += " AND id_barcode = ?";
        params.push(id_barcode);
      }

      // Get all attendance records for the specified date/employee
      const records = db
        .prepare(
          `
        SELECT * FROM attendance ${whereClause}
      `
        )
        .all(...params);

      let updatedCount = 0;

      records.forEach((record) => {
        let updates = [];
        let values = [];

        // Calculate morning rendering hours
        if (record.morning_in && record.morning_out) {
          const morningCalc = calculateRenderingHours(
            record.morning_in,
            record.morning_out,
            "morning"
          );
          updates.push(
            "morning_regular_hours = ?",
            "morning_overtime_hours = ?",
            "morning_rendering_hours = ?"
          );
          values.push(
            morningCalc.regularHours,
            morningCalc.overtimeHours,
            morningCalc.totalHours
          );
        }

        // Calculate afternoon rendering hours
        if (record.afternoon_in && record.afternoon_out) {
          const afternoonCalc = calculateRenderingHours(
            record.afternoon_in,
            record.afternoon_out,
            "afternoon"
          );
          updates.push(
            "afternoon_regular_hours = ?",
            "afternoon_overtime_hours = ?",
            "afternoon_rendering_hours = ?"
          );
          values.push(
            afternoonCalc.regularHours,
            afternoonCalc.overtimeHours,
            afternoonCalc.totalHours
          );
        }

        // Calculate overtime rendering hours
        if (record.overtime_start && record.overtime_end) {
          const overtimeCalc = calculateRenderingHours(
            record.overtime_start,
            record.overtime_end,
            "overtime"
          );
          updates.push("overtime_rendering_hours = ?");
          values.push(overtimeCalc.overtimeHours); // All overtime hours are overtime
        }

        if (updates.length > 0) {
          values.push(record.id);
          const updateStmt = db.prepare(`
            UPDATE attendance SET ${updates.join(", ")} WHERE id = ?
          `);
          updateStmt.run(...values);
          updatedCount++;
        }
      });

      res.json({
        success: true,
        message: `Updated rendering hours for ${updatedCount} records`,
        updatedCount: updatedCount,
        date: targetDate,
      });
    } catch (error) {
      console.error("Calculate rendering hours error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  });

  // NEW ROUTE: Get detailed rendering hours report with regular vs overtime breakdown
  httpApp.get("/api/rendering-hours-report", (req, res) => {
    try {
      const { date, id_barcode } = req.query;
      const targetDate = date || new Date().toISOString().split("T")[0];

      let whereClause = "WHERE a.date = ?";
      let params = [targetDate];

      if (id_barcode) {
        whereClause += " AND a.id_barcode = ?";
        params.push(id_barcode);
      }

      const stmt = db.prepare(`
        SELECT 
          a.*,
          e.emp_fname,
          e.emp_lname,
          e.department,
          e.position,
          (COALESCE(a.morning_regular_hours, 0) + COALESCE(a.afternoon_regular_hours, 0)) as total_regular_hours,
          (COALESCE(a.morning_overtime_hours, 0) + COALESCE(a.afternoon_overtime_hours, 0) + COALESCE(a.overtime_rendering_hours, 0)) as total_overtime_hours,
          (COALESCE(a.morning_rendering_hours, 0) + COALESCE(a.afternoon_rendering_hours, 0) + COALESCE(a.overtime_rendering_hours, 0)) as total_rendering_hours
        FROM attendance a
        LEFT JOIN employees e ON a.id_barcode = e.id_barcode
        ${whereClause}
        ORDER BY e.emp_lname, e.emp_fname
      `);

      const records = stmt.all(...params);

      // Calculate summary
      const summary = {
        totalRecords: records.length,
        totalMorningRegularHours: records.reduce(
          (sum, r) => sum + (r.morning_regular_hours || 0),
          0
        ),
        totalMorningOvertimeHours: records.reduce(
          (sum, r) => sum + (r.morning_overtime_hours || 0),
          0
        ),
        totalAfternoonRegularHours: records.reduce(
          (sum, r) => sum + (r.afternoon_regular_hours || 0),
          0
        ),
        totalAfternoonOvertimeHours: records.reduce(
          (sum, r) => sum + (r.afternoon_overtime_hours || 0),
          0
        ),
        totalOvertimeHours: records.reduce(
          (sum, r) => sum + (r.overtime_rendering_hours || 0),
          0
        ),
        totalRegularHours: records.reduce(
          (sum, r) => sum + (r.total_regular_hours || 0),
          0
        ),
        totalAllOvertimeHours: records.reduce(
          (sum, r) => sum + (r.total_overtime_hours || 0),
          0
        ),
        totalRenderingHours: records.reduce(
          (sum, r) => sum + (r.total_rendering_hours || 0),
          0
        ),
        averageRegularHours:
          records.length > 0
            ? records.reduce(
                (sum, r) => sum + (r.total_regular_hours || 0),
                0
              ) / records.length
            : 0,
        averageOvertimeHours:
          records.length > 0
            ? records.reduce(
                (sum, r) => sum + (r.total_overtime_hours || 0),
                0
              ) / records.length
            : 0,
      };

      res.json({
        success: true,
        date: targetDate,
        records: records,
        summary: summary,
      });
    } catch (error) {
      console.error("Rendering hours report error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  });

  // NEW ROUTE: Get daily totals for an employee
  httpApp.get("/api/employee-daily-totals/:barcode", (req, res) => {
    try {
      const { barcode } = req.params;
      const { date } = req.query;
      const targetDate = date || new Date().toISOString().split("T")[0];

      const record = db
        .prepare(
          `
        SELECT 
          a.*,
          e.emp_fname,
          e.emp_lname,
          e.department,
          e.position
        FROM attendance a
        LEFT JOIN employees e ON a.id_barcode = e.id_barcode
        WHERE a.id_barcode = ? AND a.date = ?
      `
        )
        .get(barcode, targetDate);

      if (!record) {
        return res.status(404).json({
          success: false,
          message:
            "No attendance record found for this employee on the specified date",
        });
      }

      // Calculate daily totals
      const dailyTotals = calculateDailyTotalHours(record);

      const response = {
        success: true,
        employee: {
          id_barcode: record.id_barcode,
          name: `${record.emp_fname} ${record.emp_lname}`,
          department: record.department,
          position: record.position,
        },
        date: targetDate,
        shifts: {
          morning: {
            clockIn: record.morning_in,
            clockOut: record.morning_out,
            regularHours: record.morning_regular_hours || 0,
            overtimeHours: record.morning_overtime_hours || 0,
            totalHours: record.morning_rendering_hours || 0,
            isLate: record.late_morning === 1,
            isUndertime: record.undertime_morning === 1,
          },
          afternoon: {
            clockIn: record.afternoon_in,
            clockOut: record.afternoon_out,
            regularHours: record.afternoon_regular_hours || 0,
            overtimeHours: record.afternoon_overtime_hours || 0,
            totalHours: record.afternoon_rendering_hours || 0,
            isLate: record.late_afternoon === 1,
            isUndertime: record.undertime_afternoon === 1,
          },
          overtime: {
            clockIn: record.overtime_start,
            clockOut: record.overtime_end,
            overtimeHours: record.overtime_rendering_hours || 0,
            isLate: record.late_overtime === 1,
            isUndertime: record.undertime_overtime === 1,
          },
        },
        dailyTotals: {
          totalRegularHours: dailyTotals.totalRegularHours,
          totalOvertimeHours: dailyTotals.totalOvertimeHours,
          totalWorkingHours: dailyTotals.totalWorkingHours,
          regularHoursTarget: 8, // Standard 8-hour workday
          overtimeEarned: Math.max(0, dailyTotals.totalOvertimeHours),
          regularHoursDeficit: Math.max(0, 8 - dailyTotals.totalRegularHours),
        },
      };

      res.json(response);
    } catch (error) {
      console.error("Employee daily totals error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  });
  function setupAPIRoutes() {
    // Add middleware to check database connection
    httpApp.use((req, res, next) => {
      if (!db) {
        return res.status(500).json({
          success: false,
          message: "Database not initialized",
        });
      }
      next();
    });

    // Helper function to calculate rendering hours with regular vs overtime logic
    function calculateRenderingHours(timeIn, timeOut, shift) {
      if (!timeIn || !timeOut)
        return { regularHours: 0, overtimeHours: 0, totalHours: 0 };

      const timeInDate = new Date(timeIn);
      const timeOutDate = new Date(timeOut);

      // Extract time in HH:MM format
      const timeInStr = timeInDate.toTimeString().substring(0, 5);
      const timeOutStr = timeOutDate.toTimeString().substring(0, 5);

      // Convert time strings to minutes for easier calculation
      function timeToMinutes(timeStr) {
        const [hours, minutes] = timeStr.split(":").map(Number);
        return hours * 60 + minutes;
      }

      const timeInMinutes = timeToMinutes(timeInStr);
      const timeOutMinutes = timeToMinutes(timeOutStr);

      let regularHours = 0;
      let overtimeHours = 0;

      if (shift === "morning") {
        // Regular morning working hours: 8:00-12:00 (4 hours max)
        const morningHours = [8, 9, 10, 11]; // 8:00-9:00, 9:00-10:00, 10:00-11:00, 11:00-12:00

        // Check early morning overtime (before 8:00)
        if (timeInMinutes < 8 * 60) {
          // Before 8:00
          // Count hours from 5:00, 6:00, 7:00 as overtime
          const earlyHours = [5, 6, 7];
          for (let hour of earlyHours) {
            const hourStart = hour * 60;
            const hourEnd = (hour + 1) * 60;
            const graceMinutes = hourStart + 5;

            if (timeInMinutes <= graceMinutes && timeOutMinutes > hourStart) {
              overtimeHours += 1;
            }
          }
        }

        // Count regular morning hours (8:00-12:00)
        for (let hour of morningHours) {
          const hourStart = hour * 60;
          const hourEnd = (hour + 1) * 60;
          const graceMinutes = hourStart + 5;

          // For first hour, check if clocked in within grace period
          if (hour === 8) {
            if (timeInMinutes <= graceMinutes && timeOutMinutes > hourStart) {
              regularHours += 1;
            }
          }
          // For last hour, check if stayed until end grace period
          else if (hour === 11) {
            const endGraceMinutes = hourEnd - 5; // 11:55
            if (
              timeInMinutes < hourStart &&
              timeOutMinutes >= endGraceMinutes
            ) {
              regularHours += 1;
            }
          }
          // For middle hours
          else {
            if (timeInMinutes < hourStart && timeOutMinutes > hourEnd) {
              regularHours += 1;
            }
          }
        }

        // Check if worked past 12:00 (lunch break doesn't count, but past 13:00 would be overtime)
        if (timeOutMinutes > 13 * 60) {
          // Past 1:00 PM
          // This should be handled in afternoon shift, not here
        }
      } else if (shift === "afternoon") {
        // Regular afternoon working hours: 13:00-17:00 (4 hours max)
        const afternoonHours = [13, 14, 15, 16]; // 13:00-14:00, 14:00-15:00, 15:00-16:00, 16:00-17:00

        // Count regular afternoon hours (13:00-17:00)
        for (let hour of afternoonHours) {
          const hourStart = hour * 60;
          const hourEnd = (hour + 1) * 60;
          const graceMinutes = hourStart + 5;

          // For first hour, check if clocked in within grace period
          if (hour === 13) {
            if (timeInMinutes <= graceMinutes && timeOutMinutes > hourStart) {
              regularHours += 1;
            }
          }
          // For last hour, check if stayed until end grace period
          else if (hour === 16) {
            const endGraceMinutes = hourEnd - 5; // 16:55
            if (
              timeInMinutes < hourStart &&
              timeOutMinutes >= endGraceMinutes
            ) {
              regularHours += 1;
            }
          }
          // For middle hours
          else {
            if (timeInMinutes < hourStart && timeOutMinutes > hourEnd) {
              regularHours += 1;
            }
          }
        }

        // Check if worked past 17:00 as overtime
        if (timeOutMinutes > 17 * 60) {
          // Past 5:00 PM
          const overtimeStart = 17 * 60 + 15; // 17:15
          if (timeOutMinutes > overtimeStart) {
            // This should be handled in overtime shift
          }
        }
      } else if (shift === "overtime") {
        // All overtime hours count as overtime
        const overtimeHours_array = [17, 18, 19, 20, 21]; // 17:00-22:00 (but starts at 17:15)

        for (let i = 0; i < overtimeHours_array.length; i++) {
          const hour = overtimeHours_array[i];
          const hourStart = hour * 60;
          const hourEnd = (hour + 1) * 60;

          // Special case for first overtime hour (starts at 17:15)
          if (hour === 17) {
            const overtimeStart = 17 * 60 + 15; // 17:15
            const graceMinutes = overtimeStart + 5; // 17:20
            if (
              timeInMinutes <= graceMinutes &&
              timeOutMinutes > overtimeStart
            ) {
              overtimeHours += 1;
            }
          }
          // For last hour, check if stayed until end grace period
          else if (hour === 21) {
            const endGraceMinutes = hourEnd - 5; // 21:55
            if (
              timeInMinutes < hourStart &&
              timeOutMinutes >= endGraceMinutes
            ) {
              overtimeHours += 1;
            }
          }
          // For middle hours
          else {
            if (timeInMinutes < hourStart && timeOutMinutes > hourEnd) {
              overtimeHours += 1;
            }
          }
        }
      }

      return {
        regularHours: regularHours,
        overtimeHours: overtimeHours,
        totalHours: regularHours + overtimeHours,
      };
    }

    // Helper function to calculate total daily hours for an employee
    function calculateDailyTotalHours(attendanceRecord) {
      let totalRegular = 0;
      let totalOvertime = 0;

      // Morning calculation
      if (attendanceRecord.morning_in && attendanceRecord.morning_out) {
        const morningCalc = calculateRenderingHours(
          attendanceRecord.morning_in,
          attendanceRecord.morning_out,
          "morning"
        );
        totalRegular += morningCalc.regularHours;
        totalOvertime += morningCalc.overtimeHours;
      }

      // Afternoon calculation
      if (attendanceRecord.afternoon_in && attendanceRecord.afternoon_out) {
        const afternoonCalc = calculateRenderingHours(
          attendanceRecord.afternoon_in,
          attendanceRecord.afternoon_out,
          "afternoon"
        );
        totalRegular += afternoonCalc.regularHours;
        totalOvertime += afternoonCalc.overtimeHours;
      }

      // Overtime calculation
      if (attendanceRecord.overtime_start && attendanceRecord.overtime_end) {
        const overtimeCalc = calculateRenderingHours(
          attendanceRecord.overtime_start,
          attendanceRecord.overtime_end,
          "overtime"
        );
        totalOvertime += overtimeCalc.overtimeHours; // All overtime shift hours are overtime
      }

      return {
        totalRegularHours: totalRegular,
        totalOvertimeHours: totalOvertime,
        totalWorkingHours: totalRegular + totalOvertime,
      };
    }

    // Helper function to determine time status with hourly grace period logic
    function getTimeStatus(timeIn, timeOut, shift) {
      if (!timeIn) return { isLate: false, isUndertime: false };

      const timeInDate = new Date(timeIn);
      const timeInStr = timeInDate.toTimeString().substring(0, 5);

      // Convert time to minutes for easier calculation
      function timeToMinutes(timeStr) {
        const [hours, minutes] = timeStr.split(":").map(Number);
        return hours * 60 + minutes;
      }

      const timeInMinutes = timeToMinutes(timeInStr);

      let shiftStartHour,
        shiftEndHour,
        isLate = false,
        isUndertime = false;

      if (shift === "morning") {
        shiftStartHour = 8; // 8:00 AM
        shiftEndHour = 12; // 12:00 PM
        // Late if clocked in after 8:05
        isLate = timeInMinutes > 8 * 60 + 5; // After 8:05
      } else if (shift === "afternoon") {
        shiftStartHour = 13; // 1:00 PM
        shiftEndHour = 17; // 5:00 PM
        // Late if clocked in after 13:05
        isLate = timeInMinutes > 13 * 60 + 5; // After 13:05
      } else if (shift === "overtime") {
        shiftStartHour = 17; // 5:00 PM (but actual start is 17:15)
        shiftEndHour = 22; // 10:00 PM
        // Late if clocked in after 17:20 (17:15 + 5 minute grace)
        isLate = timeInMinutes > 17 * 60 + 20; // After 17:20
      }

      // Check for undertime if timeOut is provided
      if (timeOut) {
        const timeOutDate = new Date(timeOut);
        const timeOutStr = timeOutDate.toTimeString().substring(0, 5);
        const timeOutMinutes = timeToMinutes(timeOutStr);

        if (shift === "morning") {
          // Undertime if clocked out before 11:55 (5 minutes before 12:00)
          isUndertime = timeOutMinutes < 12 * 60 - 5; // Before 11:55
        } else if (shift === "afternoon") {
          // Undertime if clocked out before 16:55 (5 minutes before 17:00)
          isUndertime = timeOutMinutes < 17 * 60 - 5; // Before 16:55
        } else if (shift === "overtime") {
          // Undertime if clocked out before 21:55 (5 minutes before 22:00)
          isUndertime = timeOutMinutes < 22 * 60 - 5; // Before 21:55
        }
      }

      return { isLate, isUndertime };
    }

    // Health check endpoint
    httpApp.get("/api/health", (req, res) => {
      try {
        // Test database connection
        db.prepare("SELECT 1").get();
        res.json({
          status: "ok",
          timestamp: new Date().toISOString(),
          database: "connected",
          websocket: "active",
          connectedClients: io.sockets.sockets.size,
        });
      } catch (error) {
        res.status(500).json({
          status: "error",
          timestamp: new Date().toISOString(),
          database: "disconnected",
          websocket: "active",
          connectedClients: io.sockets.sockets.size,
          error: error.message,
        });
      }
    });

    // Get employee by barcode
    httpApp.get("/api/employee/:barcode", (req, res) => {
      try {
        const { barcode } = req.params;
        const stmt = db.prepare(
          "SELECT * FROM employees WHERE id_barcode = ? AND status = ?"
        );
        const employee = stmt.get(barcode, "Active");

        if (employee) {
          res.json({ success: true, employee });
        } else {
          res
            .status(404)
            .json({ success: false, message: "Employee not found" });
        }
      } catch (error) {
        console.error("Database error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // Morning Clock In (8:00 AM - 12:00 PM, grace period until 8:05 AM)
    httpApp.post("/api/morning-clock-in", (req, res) => {
      try {
        const employeeData = req.body;
        const today = new Date().toISOString().split("T")[0];
        const now = new Date().toISOString();
        const currentTime = getCurrentTime();

        // Check if it's within morning shift window (6:00 AM - 12:00 PM)
        if (!isTimeInRange(currentTime, "06:00", "12:00")) {
          return res.status(400).json({
            success: false,
            message:
              "Morning clock-in is only allowed between 6:00 AM and 12:00 PM",
          });
        }

        // Check if already clocked in this morning
        const existing = db
          .prepare(
            "SELECT * FROM attendance WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL"
          )
          .get(employeeData.id_barcode, today);

        if (existing) {
          return res.status(400).json({
            success: false,
            message: "Already clocked in this morning",
          });
        }

        // Ensure attendance record exists for today
        const attendanceId = ensureAttendanceRecord(employeeData, today);

        // Determine status based on new logic
        const { isLate, isUndertime } = getTimeStatus(now, null, "morning");

        let message = "";
        if (isTimeInRange(currentTime, "08:00", "08:05")) {
          message = "Clocked in on time for morning shift";
        } else if (currentTime > "08:05") {
          message = "Clocked in late for morning shift";
        } else {
          message = "Clocked in early for morning shift";
        }

        // Update the existing record
        const updateStmt = db.prepare(`
        UPDATE attendance 
        SET morning_in = ?, late_morning = ?, undertime_morning = ?
        WHERE id = ?
      `);

        const result = updateStmt.run(
          now,
          isLate ? 1 : 0,
          0, // Will be determined at clock out
          attendanceId
        );

        if (result.changes === 0) {
          return res
            .status(400)
            .json({ success: false, message: "Failed to record attendance" });
        }

        const responseData = {
          success: true,
          id: attendanceId,
          employee: employeeData,
          isLate: isLate,
          message: message,
        };

        // Broadcast real-time update
        broadcastAttendanceUpdate("clockIn", {
          type: "morning_in",
          employee: employeeData,
          isLate,
          message,
          attendanceId: attendanceId,
        });

        // Broadcast updated attendance list and summary
        setTimeout(() => {
          broadcastAttendanceUpdate("attendanceListUpdate", {
            attendance: getAttendanceList(today),
            date: today,
            count: getAttendanceList(today).length,
          });
          broadcastAttendanceSummary();
        }, 100);

        res.json(responseData);
      } catch (error) {
        console.error("Morning clock in error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // Morning Clock Out
    httpApp.post("/api/morning-clock-out", (req, res) => {
      try {
        const employeeData = req.body;
        const today = new Date().toISOString().split("T")[0];
        const now = new Date().toISOString();

        // Get existing record
        const existingRecord = db
          .prepare(
            `
        SELECT * FROM attendance 
        WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL AND morning_out IS NULL
      `
          )
          .get(employeeData.id_barcode, today);

        if (!existingRecord) {
          return res.status(400).json({
            success: false,
            message: "No active morning clock-in found",
          });
        }

        // Calculate rendering hours and status
        const renderingHours = calculateRenderingHours(
          existingRecord.morning_in,
          now,
          "morning"
        );
        const { isUndertime } = getTimeStatus(
          existingRecord.morning_in,
          now,
          "morning"
        );

        const stmt = db.prepare(`
        UPDATE attendance 
        SET morning_out = ?, 
            undertime_morning = ?,
            morning_rendering_hours = ?
        WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL AND morning_out IS NULL
      `);

        const result = stmt.run(
          now,
          isUndertime ? 1 : 0,
          renderingHours,
          employeeData.id_barcode,
          today
        );

        if (result.changes === 0) {
          return res.status(400).json({
            success: false,
            message: "Failed to update morning clock-out",
          });
        }

        const responseData = {
          success: true,
          employee: employeeData,
          isUndertime: isUndertime,
          renderingHours: renderingHours,
          message: isUndertime
            ? `Clocked out early (undertime) - ${renderingHours} hours rendered`
            : `Clocked out on time - ${renderingHours} hours rendered`,
        };

        // Broadcast real-time update
        broadcastAttendanceUpdate("clockOut", {
          type: "morning_out",
          employee: employeeData,
          isUndertime: isUndertime,
          renderingHours: renderingHours,
          message: responseData.message,
        });

        // Broadcast updated attendance list and summary
        setTimeout(() => {
          broadcastAttendanceUpdate("attendanceListUpdate", {
            attendance: getAttendanceList(today),
            date: today,
            count: getAttendanceList(today).length,
          });
          broadcastAttendanceSummary();
        }, 100);

        res.json(responseData);
      } catch (error) {
        console.error("Morning clock out error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // Afternoon Clock In (13:00 - 17:00, grace period until 13:05)
    httpApp.post("/api/afternoon-clock-in", (req, res) => {
      try {
        const employeeData = req.body;
        const today = new Date().toISOString().split("T")[0];
        const now = new Date().toISOString();
        const currentTime = getCurrentTime();

        // Check if it's within afternoon shift window (12:00 PM - 17:00 PM)
        if (!isTimeInRange(currentTime, "12:00", "17:00")) {
          return res.status(400).json({
            success: false,
            message:
              "Afternoon clock-in is only allowed between 12:00 PM and 5:00 PM",
          });
        }

        // Check if already clocked in this afternoon
        const existing = db
          .prepare(
            "SELECT * FROM attendance WHERE id_barcode = ? AND date = ? AND afternoon_in IS NOT NULL"
          )
          .get(employeeData.id_barcode, today);

        if (existing) {
          return res.status(400).json({
            success: false,
            message: "Already clocked in this afternoon",
          });
        }

        // Ensure attendance record exists for today
        const attendanceId = ensureAttendanceRecord(employeeData, today);

        // Determine status based on new logic
        const { isLate } = getTimeStatus(now, null, "afternoon");

        let message = "";
        if (isTimeInRange(currentTime, "13:00", "13:05")) {
          message = "Clocked in on time for afternoon shift";
        } else if (currentTime > "13:05") {
          message = "Clocked in late for afternoon shift";
        } else {
          message = "Clocked in early for afternoon shift";
        }

        // Update the existing record
        const updateStmt = db.prepare(`
        UPDATE attendance 
        SET afternoon_in = ?, late_afternoon = ?
        WHERE id = ?
      `);

        const result = updateStmt.run(now, isLate ? 1 : 0, attendanceId);

        if (result.changes === 0) {
          return res.status(400).json({
            success: false,
            message: "Failed to record attendance",
          });
        }

        const responseData = {
          success: true,
          employee: employeeData,
          isLate: isLate,
          message: message,
        };

        // Broadcast real-time update
        broadcastAttendanceUpdate("clockIn", {
          type: "afternoon_in",
          employee: employeeData,
          isLate,
          message,
        });

        // Broadcast updated attendance list and summary
        setTimeout(() => {
          broadcastAttendanceUpdate("attendanceListUpdate", {
            attendance: getAttendanceList(today),
            date: today,
            count: getAttendanceList(today).length,
          });
          broadcastAttendanceSummary();
        }, 100);

        res.json(responseData);
      } catch (error) {
        console.error("Afternoon clock in error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // Afternoon Clock Out
    httpApp.post("/api/afternoon-clock-out", (req, res) => {
      try {
        const employeeData = req.body;
        const today = new Date().toISOString().split("T")[0];
        const now = new Date().toISOString();

        // Get existing record
        const existingRecord = db
          .prepare(
            `
        SELECT * FROM attendance 
        WHERE id_barcode = ? AND date = ? AND afternoon_in IS NOT NULL AND afternoon_out IS NULL
      `
          )
          .get(employeeData.id_barcode, today);

        if (!existingRecord) {
          return res.status(400).json({
            success: false,
            message: "No active afternoon clock-in found",
          });
        }

        // Calculate rendering hours and status
        const renderingHours = calculateRenderingHours(
          existingRecord.afternoon_in,
          now,
          "afternoon"
        );
        const { isUndertime } = getTimeStatus(
          existingRecord.afternoon_in,
          now,
          "afternoon"
        );

        const stmt = db.prepare(`
        UPDATE attendance 
        SET afternoon_out = ?, 
            undertime_afternoon = ?,
            afternoon_rendering_hours = ?
        WHERE id_barcode = ? AND date = ? AND afternoon_in IS NOT NULL AND afternoon_out IS NULL
      `);

        const result = stmt.run(
          now,
          isUndertime ? 1 : 0,
          renderingHours,
          employeeData.id_barcode,
          today
        );

        if (result.changes === 0) {
          return res.status(400).json({
            success: false,
            message: "Failed to update afternoon clock-out",
          });
        }

        const responseData = {
          success: true,
          employee: employeeData,
          isUndertime: isUndertime,
          renderingHours: renderingHours,
          message: isUndertime
            ? `Clocked out early (undertime) - ${renderingHours} hours rendered`
            : `Clocked out on time - ${renderingHours} hours rendered`,
        };

        // Broadcast real-time update
        broadcastAttendanceUpdate("clockOut", {
          type: "afternoon_out",
          employee: employeeData,
          isUndertime: isUndertime,
          renderingHours: renderingHours,
          message: responseData.message,
        });

        // Broadcast updated attendance list and summary
        setTimeout(() => {
          broadcastAttendanceUpdate("attendanceListUpdate", {
            attendance: getAttendanceList(today),
            date: today,
            count: getAttendanceList(today).length,
          });
          broadcastAttendanceSummary();
        }, 100);

        res.json(responseData);
      } catch (error) {
        console.error("Afternoon clock out error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // Overtime Clock In (starts at 17:15, ends at 22:00)
    httpApp.post("/api/overtime-clock-in", (req, res) => {
      try {
        const employeeData = req.body;
        const today = new Date().toISOString().split("T")[0];
        const now = new Date().toISOString();
        const currentTime = getCurrentTime();

        // Check if it's within overtime window (17:10 - 22:00)
        if (!isTimeInRange(currentTime, "17:10", "22:00")) {
          return res.status(400).json({
            success: false,
            message:
              "Overtime clock-in is only allowed between 5:10 PM and 10:00 PM",
          });
        }

        // Check if afternoon shift is completed
        const attendanceCheck = db
          .prepare(
            `SELECT * FROM attendance 
           WHERE id_barcode = ? AND date = ? AND afternoon_out IS NOT NULL`
          )
          .get(employeeData.id_barcode, today);

        if (!attendanceCheck) {
          return res.status(400).json({
            success: false,
            message: "Must complete afternoon shift before starting overtime",
          });
        }

        // Check if overtime already started
        if (attendanceCheck.overtime_start) {
          return res.status(400).json({
            success: false,
            message: "Overtime already started for today",
          });
        }

        const { isLate } = getTimeStatus(now, null, "overtime");

        let message = "";
        if (isTimeInRange(currentTime, "17:15", "17:20")) {
          message = "Started overtime on time";
        } else if (currentTime > "17:20") {
          message = "Started overtime late";
        } else {
          message = "Started overtime early";
        }

        const stmt = db.prepare(`
        UPDATE attendance 
        SET overtime_start = ?, late_overtime = ?
        WHERE id_barcode = ? AND date = ? AND afternoon_out IS NOT NULL AND overtime_start IS NULL
      `);

        const result = stmt.run(
          now,
          isLate ? 1 : 0,
          employeeData.id_barcode,
          today
        );

        if (result.changes === 0) {
          return res.status(400).json({
            success: false,
            message:
              "Failed to start overtime. Ensure afternoon shift is completed.",
          });
        }

        const responseData = {
          success: true,
          employee: employeeData,
          isLate: isLate,
          message: message,
        };

        // Broadcast real-time update
        broadcastAttendanceUpdate("clockIn", {
          type: "overtime_in",
          employee: employeeData,
          isLate,
          message: message,
        });

        // Broadcast updated attendance list and summary
        setTimeout(() => {
          broadcastAttendanceUpdate("attendanceListUpdate", {
            attendance: getAttendanceList(today),
            date: today,
            count: getAttendanceList(today).length,
          });
          broadcastAttendanceSummary();
        }, 100);

        res.json(responseData);
      } catch (error) {
        console.error("Overtime clock in error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // Overtime Clock Out
    httpApp.post("/api/overtime-clock-out", (req, res) => {
      try {
        const employeeData = req.body;
        const today = new Date().toISOString().split("T")[0];
        const now = new Date().toISOString();

        // Get existing record
        const existingRecord = db
          .prepare(
            `
        SELECT * FROM attendance 
        WHERE id_barcode = ? AND date = ? AND overtime_start IS NOT NULL AND overtime_end IS NULL
      `
          )
          .get(employeeData.id_barcode, today);

        if (!existingRecord) {
          return res.status(400).json({
            success: false,
            message: "No active overtime found or overtime already ended",
          });
        }

        // Calculate rendering hours and status
        const renderingHours = calculateRenderingHours(
          existingRecord.overtime_start,
          now,
          "overtime"
        );
        const { isUndertime } = getTimeStatus(
          existingRecord.overtime_start,
          now,
          "overtime"
        );

        const stmt = db.prepare(`
        UPDATE attendance 
        SET overtime_end = ?, 
            undertime_overtime = ?,
            overtime_rendering_hours = ?
        WHERE id_barcode = ? AND date = ? AND overtime_start IS NOT NULL AND overtime_end IS NULL
      `);

        const result = stmt.run(
          now,
          isUndertime ? 1 : 0,
          renderingHours,
          employeeData.id_barcode,
          today
        );

        if (result.changes === 0) {
          return res.status(400).json({
            success: false,
            message: "Failed to update overtime clock-out",
          });
        }

        const responseData = {
          success: true,
          employee: employeeData,
          isUndertime: isUndertime,
          renderingHours: renderingHours,
          message: isUndertime
            ? `Overtime ended early (undertime) - ${renderingHours} hours rendered`
            : `Overtime completed - ${renderingHours} hours rendered`,
        };

        // Broadcast real-time update
        broadcastAttendanceUpdate("clockOut", {
          type: "overtime_out",
          employee: employeeData,
          isUndertime: isUndertime,
          renderingHours: renderingHours,
          message: responseData.message,
        });

        // Broadcast updated attendance list and summary
        setTimeout(() => {
          broadcastAttendanceUpdate("attendanceListUpdate", {
            attendance: getAttendanceList(today),
            date: today,
            count: getAttendanceList(today).length,
          });
          broadcastAttendanceSummary();
        }, 100);

        res.json(responseData);
      } catch (error) {
        console.error("Overtime clock out error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // NEW ROUTE: Calculate and update rendering hours for existing records
    httpApp.post("/api/calculate-rendering-hours", (req, res) => {
      try {
        const { date, id_barcode } = req.body;
        const targetDate = date || new Date().toISOString().split("T")[0];

        let whereClause = "WHERE date = ?";
        let params = [targetDate];

        if (id_barcode) {
          whereClause += " AND id_barcode = ?";
          params.push(id_barcode);
        }

        // Get all attendance records for the specified date/employee
        const records = db
          .prepare(
            `
        SELECT * FROM attendance ${whereClause}
      `
          )
          .all(...params);

        let updatedCount = 0;

        records.forEach((record) => {
          let updates = [];
          let values = [];

          // Calculate morning rendering hours
          if (record.morning_in && record.morning_out) {
            const morningHours = calculateRenderingHours(
              record.morning_in,
              record.morning_out,
              "morning"
            );
            updates.push("morning_rendering_hours = ?");
            values.push(morningHours);
          }

          // Calculate afternoon rendering hours
          if (record.afternoon_in && record.afternoon_out) {
            const afternoonHours = calculateRenderingHours(
              record.afternoon_in,
              record.afternoon_out,
              "afternoon"
            );
            updates.push("afternoon_rendering_hours = ?");
            values.push(afternoonHours);
          }

          // Calculate overtime rendering hours
          if (record.overtime_start && record.overtime_end) {
            const overtimeHours = calculateRenderingHours(
              record.overtime_start,
              record.overtime_end,
              "overtime"
            );
            updates.push("overtime_rendering_hours = ?");
            values.push(overtimeHours);
          }

          if (updates.length > 0) {
            values.push(record.id);
            const updateStmt = db.prepare(`
            UPDATE attendance SET ${updates.join(", ")} WHERE id = ?
          `);
            updateStmt.run(...values);
            updatedCount++;
          }
        });

        res.json({
          success: true,
          message: `Updated rendering hours for ${updatedCount} records`,
          updatedCount: updatedCount,
          date: targetDate,
        });
      } catch (error) {
        console.error("Calculate rendering hours error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // NEW ROUTE: Get detailed rendering hours report
    httpApp.get("/api/rendering-hours-report", (req, res) => {
      try {
        const { date, id_barcode } = req.query;
        const targetDate = date || new Date().toISOString().split("T")[0];

        let whereClause = "WHERE a.date = ?";
        let params = [targetDate];

        if (id_barcode) {
          whereClause += " AND a.id_barcode = ?";
          params.push(id_barcode);
        }

        const stmt = db.prepare(`
        SELECT 
          a.*,
          e.emp_fname,
          e.emp_lname,
          e.department,
          e.position,
          (COALESCE(a.morning_rendering_hours, 0) + 
           COALESCE(a.afternoon_rendering_hours, 0) + 
           COALESCE(a.overtime_rendering_hours, 0)) as total_rendering_hours
        FROM attendance a
        LEFT JOIN employees e ON a.id_barcode = e.id_barcode
        ${whereClause}
        ORDER BY e.emp_lname, e.emp_fname
      `);

        const records = stmt.all(...params);

        // Calculate summary
        const summary = {
          totalRecords: records.length,
          totalMorningHours: records.reduce(
            (sum, r) => sum + (r.morning_rendering_hours || 0),
            0
          ),
          totalAfternoonHours: records.reduce(
            (sum, r) => sum + (r.afternoon_rendering_hours || 0),
            0
          ),
          totalOvertimeHours: records.reduce(
            (sum, r) => sum + (r.overtime_rendering_hours || 0),
            0
          ),
          totalRenderingHours: records.reduce(
            (sum, r) => sum + (r.total_rendering_hours || 0),
            0
          ),
          averageRenderingHours:
            records.length > 0
              ? records.reduce(
                  (sum, r) => sum + (r.total_rendering_hours || 0),
                  0
                ) / records.length
              : 0,
        };

        res.json({
          success: true,
          date: targetDate,
          records: records,
          summary: summary,
        });
      } catch (error) {
        console.error("Rendering hours report error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // Get employee count
    httpApp.get("/api/employee-count", (req, res) => {
      try {
        const result = db
          .prepare("SELECT COUNT(*) as count FROM employees WHERE status = ?")
          .get("Active");
        res.json({ count: result.count });
      } catch (error) {
        console.error("Database error:", error);
        res.status(500).json({ count: 0, error: error.message });
      }
    });

    // Get current time
    httpApp.get("/api/current-time", (req, res) => {
      const now = new Date();
      res.json({
        time: now.toISOString(),
        localTime: now.toLocaleTimeString(),
        date: now.toISOString().split("T")[0],
        timeOnly: getCurrentTime(),
      });
    });

    // Settings endpoints
    httpApp.get("/api/settings", (req, res) => {
      const settings = {
        serverUrl: store.get("serverUrl", ""),
        lastSync: store.get("lastSync", null),
      };
      res.json(settings);
    });

    httpApp.post("/api/settings", (req, res) => {
      const { serverUrl } = req.body;
      store.set("serverUrl", serverUrl);
      res.json({ success: true });
    });

    // Sync endpoints
    httpApp.post("/api/sync-employees", async (req, res) => {
      try {
        const { serverUrl } = req.body;
        const result = await syncEmployeesFromServer(serverUrl);

        // Broadcast sync completion
        if (result.success) {
          broadcastAttendanceUpdate("employeeSync", {
            message: `Synced ${result.count} employees`,
            count: result.count,
            imageDownloads: result.imageDownloads,
          });
        }

        res.json(result);
      } catch (error) {
        console.error("Sync error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // NEW ROUTE: Get employee performance report
    httpApp.get("/api/employee-performance", (req, res) => {
      try {
        const { startDate, endDate, id_barcode } = req.query;

        let whereClause = "WHERE a.date BETWEEN ? AND ?";
        let params = [startDate, endDate];

        if (id_barcode) {
          whereClause += " AND a.id_barcode = ?";
          params.push(id_barcode);
        }

        const stmt = db.prepare(`
        SELECT 
          a.id_barcode,
          e.emp_fname,
          e.emp_lname,
          e.department,
          e.position,
          COUNT(*) as total_days,
          COUNT(CASE WHEN a.morning_in IS NOT NULL THEN 1 END) as days_present_morning,
          COUNT(CASE WHEN a.afternoon_in IS NOT NULL THEN 1 END) as days_present_afternoon,
          COUNT(CASE WHEN a.overtime_start IS NOT NULL THEN 1 END) as days_overtime,
          COUNT(CASE WHEN a.late_morning = 1 THEN 1 END) as late_morning_days,
          COUNT(CASE WHEN a.late_afternoon = 1 THEN 1 END) as late_afternoon_days,
          COUNT(CASE WHEN a.undertime_morning = 1 THEN 1 END) as undertime_morning_days,
          COUNT(CASE WHEN a.undertime_afternoon = 1 THEN 1 END) as undertime_afternoon_days,
          ROUND(SUM(COALESCE(a.morning_rendering_hours, 0)), 2) as total_morning_hours,
          ROUND(SUM(COALESCE(a.afternoon_rendering_hours, 0)), 2) as total_afternoon_hours,
          ROUND(SUM(COALESCE(a.overtime_rendering_hours, 0)), 2) as total_overtime_hours,
          ROUND(SUM(COALESCE(a.morning_rendering_hours, 0) + COALESCE(a.afternoon_rendering_hours, 0) + COALESCE(a.overtime_rendering_hours, 0)), 2) as total_rendering_hours,
          ROUND(AVG(COALESCE(a.morning_rendering_hours, 0) + COALESCE(a.afternoon_rendering_hours, 0) + COALESCE(a.overtime_rendering_hours, 0)), 2) as average_daily_hours
        FROM attendance a
        LEFT JOIN employees e ON a.id_barcode = e.id_barcode
        ${whereClause} AND a.status = 'active'
        GROUP BY a.id_barcode, e.emp_fname, e.emp_lname, e.department, e.position
        ORDER BY e.emp_lname, e.emp_fname
      `);

        const performance = stmt.all(...params);

        res.json({
          success: true,
          startDate: startDate,
          endDate: endDate,
          performance: performance,
          count: performance.length,
        });
      } catch (error) {
        console.error("Employee performance error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });

    // NEW ROUTE: Bulk update time records (for corrections)
    httpApp.post("/api/bulk-update-attendance", (req, res) => {
      try {
        const { updates } = req.body; // Array of update objects

        if (!Array.isArray(updates) || updates.length === 0) {
          return res.status(400).json({
            success: false,
            message: "Updates array is required and must not be empty",
          });
        }

        let updatedCount = 0;
        const results = [];

        // Use transaction for bulk updates
        const transaction = db.transaction(() => {
          updates.forEach((update, index) => {
            try {
              const {
                id,
                morning_in,
                morning_out,
                afternoon_in,
                afternoon_out,
                overtime_start,
                overtime_end,
              } = update;

              if (!id) {
                results.push({
                  index,
                  success: false,
                  error: "ID is required",
                });
                return;
              }

              // Get current record
              const currentRecord = db
                .prepare("SELECT * FROM attendance WHERE id = ?")
                .get(id);

              if (!currentRecord) {
                results.push({
                  index,
                  success: false,
                  error: "Record not found",
                });
                return;
              }

              // Build update query dynamically
              let updateFields = [];
              let updateValues = [];

              if (morning_in !== undefined) {
                updateFields.push("morning_in = ?");
                updateValues.push(morning_in);
              }
              if (morning_out !== undefined) {
                updateFields.push("morning_out = ?");
                updateValues.push(morning_out);
              }
              if (afternoon_in !== undefined) {
                updateFields.push("afternoon_in = ?");
                updateValues.push(afternoon_in);
              }
              if (afternoon_out !== undefined) {
                updateFields.push("afternoon_out = ?");
                updateValues.push(afternoon_out);
              }
              if (overtime_start !== undefined) {
                updateFields.push("overtime_start = ?");
                updateValues.push(overtime_start);
              }
              if (overtime_end !== undefined) {
                updateFields.push("overtime_end = ?");
                updateValues.push(overtime_end);
              }

              if (updateFields.length === 0) {
                results.push({
                  index,
                  success: false,
                  error: "No fields to update",
                });
                return;
              }

              // Update the record
              updateValues.push(id);
              const updateStmt = db.prepare(
                `UPDATE attendance SET ${updateFields.join(", ")} WHERE id = ?`
              );
              updateStmt.run(...updateValues);

              // Recalculate rendering hours and status
              const updatedRecord = db
                .prepare("SELECT * FROM attendance WHERE id = ?")
                .get(id);

              let additionalUpdates = [];
              let additionalValues = [];

              // Recalculate morning
              if (updatedRecord.morning_in && updatedRecord.morning_out) {
                const morningHours = calculateRenderingHours(
                  updatedRecord.morning_in,
                  updatedRecord.morning_out,
                  "morning"
                );
                const { isLate: morningLate, isUndertime: morningUndertime } =
                  getTimeStatus(
                    updatedRecord.morning_in,
                    updatedRecord.morning_out,
                    "morning"
                  );

                additionalUpdates.push(
                  "morning_rendering_hours = ?",
                  "late_morning = ?",
                  "undertime_morning = ?"
                );
                additionalValues.push(
                  morningHours,
                  morningLate ? 1 : 0,
                  morningUndertime ? 1 : 0
                );
              }

              // Recalculate afternoon
              if (updatedRecord.afternoon_in && updatedRecord.afternoon_out) {
                const afternoonHours = calculateRenderingHours(
                  updatedRecord.afternoon_in,
                  updatedRecord.afternoon_out,
                  "afternoon"
                );
                const {
                  isLate: afternoonLate,
                  isUndertime: afternoonUndertime,
                } = getTimeStatus(
                  updatedRecord.afternoon_in,
                  updatedRecord.afternoon_out,
                  "afternoon"
                );

                additionalUpdates.push(
                  "afternoon_rendering_hours = ?",
                  "late_afternoon = ?",
                  "undertime_afternoon = ?"
                );
                additionalValues.push(
                  afternoonHours,
                  afternoonLate ? 1 : 0,
                  afternoonUndertime ? 1 : 0
                );
              }

              // Recalculate overtime
              if (updatedRecord.overtime_start && updatedRecord.overtime_end) {
                const overtimeHours = calculateRenderingHours(
                  updatedRecord.overtime_start,
                  updatedRecord.overtime_end,
                  "overtime"
                );
                const { isLate: overtimeLate, isUndertime: overtimeUndertime } =
                  getTimeStatus(
                    updatedRecord.overtime_start,
                    updatedRecord.overtime_end,
                    "overtime"
                  );

                additionalUpdates.push(
                  "overtime_rendering_hours = ?",
                  "late_overtime = ?",
                  "undertime_overtime = ?"
                );
                additionalValues.push(
                  overtimeHours,
                  overtimeLate ? 1 : 0,
                  overtimeUndertime ? 1 : 0
                );
              }

              // Apply additional updates if any
              if (additionalUpdates.length > 0) {
                additionalValues.push(id);
                const additionalStmt = db.prepare(
                  `UPDATE attendance SET ${additionalUpdates.join(
                    ", "
                  )} WHERE id = ?`
                );
                additionalStmt.run(...additionalValues);
              }

              updatedCount++;
              results.push({ index, success: true, id: id });
            } catch (error) {
              results.push({ index, success: false, error: error.message });
            }
          });
        });

        transaction();

        res.json({
          success: true,
          message: `Successfully updated ${updatedCount} out of ${updates.length} records`,
          updatedCount: updatedCount,
          totalCount: updates.length,
          results: results,
        });
      } catch (error) {
        console.error("Bulk update error:", error);
        res.status(500).json({ success: false, message: error.message });
      }
    });
  }
}

// Helper function to get attendance list with improved error handling
function getAttendanceList(targetDate) {
  try {
    console.log(`getAttendanceList called with date: ${targetDate}`); // Debug log
    
    // Verify database connection
    if (!db) {
      throw new Error('Database connection not available');
    }

    const stmt = db.prepare(`
      SELECT 
        a.*,
        e.first_name,
        e.middle_name,
        e.last_name,
        e.position,
        e.department,
        e.profile_picture
      FROM attendance a
      LEFT JOIN employees e ON a.id_barcode = e.id_barcode
      WHERE a.date = ? AND a.status = 'active'
      ORDER BY 
        CASE 
          WHEN a.morning_in IS NOT NULL THEN a.morning_in
          WHEN a.afternoon_in IS NOT NULL THEN a.afternoon_in
          WHEN a.overtime_start IS NOT NULL THEN a.overtime_start
          ELSE a.created_at
        END DESC
    `);

    const attendanceList = stmt.all(targetDate);
    
    console.log(`Raw attendance records found: ${attendanceList.length}`); // Debug log
    
    if (attendanceList.length === 0) {
      console.log(`No attendance records found for date: ${targetDate}`);
      // Let's check if there are any records in the attendance table at all
      const checkStmt = db.prepare(`SELECT COUNT(*) as count FROM attendance WHERE status = 'active'`);
      const totalRecords = checkStmt.get();
      console.log(`Total active attendance records in database: ${totalRecords.count}`);
    }

    return attendanceList.map((record) => {
      const status = {
        morning_in: !!record.morning_in,
        morning_out: !!record.morning_out,
        afternoon_in: !!record.afternoon_in,
        afternoon_out: !!record.afternoon_out,
        overtime_start: !!record.overtime_start,
        overtime_end: !!record.overtime_end,
        late_morning: !!record.late_morning,
        late_afternoon: !!record.late_afternoon,
        undertime_morning: !!record.undertime_morning,
        undertime_afternoon: !!record.undertime_afternoon,
      };

      let currentStatus = "Not Started";
      if (status.overtime_start && !status.overtime_end) {
        currentStatus = "In Overtime";
      } else if (status.overtime_end) {
        currentStatus = "Completed";
      } else if (status.afternoon_in && !status.afternoon_out) {
        currentStatus = "In Afternoon Shift";
      } else if (status.afternoon_out) {
        currentStatus = "Afternoon Completed";
      } else if (status.morning_in && !status.morning_out) {
        currentStatus = "In Morning Shift";
      } else if (status.morning_out && !status.afternoon_in) {
        currentStatus = "Morning Completed";
      }

      return {
        ...record,
        status: status,
        currentStatus: currentStatus,
        fullName: `${record.first_name || ''} ${
          record.middle_name ? record.middle_name + " " : ""
        }${record.last_name || ''}`.trim(),
      };
    });
  } catch (error) {
    console.error('Error in getAttendanceList:', error);
    throw error;
  }
}

// Broadcast function for real-time updates with better error handling
function broadcastAttendanceUpdate(eventType, data) {
  try {
    if (io) {
      io.emit(eventType, {
        ...data,
        timestamp: new Date().toISOString(),
      });
    } else {
      console.warn('Socket.io instance not available for broadcasting');
    }
  } catch (error) {
    console.error('Error broadcasting attendance update:', error);
  }
}

// Broadcast attendance summary updates with better error handling
function broadcastAttendanceSummary() {
  try {
    if (!db) {
      console.warn('Database not available for broadcasting summary');
      return;
    }

    const today = new Date().toISOString().split('T')[0]; // Consistent with database format
    const stmt = db.prepare(`
      SELECT 
        COUNT(*) as total_attendance,
        COUNT(CASE WHEN morning_in IS NOT NULL THEN 1 END) as morning_in_count,
        COUNT(CASE WHEN morning_out IS NOT NULL THEN 1 END) as morning_out_count,
        COUNT(CASE WHEN afternoon_in IS NOT NULL THEN 1 END) as afternoon_in_count,
        COUNT(CASE WHEN afternoon_out IS NOT NULL THEN 1 END) as afternoon_out_count,
        COUNT(CASE WHEN overtime_start IS NOT NULL THEN 1 END) as overtime_count,
        COUNT(CASE WHEN late_morning = 1 THEN 1 END) as late_morning_count,
        COUNT(CASE WHEN late_afternoon = 1 THEN 1 END) as late_afternoon_count,
        COUNT(CASE WHEN undertime_morning = 1 THEN 1 END) as undertime_morning_count,
        COUNT(CASE WHEN undertime_afternoon = 1 THEN 1 END) as undertime_afternoon_count
      FROM attendance 
      WHERE date = ? AND status = 'active'
    `);

    const summary = stmt.get(today);

    broadcastAttendanceUpdate("attendanceSummaryUpdate", {
      summary,
      date: today,
    });
  } catch (error) {
    console.error("Error broadcasting attendance summary:", error);
  }
}

// Fixed function to ensure attendance record exists for the day with better error handling
function ensureAttendanceRecord(employeeData, date) {
  try {
    if (!db) {
      throw new Error('Database connection not available');
    }

    // Ensure consistent date format - match your database format
    const formattedDate = typeof date === 'string' ? date : new Date(date).toISOString().split('T')[0];
    
    console.log(`Ensuring attendance record for employee ${employeeData.id_barcode} on ${formattedDate}`);

    const checkStmt = db.prepare(`
      SELECT id FROM attendance 
      WHERE id_barcode = ? AND date = ?
    `);

    const existingRecord = checkStmt.get(employeeData.id_barcode, formattedDate);

    if (!existingRecord) {
      console.log(`Creating new attendance record for employee ${employeeData.id_barcode}`);
      
      const insertStmt = db.prepare(`
        INSERT INTO attendance (employee_uid, id_barcode, date, status, created_at)
        VALUES (?, ?, ?, 'active', CURRENT_TIMESTAMP)
      `);

      const result = insertStmt.run(
        employeeData.uid,
        employeeData.id_barcode,
        formattedDate
      );
      
      console.log(`Created attendance record with ID: ${result.lastInsertRowid}`);
      return result.lastInsertRowid;
    }

    console.log(`Found existing attendance record with ID: ${existingRecord.id}`);
    return existingRecord.id;
  } catch (error) {
    console.error('Error ensuring attendance record:', error);
    throw error;
  }
}

// Add a database health check function
function checkDatabaseHealth() {
  try {
    if (!db) {
      console.error('Database connection is null or undefined');
      return false;
    }
    
    // Test a simple query
    const result = db.prepare('SELECT 1 as test').get();
    console.log('Database health check passed:', result);
    return true;
  } catch (error) {
    console.error('Database health check failed:', error);
    return false;
  }
}

// Add initialization function to call on app restart
function initializeAttendanceSystem() {
  console.log('Initializing attendance system...');
  
  // Check database health
  if (!checkDatabaseHealth()) {
    console.error('Database health check failed during initialization');
    return false;
  }
  
  // Test attendance list retrieval
  try {
    const today = new Date().toISOString().split('T')[0]; // Match database format
    const testList = getAttendanceList(today);
    console.log(`Attendance system initialized. Found ${testList.length} records for today.`);
    return true;
  } catch (error) {
    console.error('Error during attendance system initialization:', error);
    return false;
  }
}

// Export functions if using modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    getAttendanceList,
    broadcastAttendanceUpdate,
    broadcastAttendanceSummary,
    ensureAttendanceRecord,
    checkDatabaseHealth,
    initializeAttendanceSystem
  };
}

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js"),
    },
    icon: path.join(__dirname, "../../public/icon.png"),
    titleBarStyle: "default",
    show: false,
  });

  if (isDev) {
    mainWindow.loadURL("http://localhost:3000");
    mainWindow.webContents.openDevTools();
  } else {
    // Fixed path - now points to the correct location
    mainWindow.loadFile(path.join(__dirname, "../../dist/index.html"));
  }

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  // Add error handling
  mainWindow.webContents.on(
    "did-fail-load",
    (event, errorCode, errorDescription) => {
      console.error("Failed to load:", errorCode, errorDescription);
    }
  );

  return mainWindow;
}

// App event handlers
app.whenReady().then(async () => {
  try {
    // Create database FIRST
    console.log("Initializing database...");
    createDatabase();
    console.log("Database initialized successfully");

    // Then setup API routes
    console.log("Setting up API routes...");
    setupAPIRoutes();
    console.log("API routes setup complete");

    // Start HTTP server with Socket.IO
    httpServer.listen(HTTP_PORT, () => {
      console.log(
        `Electron HTTP server with Socket.IO running on port ${HTTP_PORT}`
      );
    });

    // Create window
    createWindow();

    // Auto-sync on startup if server URL is configured
    const serverUrl = store.get("serverUrl");
    if (serverUrl) {
      try {
        console.log("Checking connectivity for auto-sync...");
        const connectivity = await checkConnectivity(serverUrl);
        if (connectivity.online) {
          console.log("Auto-syncing on startup...");
          await syncEmployeesFromServer(serverUrl);
          await syncAttendanceToServer(serverUrl);
          console.log("Auto-sync completed");

          // Broadcast startup sync completion
          broadcastAttendanceUpdate("startupSync", {
            message: "Auto-sync completed on startup",
            timestamp: new Date().toISOString(),
          });
        } else {
          console.log("Server offline, skipping auto-sync");
        }
      } catch (error) {
        console.log("Auto-sync failed:", error.message);
      }
    }

    // Start periodic real-time updates
    setInterval(() => {
      // Broadcast current time every minute
      io.emit("timeUpdate", {
        time: new Date().toISOString(),
        localTime: new Date().toLocaleTimeString(),
        date: new Date().toISOString().split("T")[0],
        timeOnly: getCurrentTime(),
      });
    }, 60000); // Every minute
  } catch (error) {
    console.error("Startup error:", error);
    // Show error dialog to user
    const { dialog } = require("electron");
    dialog.showErrorBox(
      "Startup Error",
      `Failed to initialize application: ${error.message}`
    );
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    if (db) {
      console.log("Closing database connection...");
      db.close();
    }
    app.quit();
  }
});

// Updated helper function for internal use - matches external server response format
async function checkConnectivity(serverUrl) {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 second timeout

    const response = await fetch(`${serverUrl}/api/health`, {
      method: "GET",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "Electron-Attendance-App",
      },
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      return {
        online: false,
        success: false,
        error: `HTTP ${response.status}`,
        status: response.status,
      };
    }

    const data = await response.json();
    // Check for external server's response format: {"status":"healthy","database":"connected",...}
    const isHealthy =
      data.status === "healthy" &&
      (data.database === "connected" || !data.database);

    return {
      online: isHealthy,
      success: isHealthy,
      status: response.status,
      serverStatus: data.status,
      databaseStatus: data.database,
    };
  } catch (error) {
    return {
      online: false,
      success: false,
      error: error.message,
      code: error.code || "UNKNOWN",
    };
  }
}

async function syncEmployeesFromServer(serverUrl) {
  try {
    console.log(
      `Fetching employee data from: ${serverUrl}/api/tables/emp_list/data`
    );

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000); // 30 second timeout for data sync

    const response = await fetch(`${serverUrl}/api/tables/emp_list/data`, {
      method: "GET",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "Electron-Attendance-App",
      },
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const result = await response.json();
    console.log("Raw employee data received:", result);

    // Handle different response formats
    let employees = [];
    if (result.data && Array.isArray(result.data)) {
      employees = result.data;
    } else if (result.success && result.data) {
      employees = Array.isArray(result.data) ? result.data : [result.data];
    } else if (Array.isArray(result)) {
      employees = result;
    } else {
      console.warn("Unexpected response format:", result);
      throw new Error("Invalid response format from server");
    }

    console.log(`Processing ${employees.length} employees for local database`);

    if (employees.length === 0) {
      return {
        success: true,
        count: 0,
        message: "No employees received from server",
      };
    }

    // Create the profiles root directory
    const profilesRootDir = path.join(process.cwd(), "profile");
    try {
      // Fixed: Use existsSync instead of fsSYnc.existsSync
      if (!existsSync(profilesRootDir)) {
        await fs.mkdir(profilesRootDir, { recursive: true });
        console.log("Created profiles directory at:", profilesRootDir);
      }
    } catch (error) {
      console.error("Error creating profiles directory:", error);
    }

    // Start transaction for better performance and data integrity
    const insertStmt = db.prepare(`
      INSERT OR REPLACE INTO employees (
        uid, last_name, first_name, middle_name, username, access_level,
        department, philhealth_number, age, birth_date, contact_number,
        email, civil_status, address, hire_date, position, status,
        salary, id_number, id_barcode, profile_picture, tin_number, sss_number,
        pagibig_number, work_hours_start, synced, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
    `);

    const transaction = db.transaction((employees) => {
      let insertedCount = 0;
      for (const emp of employees) {
        try {
          insertStmt.run(
            emp.uid || null,
            emp.last_name || "",
            emp.first_name || "",
            emp.middle_name || "",
            emp.username || "",
            emp.access_level || "",
            emp.department || "",
            emp.philhealth_number || "",
            emp.age || null,
            emp.birth_date || "",
            emp.contact_number || "",
            emp.email || "",
            emp.civil_status || "",
            emp.address || "",
            emp.hire_date || "",
            emp.position || "",
            emp.status || "Active",
            emp.salary || "",
            emp.id_number || "",
            emp.id_barcode || "",
            emp.profile_picture || "",
            emp.tin_number || "",
            emp.sss_number || "",
            emp.pagibig_number || "",
            emp.work_hours_start || "09:00:00"
          );
          insertedCount++;
        } catch (empError) {
          console.error(
            `Error inserting employee ${emp.first_name} ${emp.last_name}:`,
            empError
          );
        }
      }
      return insertedCount;
    });

    const insertedCount = transaction(employees);

    console.log(
      `Successfully synced ${insertedCount} of ${employees.length} employees`
    );

    // Now download profile images for each employee
    console.log("Starting profile image downloads...");

    let imageDownloadedCount = 0;
    let imageErrors = 0;

    const updateImagePathStmt = db.prepare(`
  UPDATE employees SET profile_picture = ? WHERE id_number = ?
`);

    // Process images in batches to avoid overwhelming the server
    const batchSize = 5;
    for (let i = 0; i < employees.length; i += batchSize) {
      const batch = employees.slice(i, i + batchSize);

      // Process each employee in the current batch
      const promises = batch.map(async (emp) => {
        const idNumber = emp.id_number;

        if (!idNumber) {
          console.log(
            `Skipping employee ${emp.first_name} ${emp.last_name} - no ID number`
          );
          return { success: false, reason: "no_id" };
        }

        try {
          // Create employee profile directory
          const employeeProfileDir = path.join(
            profilesRootDir,
            String(idNumber)
          );

          // Fixed: Use existsSync instead of fsSYnc.existsSync
          if (!existsSync(employeeProfileDir)) {
            await fs.mkdir(employeeProfileDir, { recursive: true });
          }

          // Download the profile image
          const imageResult = await downloadEmployeeImage(
            serverUrl,
            idNumber,
            employeeProfileDir
          );

          if (imageResult.success) {
            // Update database with image path
            const relativePath = path.join(
              "profile",
              String(idNumber),
              imageResult.fileName
            );
            updateImagePathStmt.run(relativePath, idNumber);

            console.log(
              `✓ Downloaded profile image for employee ${emp.first_name} ${emp.last_name} (${idNumber})`
            );
            return { success: true, employee: emp, path: relativePath };
          } else {
            console.log(
              `✗ Failed to download image for employee ${emp.first_name} ${emp.last_name} (${idNumber}): ${imageResult.error}`
            );
            return { success: false, employee: emp, error: imageResult.error };
          }
        } catch (error) {
          console.error(
            `Error processing profile image for employee ${emp.first_name} ${emp.last_name} (${idNumber}):`,
            error.message
          );
          return { success: false, employee: emp, error: error.message };
        }
      });

      // Wait for current batch to complete
      const results = await Promise.allSettled(promises);

      // Process results from this batch
      results.forEach((result) => {
        if (result.status === "fulfilled") {
          if (result.value.success) {
            imageDownloadedCount++;
          } else if (result.value.reason !== "no_id") {
            imageErrors++;
          }
        } else {
          imageErrors++;
          console.error("Promise rejected:", result.reason);
        }
      });

      // Add a small delay between batches to be nice to the server
      if (i + batchSize < employees.length) {
        await new Promise((resolve) => setTimeout(resolve, 1000)); // 1 second delay
      }
    }

    console.log(
      `Image download summary: ${imageDownloadedCount} successful, ${imageErrors} failed out of ${employees.length} employees`
    );

    return {
      success: true,
      count: insertedCount,
      total: employees.length,
      imageDownloads: {
        successful: imageDownloadedCount,
        failed: imageErrors,
        total: employees.length,
      },
      message: `Successfully synced ${insertedCount} employees with ${imageDownloadedCount} profile images`,
    };
  } catch (error) {
    console.error("Employee sync error:", error);
    throw new Error(`Failed to sync employee data: ${error.message}`);
  }
}

async function syncAttendanceToServer(serverUrl) {
  try {
    const unsyncedRecords = db
      .prepare(
        `
      SELECT * FROM attendance WHERE synced = 0
    `
      )
      .all();

    if (unsyncedRecords.length === 0) {
      return { success: true, count: 0 };
    }

    let syncedCount = 0;

    for (const record of unsyncedRecords) {
      try {
        const response = await fetch(`${serverUrl}/api/attendance/sync`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            employee_uid: record.employee_uid,
            id_barcode: record.id_barcode,
            morning_in: record.morning_in,
            morning_out: record.morning_out,
            afternoon_in: record.afternoon_in,
            afternoon_out: record.afternoon_out,
            break_start: record.break_start,
            break_end: record.break_end,
            overtime_start: record.overtime_start,
            overtime_end: record.overtime_end,
            date: record.date,
            status: record.status,
            undertime_morning: record.undertime_morning,
            undertime_afternoon: record.undertime_afternoon,
            late_morning: record.late_morning,
            late_afternoon: record.late_afternoon,
            created_at: record.created_at,
          }),
        });

        if (response.ok) {
          db.prepare("UPDATE attendance SET synced = 1 WHERE id = ?").run(
            record.id
          );
          syncedCount++;
        }
      } catch (error) {
        console.error(`Failed to sync record ${record.id}:`, error);
      }
    }

    // Broadcast sync completion if records were synced
    if (syncedCount > 0) {
      broadcastAttendanceUpdate("attendanceSync", {
        message: `Synced ${syncedCount} attendance records to server`,
        count: syncedCount,
      });
    }

    return { success: true, count: syncedCount };
  } catch (error) {
    throw error;
  }
}

// Periodic sync every 5 minutes when online
setInterval(async () => {
  const serverUrl = store.get("serverUrl");
  if (serverUrl && db) {
    try {
      const connectivity = await checkConnectivity(serverUrl);
      if (connectivity.online) {
        console.log("Periodic sync...");
        const result = await syncAttendanceToServer(serverUrl);
        if (result.count > 0) {
          console.log(
            `Periodic sync completed: ${result.count} records synced`
          );
        }
      }
    } catch (error) {
      console.log("Periodic sync failed:", error.message);
    }
  }
}, 5 * 60 * 1000); // 5 minutes
