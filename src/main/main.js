import { app, BrowserWindow } from "electron"
import path from "path"
import { fileURLToPath } from "url"
import Database from "better-sqlite3"
import Store from "electron-store"
import fetch from "node-fetch"
import express from "express"
import cors from "cors"
import fs from "fs"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const isDev = process.env.NODE_ENV === "development"

// Initialize electron store for settings
const store = new Store()

// Database setup
let db

const httpApp = express()
const HTTP_PORT = 3001

// Middleware
httpApp.use(cors())
httpApp.use(express.json())

function createDatabase() {
  try {
    // Create localDatabase folder in the project root directory
    const projectRoot = path.join(__dirname, "../../") // Always go to project root
    const databaseDir = path.join(projectRoot, "localDatabase")
    
    // Ensure the localDatabase directory exists
    if (!fs.existsSync(databaseDir)) {
      fs.mkdirSync(databaseDir, { recursive: true })
      console.log("Created localDatabase directory at:", databaseDir)
    }

    const dbPath = path.join(databaseDir, "attendance.db")
    console.log("Creating database at:", dbPath)
    
    // Create database connection
    db = new Database(dbPath)
    
    // Enable foreign keys
    db.pragma('foreign_keys = ON')
    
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
    `

    // Execute table creation
    db.exec(createTables)
    
    // Test the database connection
    const testQuery = db.prepare("SELECT name FROM sqlite_master WHERE type='table'")
    const tables = testQuery.all()
    console.log("Database tables created:", tables.map(t => t.name))
    
    return true
  } catch (error) {
    console.error("Database creation error:", error)
    throw error
  }
}

// Helper function to get current time in HH:MM format
function getCurrentTime() {
  const now = new Date()
  return now.toTimeString().slice(0, 5) // Returns HH:MM
}

// Helper function to check if time is within allowed range
function isTimeInRange(currentTime, startTime, endTime) {
  return currentTime >= startTime && currentTime <= endTime
}

// Helper function to check if it's undertime
function isUndertime(clockOutTime, expectedEndTime) {
  return clockOutTime < expectedEndTime
}

function setupAPIRoutes() {
  // Add middleware to check database connection
  httpApp.use((req, res, next) => {
    if (!db) {
      return res.status(500).json({ 
        success: false, 
        message: "Database not initialized" 
      })
    }
    next()
  })

  // Health check endpoint
  httpApp.get("/api/health", (req, res) => {
    try {
      // Test database connection
      db.prepare("SELECT 1").get()
      res.json({ 
        status: "ok", 
        timestamp: new Date().toISOString(),
        database: "connected"
      })
    } catch (error) {
      res.status(500).json({ 
        status: "error", 
        timestamp: new Date().toISOString(),
        database: "disconnected",
        error: error.message
      })
    }
  })

  // Get employee by barcode (Fixed status filter)
  httpApp.get("/api/employee/:barcode", (req, res) => {
    try {
      const { barcode } = req.params
      const stmt = db.prepare('SELECT * FROM employees WHERE id_barcode = ? AND status = ?')
      const employee = stmt.get(barcode, "Active")

      if (employee) {
        res.json({ success: true, employee })
      } else {
        res.status(404).json({ success: false, message: "Employee not found" })
      }
    } catch (error) {
      console.error("Database error:", error)
      res.status(500).json({ success: false, message: error.message })
    }
  })

  // Morning Clock In (8:00 AM - 9:00 AM for on-time, after 9:00 AM is late until 12:00 PM)
  httpApp.post("/api/morning-clock-in", (req, res) => {
    try {
      const employeeData = req.body
      const today = new Date().toISOString().split("T")[0]
      const now = new Date().toISOString()
      const currentTime = getCurrentTime()

      // Check if it's past morning cutoff time (12:00 PM)
      if (currentTime > "12:00") {
        return res.status(400).json({ 
          success: false, 
          message: "Morning clock-in is not allowed after 12:00 PM" 
        })
      }

      // Check if already clocked in this morning
      const existing = db
        .prepare("SELECT * FROM attendance WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL")
        .get(employeeData.id_barcode, today)

      if (existing) {
        return res.status(400).json({ success: false, message: "Already clocked in this morning" })
      }

      // Determine if on-time, late, or undertime
      let isLate = false
      let isUndertime = false
      let message = ""

      if (currentTime >= "08:00" && currentTime <= "09:00") {
        // On-time clock in
        isLate = false
        message = "Clocked in on time for morning shift"
      } else if (currentTime > "09:00") {
        // Late clock in (after 9:00 AM but before 12:00 PM)
        isLate = true
        isUndertime = true // Also mark as undertime since they're clocking in late
        message = "Clocked in late for morning shift (marked as undertime)"
      } else {
        // Before 8:00 AM - still allow but not considered on-time
        message = "Clocked in early for morning shift"
      }

      const stmt = db.prepare(`
        INSERT INTO attendance (employee_uid, id_barcode, morning_in, date, late_morning, undertime_morning)
        VALUES (?, ?, ?, ?, ?, ?)
      `)

      const result = stmt.run(
        employeeData.uid, 
        employeeData.id_barcode, 
        now, 
        today, 
        isLate ? 1 : 0,
        isUndertime ? 1 : 0
      )
      
      res.json({ 
        success: true, 
        id: result.lastInsertRowid, 
        employee: employeeData,
        isLate: isLate,
        isUndertime: isUndertime,
        message: message
      })
    } catch (error) {
      console.error("Morning clock in error:", error)
      res.status(500).json({ success: false, message: error.message })
    }
  })

  // Morning Clock Out (until 12:00 PM)
  httpApp.post("/api/morning-clock-out", (req, res) => {
    try {
      const employeeData = req.body
      const today = new Date().toISOString().split("T")[0]
      const now = new Date().toISOString()
      const currentTime = getCurrentTime()

      // Check for undertime (leaving before 12:00 PM)
      const isUndertimeMorning = currentTime < "12:00"

      const stmt = db.prepare(`
        UPDATE attendance 
        SET morning_out = ?, undertime_morning = CASE 
          WHEN undertime_morning = 1 OR ? = 1 THEN 1 
          ELSE 0 
        END
        WHERE id_barcode = ? AND date = ? AND morning_in IS NOT NULL AND morning_out IS NULL
      `)

      const result = stmt.run(now, isUndertimeMorning ? 1 : 0, employeeData.id_barcode, today)

      if (result.changes === 0) {
        return res.status(400).json({ success: false, message: "No active morning clock-in found" })
      }

      res.json({ 
        success: true, 
        employee: employeeData,
        isUndertime: isUndertimeMorning,
        message: isUndertimeMorning ? "Clocked out early (undertime)" : "Clocked out on time"
      })
    } catch (error) {
      console.error("Morning clock out error:", error)
      res.status(500).json({ success: false, message: error.message })
    }
  })

  // Afternoon Clock In (1:00 PM - 2:00 PM for on-time, after 2:00 PM is late until 5:00 PM)
  httpApp.post("/api/afternoon-clock-in", (req, res) => {
    try {
      const employeeData = req.body
      const today = new Date().toISOString().split("T")[0]
      const now = new Date().toISOString()
      const currentTime = getCurrentTime()

      // Check if it's past afternoon cutoff time (5:00 PM)
      if (currentTime > "17:00") {
        return res.status(400).json({ 
          success: false, 
          message: "Afternoon clock-in is not allowed after 5:00 PM" 
        })
      }

      // Check if already clocked in this afternoon
      const existing = db
        .prepare("SELECT * FROM attendance WHERE id_barcode = ? AND date = ? AND afternoon_in IS NOT NULL")
        .get(employeeData.id_barcode, today)

      if (existing) {
        return res.status(400).json({ success: false, message: "Already clocked in this afternoon" })
      }

      // Determine if on-time, late, or undertime
      let isLate = false
      let isUndertime = false
      let message = ""

      if (currentTime >= "13:00" && currentTime <= "14:00") {
        // On-time clock in
        isLate = false
        message = "Clocked in on time for afternoon shift"
      } else if (currentTime > "14:00") {
        // Late clock in (after 2:00 PM but before 5:00 PM)
        isLate = true
        isUndertime = true // Also mark as undertime since they're clocking in late
        message = "Clocked in late for afternoon shift (marked as undertime)"
      } else {
        // Before 1:00 PM - still allow but not considered on-time
        message = "Clocked in early for afternoon shift"
      }

      // Use transaction to handle multiple operations safely
      const transaction = db.transaction(() => {
        // First ensure record exists
        const insertStmt = db.prepare(`
          INSERT OR IGNORE INTO attendance (employee_uid, id_barcode, date) 
          VALUES (?, ?, ?)
        `)
        insertStmt.run(employeeData.uid, employeeData.id_barcode, today)

        // Then update with afternoon clock-in
        const updateStmt = db.prepare(`
          UPDATE attendance 
          SET afternoon_in = ?, late_afternoon = ?, undertime_afternoon = ?
          WHERE id_barcode = ? AND date = ?
        `)
        const result = updateStmt.run(
          now, 
          isLate ? 1 : 0, 
          isUndertime ? 1 : 0,
          employeeData.id_barcode, 
          today
        )
        
        return result
      })

      const result = transaction()

      if (result.changes === 0) {
        return res.status(400).json({ success: false, message: "Failed to record attendance" })
      }

      res.json({ 
        success: true, 
        employee: employeeData,
        isLate: isLate,
        isUndertime: isUndertime,
        message: message
      })
    } catch (error) {
      console.error("Afternoon clock in error:", error)
      res.status(500).json({ success: false, message: error.message })
    }
  })

  // Afternoon Clock Out (until 5:00 PM)
  httpApp.post("/api/afternoon-clock-out", (req, res) => {
    try {
      const employeeData = req.body
      const today = new Date().toISOString().split("T")[0]
      const now = new Date().toISOString()
      const currentTime = getCurrentTime()

      // Check for undertime (leaving before 5:00 PM)
      const isUndertimeAfternoon = currentTime < "17:00"

      const stmt = db.prepare(`
        UPDATE attendance 
        SET afternoon_out = ?, undertime_afternoon = CASE 
          WHEN undertime_afternoon = 1 OR ? = 1 THEN 1 
          ELSE 0 
        END
        WHERE id_barcode = ? AND date = ? AND afternoon_in IS NOT NULL AND afternoon_out IS NULL
      `)

      const result = stmt.run(now, isUndertimeAfternoon ? 1 : 0, employeeData.id_barcode, today)

      if (result.changes === 0) {
        return res.status(400).json({ success: false, message: "No active afternoon clock-in found" })
      }

      res.json({ 
        success: true, 
        employee: employeeData,
        isUndertime: isUndertimeAfternoon,
        message: isUndertimeAfternoon ? "Clocked out early (undertime)" : "Clocked out on time"
      })
    } catch (error) {
      console.error("Afternoon clock out error:", error)
      res.status(500).json({ success: false, message: error.message })
    }
  })

  // Overtime Clock In (starts at 5:05 PM)
  httpApp.post("/api/overtime-clock-in", (req, res) => {
    try {
      const employeeData = req.body
      const today = new Date().toISOString().split("T")[0]
      const now = new Date().toISOString()
      const currentTime = getCurrentTime()

      // Check if it's before 5:05 PM
      if (currentTime < "17:05") {
        return res.status(400).json({ 
          success: false, 
          message: "Overtime clock-in is only allowed starting from 5:05 PM" 
        })
      }

      // Check if afternoon shift is completed
      const attendanceCheck = db.prepare(`
        SELECT * FROM attendance 
        WHERE id_barcode = ? AND date = ? AND afternoon_out IS NOT NULL
      `).get(employeeData.id_barcode, today)

      if (!attendanceCheck) {
        return res.status(400).json({ 
          success: false, 
          message: "Must complete afternoon shift before starting overtime" 
        })
      }

      // Check if overtime already started
      if (attendanceCheck.overtime_start) {
        return res.status(400).json({ 
          success: false, 
          message: "Overtime already started for today" 
        })
      }

      const stmt = db.prepare(`
        UPDATE attendance 
        SET overtime_start = ? 
        WHERE id_barcode = ? AND date = ? AND afternoon_out IS NOT NULL AND overtime_start IS NULL
      `)

      const result = stmt.run(now, employeeData.id_barcode, today)

      if (result.changes === 0) {
        return res.status(400).json({ 
          success: false, 
          message: "Failed to start overtime. Ensure afternoon shift is completed." 
        })
      }

      res.json({ 
        success: true, 
        employee: employeeData,
        message: "Overtime started successfully"
      })
    } catch (error) {
      console.error("Overtime clock in error:", error)
      res.status(500).json({ success: false, message: error.message })
    }
  })

  // Overtime Clock Out
  httpApp.post("/api/overtime-clock-out", (req, res) => {
    try {
      const employeeData = req.body
      const today = new Date().toISOString().split("T")[0]
      const now = new Date().toISOString()

      const stmt = db.prepare(`
        UPDATE attendance 
        SET overtime_end = ? 
        WHERE id_barcode = ? AND date = ? AND overtime_start IS NOT NULL AND overtime_end IS NULL
      `)

      const result = stmt.run(now, employeeData.id_barcode, today)

      if (result.changes === 0) {
        return res.status(400).json({ 
          success: false, 
          message: "No active overtime found or overtime already ended" 
        })
      }

      res.json({ 
        success: true, 
        employee: employeeData,
        message: "Overtime ended successfully"
      })
    } catch (error) {
      console.error("Overtime clock out error:", error)
      res.status(500).json({ success: false, message: error.message })
    }
  })

  // Get current attendance status for an employee (Updated logic)
  httpApp.get("/api/attendance-status/:barcode", (req, res) => {
    try {
      const { barcode } = req.params
      const today = new Date().toISOString().split("T")[0]
      const currentTime = getCurrentTime()

      const stmt = db.prepare(`
        SELECT * FROM attendance 
        WHERE id_barcode = ? AND date = ?
      `)
      const attendance = stmt.get(barcode, today)

      if (!attendance) {
        // Determine what action is available based on current time
        let nextAction = null
        let canClockIn = false

        if (currentTime <= "12:00") {
          nextAction = "morning_in"
          canClockIn = true
        } else if (currentTime <= "17:00") {
          nextAction = "afternoon_in"
          canClockIn = true
        } else if (currentTime >= "17:05") {
          nextAction = "overtime_in"
          canClockIn = true
        }

        return res.json({
          success: true,
          status: {
            morning_in: false,
            morning_out: false,
            afternoon_in: false,
            afternoon_out: false,
            overtime_start: false,
            overtime_end: false,
            canClockIn: canClockIn,
            nextAction: nextAction
          }
        })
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
        undertime_afternoon: !!attendance.undertime_afternoon
      }

      // Determine next available action
      let nextAction = null
      let canClockIn = false

      if (!status.morning_in && currentTime <= "12:00") {
        nextAction = "morning_in"
        canClockIn = true
      } else if (status.morning_in && !status.morning_out && currentTime <= "12:00") {
        nextAction = "morning_out"
        canClockIn = true
      } else if (!status.afternoon_in && currentTime > "12:00" && currentTime <= "17:00") {
        nextAction = "afternoon_in"
        canClockIn = true
      } else if (status.afternoon_in && !status.afternoon_out && currentTime <= "17:00") {
        nextAction = "afternoon_out"
        canClockIn = true
      } else if (!status.overtime_start && status.afternoon_out && currentTime >= "17:05") {
        nextAction = "overtime_in"
        canClockIn = true
      } else if (status.overtime_start && !status.overtime_end) {
        nextAction = "overtime_out"
        canClockIn = true
      }

      status.nextAction = nextAction
      status.canClockIn = canClockIn

      res.json({ success: true, status, attendance })
    } catch (error) {
      console.error("Attendance status error:", error)
      res.status(500).json({ success: false, message: error.message })
    }
  })

  // Get employee count (Fixed query)
  httpApp.get("/api/employee-count", (req, res) => {
    try {
      const result = db.prepare('SELECT COUNT(*) as count FROM employees WHERE status = ?').get("Active")
      res.json({ count: result.count })
    } catch (error) {
      console.error("Database error:", error)
      res.status(500).json({ count: 0, error: error.message })
    }
  })

  // Get current time
  httpApp.get("/api/current-time", (req, res) => {
    const now = new Date()
    res.json({ 
      time: now.toISOString(),
      localTime: now.toLocaleTimeString(),
      date: now.toISOString().split("T")[0],
      timeOnly: getCurrentTime()
    })
  })

  // Settings endpoints
  httpApp.get("/api/settings", (req, res) => {
    const settings = {
      serverUrl: store.get("serverUrl", ""),
      lastSync: store.get("lastSync", null),
    }
    res.json(settings)
  })

  httpApp.post("/api/settings", (req, res) => {
    const { serverUrl } = req.body
    store.set("serverUrl", serverUrl)
    res.json({ success: true })
  })

  // Sync endpoints
  httpApp.post("/api/sync-employees", async (req, res) => {
    try {
      const { serverUrl } = req.body
      const result = await syncEmployeesFromServer(serverUrl)
      res.json(result)
    } catch (error) {
      console.error("Sync error:", error)
      res.status(500).json({ success: false, message: error.message })
    }
  })

  // Test connection endpoint (unchanged)
  httpApp.post("/api/test-connection", async (req, res) => {
    try {
      const { serverUrl, syncData = false } = req.body
      
      if (!serverUrl) {
        return res.status(400).json({ 
          online: false, 
          success: false, 
          error: "Server URL is required" 
        })
      }
      
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 10000)

      const response = await fetch(`${serverUrl}/api/tables/emp_list/data`, {
        method: "GET",
        signal: controller.signal,
        headers: {
              "Content-Type": "application/json",
        },
      })

      clearTimeout(timeoutId)

      if (!response.ok) {
        return res.json({ 
          online: false, 
          success: false, 
          error: `Server responded with status: ${response.status} ${response.statusText}`,
          status: response.status 
        })
      }

      const data = await response.json()
      console.log('Server response:', data)

      const isHealthy = (
        data.status === "OK" ||
        data.status === "healthy" ||
        data.status === "success" ||
        Array.isArray(data) ||
        (data.data && Array.isArray(data.data)) ||
        (data.success === true)
      )
      
      if (!isHealthy) {
        return res.json({ 
          online: false, 
          success: false, 
          message: "Server response indicates unhealthy state",
          serverStatus: data.status || 'unknown',
          databaseStatus: data.database || 'unknown',
          warning: data.database && data.database !== "connected" ? "Database is not connected" : null,
          serverData: data
        })
      }

      let syncResult = null
      let employeeCount = 0

      if (syncData !== false) {
        try {
          console.log('Connection successful, attempting to sync employee data...')
          syncResult = await syncEmployeesFromServer(serverUrl)
          
          if (syncResult.success) {
            employeeCount = syncResult.count
            console.log(`Successfully synced ${employeeCount} employees`)
            store.set("lastSync", new Date().toISOString())
          }
        } catch (syncError) {
          console.error('Employee sync failed:', syncError)
          syncResult = { 
            success: false, 
            error: syncError.message,
            count: 0 
          }
        }
      }

      try {
        const countResult = db.prepare('SELECT COUNT(*) as count FROM employees WHERE status = ?').get("Active")
        employeeCount = countResult.count
      } catch (dbError) {
        console.error('Error getting employee count:', dbError)
      }

      const response_data = {
        online: true, 
        success: true, 
        message: syncResult && syncResult.success 
          ? `Connection successful - Synced ${syncResult.count} employees to local database`
          : "Connection successful - Server is accessible",
        serverStatus: data.status,
        databaseStatus: data.database || 'connected',
        environment: data.environment,
        timestamp: data.timestamp,
        serverData: data,
        employeeCount: employeeCount,
        lastSync: store.get("lastSync", null)
      }

      if (syncResult) {
        response_data.sync = {
          success: syncResult.success,
          syncedCount: syncResult.count || 0,
          error: syncResult.error || null
        }
      }

      res.json(response_data)

    } catch (error) {
      console.error("Connection test error:", error)
      
      let errorMessage = error.message
      if (error.name === 'AbortError') {
        errorMessage = "Connection timeout - server did not respond within 10 seconds"
      } else if (error.code === 'ECONNREFUSED') {
        errorMessage = "Connection refused - server is not running or URL is incorrect"
      } else if (error.code === 'ENOTFOUND') {
        errorMessage = "Server not found - check the URL"
      } else if (error.code === 'ECONNRESET') {
        errorMessage = "Connection reset by server"
      } else if (error.code === 'ETIMEDOUT') {
        errorMessage = "Connection timed out"
      }

      res.json({ 
        online: false, 
        success: false, 
        error: errorMessage,
        code: error.code || 'UNKNOWN'
      })
    }
  })

  //attendance list
  // Get today's attendance list with employee details
httpApp.get("/api/attendance-list", (req, res) => {
  try {
    const { date } = req.query
    const targetDate = date || new Date().toISOString().split("T")[0]
    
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
    `)
    
    const attendanceList = stmt.all(targetDate)
    
    // Add computed status for each record
    const enrichedList = attendanceList.map(record => {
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
        undertime_afternoon: !!record.undertime_afternoon
      }
      
      // Determine current status
      let currentStatus = "Not Started"
      if (status.overtime_start && !status.overtime_end) {
        currentStatus = "In Overtime"
      } else if (status.overtime_end) {
        currentStatus = "Completed"
      } else if (status.afternoon_in && !status.afternoon_out) {
        currentStatus = "In Afternoon Shift"
      } else if (status.afternoon_out) {
        currentStatus = "Afternoon Completed"
      } else if (status.morning_in && !status.morning_out) {
        currentStatus = "In Morning Shift"
      } else if (status.morning_out && !status.afternoon_in) {
        currentStatus = "Morning Completed"
      }
      
      return {
        ...record,
        status: status,
        currentStatus: currentStatus,
        fullName: `${record.first_name} ${record.middle_name ? record.middle_name + ' ' : ''}${record.last_name}`.trim()
      }
    })
    
    res.json({ 
      success: true, 
      attendance: enrichedList,
      date: targetDate,
      count: enrichedList.length
    })
  } catch (error) {
    console.error("Attendance list error:", error)
    res.status(500).json({ success: false, message: error.message })
  }
})

