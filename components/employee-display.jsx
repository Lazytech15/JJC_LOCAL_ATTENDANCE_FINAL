import { Card, CardContent, CardHeader, CardTitle } from "./ui/card"
import { Badge } from "./ui/badge"
import { User, Clock, Building, MapPin } from "lucide-react"

export default function EmployeeDisplay({ employee, action, currentTime }) {
  const formatTime = (date) => {
    return date.toLocaleTimeString("en-US", {
      hour12: true,
      hour: "2-digit",
      minute: "2-digit",
    })
  }

  const getActionColor = (action) => {
    switch (action.toLowerCase()) {
      case "time in":
        return "bg-green-500"
      case "time out":
        return "bg-blue-500"
      case "overtime in":
        return "bg-orange-500"
      case "overtime out":
        return "bg-purple-500"
      default:
        return "bg-gray-500"
    }
  }

  return (
    <Card className="bg-white/90 backdrop-blur-sm border-2 border-green-200 shadow-lg">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-lg font-semibold text-green-800">Attendance Recorded</CardTitle>
          <Badge className={`${getActionColor(action)} text-white px-3 py-1`}>{action}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Employee Info */}
        <div className="flex items-start gap-4">
          <div className="p-3 bg-blue-100 rounded-full">
            <User className="w-8 h-8 text-blue-600" />
          </div>
          <div className="flex-1 space-y-2">
            <h3 className="text-xl font-semibold text-gray-900">
              {employee.first_name} {employee.middle_name ? employee.middle_name + " " : ""}
              {employee.last_name}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm text-gray-600">
              <div className="flex items-center gap-2">
                <Building className="w-4 h-4" />
                <span>{employee.position}</span>
              </div>
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4" />
                <span>{employee.department}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Time Info */}
        <div className="bg-gray-50 rounded-lg p-4">
          <div className="flex items-center justify-center gap-2 text-gray-700">
            <Clock className="w-5 h-5" />
            <span className="text-lg font-mono font-semibold">{formatTime(currentTime)}</span>
          </div>
        </div>

        {/* Success Message */}
        <div className="text-center">
          <p className="text-green-700 font-medium">✓ {action} recorded successfully</p>
        </div>
      </CardContent>
    </Card>
  )
}