// Get attendance summary for today
httpApp.get("/api/attendance-summary", (req, res) => {
  try {
    const today = new Date().toISOString().split("T")[0]
    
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
    `)
    
    const summary = stmt.get(today)
    
    res.json({ 
      success: true, 
      summary: summary,
      date: today
    })
  } catch (error) {
    console.error("Attendance summary error:", error)
    res.status(500).json({ success: false, message: error.message })
  }
})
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
  })

  if (isDev) {
    mainWindow.loadURL("http://localhost:3000")
    mainWindow.webContents.openDevTools()
  } else {
    // Fixed path - now points to the correct location
    mainWindow.loadFile(path.join(__dirname, "../../dist/index.html"))
  }

  mainWindow.once("ready-to-show", () => {
    mainWindow.show()
  })

  // Add error handling
  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
    console.error('Failed to load:', errorCode, errorDescription)
  })

  return mainWindow
}

// App event handlers
app.whenReady().then(async () => {
  try {
    // Create database FIRST
    console.log("Initializing database...")
    createDatabase()
    console.log("Database initialized successfully")
    
    // Then setup API routes
    console.log("Setting up API routes...")
    setupAPIRoutes()
    console.log("API routes setup complete")

    // Start HTTP server
    httpApp.listen(HTTP_PORT, () => {
      console.log(`Electron HTTP server running on port ${HTTP_PORT}`)
    })

    // Create window
    createWindow()

    // Auto-sync on startup if server URL is configured
    const serverUrl = store.get("serverUrl")
    if (serverUrl) {
      try {
        console.log("Checking connectivity for auto-sync...")
        const connectivity = await checkConnectivity(serverUrl)
        if (connectivity.online) {
          console.log("Auto-syncing on startup...")
          await syncEmployeesFromServer(serverUrl)
          await syncAttendanceToServer(serverUrl)
          console.log("Auto-sync completed")
        } else {
          console.log("Server offline, skipping auto-sync")
        }
      } catch (error) {
        console.log("Auto-sync failed:", error.message)
      }
    }

  } catch (error) {
    console.error("Startup error:", error)
    // Show error dialog to user
    const { dialog } = require('electron')
    dialog.showErrorBox('Startup Error', `Failed to initialize application: ${error.message}`)
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    if (db) {
      console.log("Closing database connection...")
      db.close()
    }
    app.quit()
  }
})

// Updated helper function for internal use - matches external server response format
async function checkConnectivity(serverUrl) {
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 10000) // 10 second timeout

    const response = await fetch(`${serverUrl}/api/health`, {
      method: "GET",
      signal: controller.signal,
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Electron-Attendance-App'
      }
    })

    clearTimeout(timeoutId)

    if (!response.ok) {
      return { 
        online: false, 
        success: false, 
        error: `HTTP ${response.status}`,
        status: response.status 
      }
    }

    const data = await response.json()
    // Check for external server's response format: {"status":"healthy","database":"connected",...}
    const isHealthy = data.status === "healthy" && 
                     (data.database === "connected" || !data.database)
    
    return { 
      online: isHealthy, 
      success: isHealthy, 
      status: response.status,
      serverStatus: data.status,
      databaseStatus: data.database
    }
  } catch (error) {
    return { 
      online: false, 
      success: false, 
      error: error.message,
      code: error.code || 'UNKNOWN'
    }
  }
}

async function syncEmployeesFromServer(serverUrl) {
  try {
    console.log(`Fetching employee data from: ${serverUrl}/api/tables/emp_list/data`)
    
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 30000) // 30 second timeout for data sync

    const response = await fetch(`${serverUrl}/api/tables/emp_list/data`, {
      method: "GET",
      signal: controller.signal,
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Electron-Attendance-App'
      }
    })

    clearTimeout(timeoutId)

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`)
    }

    const result = await response.json()
    console.log('Raw employee data received:', result)

    // Handle different response formats
    let employees = []
    if (result.data && Array.isArray(result.data)) {
      employees = result.data
    } else if (result.success && result.data) {
      employees = Array.isArray(result.data) ? result.data : [result.data]
    } else if (Array.isArray(result)) {
      employees = result
    } else {
      console.warn('Unexpected response format:', result)
      throw new Error('Invalid response format from server')
    }

    console.log(`Processing ${employees.length} employees for local database`)

    if (employees.length === 0) {
      return { success: true, count: 0, message: "No employees received from server" }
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
    `)

    const transaction = db.transaction((employees) => {
      let insertedCount = 0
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
          )
          insertedCount++
        } catch (empError) {
          console.error(`Error inserting employee ${emp.first_name} ${emp.last_name}:`, empError)
        }
      }
      return insertedCount
    })

    const insertedCount = transaction(employees)
    
    console.log(`Successfully synced ${insertedCount} of ${employees.length} employees`)

    return { 
      success: true, 
      count: insertedCount,
      total: employees.length,
      message: `Successfully synced ${insertedCount} employees`
    }

  } catch (error) {
    console.error('Employee sync error:', error)
    throw new Error(`Failed to sync employee data: ${error.message}`)
  }
}

async function syncAttendanceToServer(serverUrl) {
  try {
    const unsyncedRecords = db
      .prepare(`
      SELECT * FROM attendance WHERE synced = 0
    `)
      .all()

    if (unsyncedRecords.length === 0) {
      return { success: true, count: 0 }
    }

    let syncedCount = 0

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
        })

        if (response.ok) {
          db.prepare("UPDATE attendance SET synced = 1 WHERE id = ?").run(record.id)
          syncedCount++
        }
      } catch (error) {
        console.error(`Failed to sync record ${record.id}:`, error)
      }
    }

    return { success: true, count: syncedCount }
  } catch (error) {
    throw error
  }
}

// Periodic sync every 5 minutes when online
setInterval(
  async () => {
    const serverUrl = store.get("serverUrl")
    if (serverUrl && db) {
      try {
        const connectivity = await checkConnectivity(serverUrl)
        if (connectivity.online) {
          console.log("Periodic sync...")
          await syncAttendanceToServer(serverUrl)
        }
      } catch (error) {
        console.log("Periodic sync failed:", error.message)
      }
    }
  },
  5 * 60 * 1000,
) // 5 minutes