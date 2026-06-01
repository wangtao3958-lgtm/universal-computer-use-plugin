// WorkBuddy Computer Use Helper
// Swift CLI tool for macOS GUI automation using Accessibility and Screen Capture APIs
// Compile with: swiftc WorkBuddyComputerUseHelper.swift -o WorkBuddyComputerUseHelper -framework Cocoa -framework ApplicationServices -framework CoreGraphics

import Foundation
import ApplicationServices
import CoreGraphics
import Cocoa

// MARK: - Request Structure

struct Request {
    let action: String
    let app: String?
    let elementIndex: String?
    let stateId: String?
    let value: String?
    let text: String?
    let key: String?
    
    init?(from json: [String: Any]) {
        guard let action = json["action"] as? String else { return nil }
        self.action = action
        self.app = json["app"] as? String
        self.elementIndex = json["element_index"] as? String
        self.stateId = json["state_id"] as? String
        self.value = json["value"] as? String
        self.text = json["text"] as? String
        self.key = json["key"] as? String
    }
}

// MARK: - ComputerUseHelper Class

class ComputerUseHelper {
    private var elementCache: [String: [Int: AXUIElement]] = [:]
    private var stateSequence: [String: Int] = [:]
    
    func handleRequest(_ json: [String: Any]) -> [String: Any] {
        guard let request = Request(from: json) else {
            return createErrorResponse(errorCode: "INVALID_REQUEST", message: "Missing or invalid action field")
        }
        
        switch request.action {
        case "list_apps":
            return handleListApps()
        case "get_app_state":
            return handleGetAppState(request)
        case "click":
            return handleClick(request)
        case "set_value":
            return handleSetValue(request)
        case "type_text":
            return handleTypeText(request)
        case "press_key":
            return handlePressKey(request)
        case "check_permissions":
            return handleCheckPermissions()
        default:
            return createErrorResponse(errorCode: "UNKNOWN_ACTION", message: "Unknown action: \(request.action)")
        }
    }
    
    // MARK: - list_apps
    
    private func handleListApps() -> [String: Any] {
        let workspace = NSWorkspace.shared
        let runningApps = workspace.runningApplications
        
        var apps: [[String: Any]] = []
        
        for app in runningApps {
            let windowsCount = getWindowCount(for: app.processIdentifier)
            
            let appInfo: [String: Any] = [
                "name": app.localizedName ?? "Unknown",
                "bundle_id": app.bundleIdentifier ?? "",
                "pid": Int(app.processIdentifier),
                "running": true,
                "frontmost": app.isActive,
                "windows": windowsCount
            ]
            apps.append(appInfo)
        }
        
        return createSuccessResponse(data: ["apps": apps])
    }
    
    // MARK: - get_app_state
    
    private func handleGetAppState(_ request: Request) -> [String: Any] {
        guard let appName = request.app else {
            return createErrorResponse(errorCode: "MISSING_PARAM", message: "Missing 'app' parameter")
        }
        
        guard let pid = findAppPID(byName: appName) else {
            return createErrorResponse(errorCode: "APP_NOT_FOUND", message: "App not found: \(appName)")
        }
        
        // Generate state ID
        let timestamp = getCurrentTimestamp()
        let seq = getNextSequence(for: appName)
        let stateId = "\(appName.lowercased().replacingOccurrences(of: " ", with: "-"))-\(timestamp)-\(String(format: "%03d", seq))"
        
        // Take screenshot
        let screenshotPath = takeScreenshot(appName: appName, pid: pid)
        
        // Get Accessibility tree
        let (elements, elementMap) = getAXTree(pid: pid)
        
        // Cache elements
        elementCache[stateId] = elementMap
        self.currentStateId = stateId
        
        // Build response data
        var data: [String: Any] = [
            "state_id": stateId,
            "elements": elements
        ]
        
        if let screenshotPath = screenshotPath {
            data["screenshot_path"] = screenshotPath
        }
        
        return createSuccessResponse(data: data, shouldRefreshState: true)
    }
    
    // MARK: - click
    
    private func handleClick(_ request: Request) -> [String: Any] {
        guard let stateId = request.stateId,
              let elementIndexStr = request.elementIndex,
              let elementIndex = Int(elementIndexStr) else {
            return createErrorResponse(errorCode: "MISSING_PARAM", message: "Missing 'state_id' or 'element_index' parameter")
        }
        
        guard let elementMap = elementCache[stateId],
              let element = elementMap[elementIndex] else {
            return createErrorResponse(errorCode: "ELEMENT_NOT_FOUND", message: "Element not found for index: \(elementIndex). State may be stale, please call get_app_state again.")
        }
        
        // Try AXPress first
        let pressResult = AXUIElementPerformAction(element, kAXPressAction as CFString)
        if pressResult == .success {
            return createSuccessResponse(data: ["clicked": true, "method": "axpress"])
        }
        
        // Fallback: use CGEvent to click at element center
        if let center = getElementCenter(element: element) {
            let source = CGEventSource(stateID: .hidSystemState)
            
            let downEvent = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: center, mouseButton: .left)
            let upEvent = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: center, mouseButton: .left)
            
            downEvent?.post(tap: .cghidEventTap)
            usleep(50000) // 50ms delay
            upEvent?.post(tap: .cghidEventTap)
            
            return createSuccessResponse(data: ["clicked": true, "method": "cgevent", "x": center.x, "y": center.y])
        }
        
        return createErrorResponse(errorCode: "CLICK_FAILED", message: "Failed to click element: unable to get element position")
    }
    
    // MARK: - set_value
    
    private func handleSetValue(_ request: Request) -> [String: Any] {
        guard let stateId = request.stateId,
              let elementIndexStr = request.elementIndex,
              let elementIndex = Int(elementIndexStr),
              let value = request.value else {
            return createErrorResponse(errorCode: "MISSING_PARAM", message: "Missing required parameters: state_id, element_index, value")
        }
        
        guard let elementMap = elementCache[stateId],
              let element = elementMap[elementIndex] else {
            return createErrorResponse(errorCode: "ELEMENT_NOT_FOUND", message: "Element not found for index: \(elementIndex)")
        }
        
        // Check if element is settable
        var settable: DarwinBoolean = false
        let settableResult = AXUIElementCopyAttributeValue(element, kAXSettableAttribute as CFString, &settable)
        
        if settableResult == .success && settable.boolValue {
            // Set the value
            let cfValue = value as CFString
            let result = AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, cfValue)
            
            if result == .success {
                return createSuccessResponse(data: ["set": true, "value": value])
            } else {
                return createErrorResponse(errorCode: "SET_FAILED", message: "Failed to set value: AX error \(result.rawValue)")
            }
        }
        
        return createErrorResponse(errorCode: "NOT_SETTABLE", message: "Element is not settable")
    }
    
    // MARK: - type_text
    
    private func handleTypeText(_ request: Request) -> [String: Any] {
        guard let text = request.text else {
            return createErrorResponse(errorCode: "MISSING_PARAM", message: "Missing 'text' parameter")
        }
        
        let source = CGEventSource(stateID: .hidSystemState)
        
        // Type each character
        for char in text {
            let utf16 = Array(String(char).utf16)
            let unicodeString = utf16.map { $0 as UniChar }
            
            let keyboardEvent = CGEvent(keyboardEventSource: source, virtualKey: 0, down: true)
            keyboardEvent?.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: unicodeString)
            keyboardEvent?.post(tap: .cghidEventTap)
            
            usleep(10000) // 10ms between characters
            
            let upEvent = CGEvent(keyboardEventSource: source, virtualKey: 0, down: false)
            upEvent?.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: unicodeString)
            upEvent?.post(tap: .cghidEventTap)
            
            usleep(5000) // 5ms between characters
        }
        
        return createSuccessResponse(data: ["typed": true, "length": text.count])
    }
    
    // MARK: - press_key
    
    private func handlePressKey(_ request: Request) -> [String: Any] {
        guard let keyCombo = request.key else {
            return createErrorResponse(errorCode: "MISSING_PARAM", message: "Missing 'key' parameter")
        }
        
        // Parse key combination (e.g., "super+a", "shift+cmd+s")
        let parts = keyCombo.lowercased().split(separator: "+")
        let keyPart = parts.last ?? ""
        let modifierParts = parts.dropLast()
        
        // Map key to keycode
        let keycode: UInt16 = mapKeyToKeycode(key: String(keyPart))
        
        // Map modifiers
        var flags: CGEventFlags = []
        for modifier in modifierParts {
            switch modifier {
            case "super", "cmd", "command":
                flags.insert(.maskCommand)
            case "shift":
                flags.insert(.maskShift)
            case "alt", "option":
                flags.insert(.maskAlternate)
            case "ctrl", "control":
                flags.insert(.maskControl)
            default:
                break
            }
        }
        
        let source = CGEventSource(stateID: .hidSystemState)
        
        // Key down
        if let downEvent = CGEvent(keyboardEventSource: source, virtualKey: keycode, down: true) {
            downEvent.flags = flags
            downEvent.post(tap: .cghidEventTap)
        }
        
        usleep(50000) // 50ms delay
        
        // Key up
        if let upEvent = CGEvent(keyboardEventSource: source, virtualKey: keycode, down: false) {
            upEvent.flags = flags
            upEvent.post(tap: .cghidEventTap)
        }
        
        return createSuccessResponse(data: ["pressed": true, "key": keyCombo])
    }
    
    // MARK: - check_permissions
    
    private func handleCheckPermissions() -> [String: Any] {
        let axPermission = checkAccessibilityPermission()
        let screenPermission = checkScreenRecordingPermission()
        
        return createSuccessResponse(data: [
            "accessibility": axPermission ? "granted" : "denied",
            "screen_recording": screenPermission ? "granted" : "denied"
        ])
    }
    
    // MARK: - Helper Methods
    
    private func findAppPID(byName appName: String) -> pid_t? {
        let workspace = NSWorkspace.shared
        let runningApps = workspace.runningApplications
        
        for app in runningApps {
            if let name = app.localizedName,
               name.lowercased().contains(appName.lowercased()) {
                return app.processIdentifier
            }
        }
        
        return nil
    }
    
    private func getWindowCount(for pid: pid_t) -> Int {
        let options: CGWindowListOption = [.optionOnScreenOnly]
        guard let windowList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            return 0
        }
        
        let appWindows = windowList.filter { window in
            if let windowPID = window[kCGWindowOwnerPID as String] as? Int32 {
                return windowPID == pid
            }
            return false
        }
        
        return appWindows.count
    }
    
    private var currentStateId: String?
    
    private func getAXTree(pid: pid_t) -> ([[String: Any]], [Int: AXUIElement]) {
        var elements: [[String: Any]] = []
        var elementMap: [Int: AXUIElement] = [:]
        var index = 1
        
        let appElement = AXUIElementCreateApplication(pid)
        _ = traverse(element: appElement, index: &index, elements: &elements, elementMap: &elementMap)
        
        return (elements, elementMap)
    }
    
    private func traverse(element: AXUIElement, index: inout Int, elements: inout [[String: Any]], elementMap: inout [Int: AXUIElement]) -> Int {
        var elementInfo: [String: Any] = [:]
        
        // Get role
        var role: AnyObject?
        let roleResult = AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &role)
        let roleStr = role as? String ?? "Unknown"
        elementInfo["role"] = roleStr
        
        // Get title
        var title: AnyObject?
        let titleResult = AXUIElementCopyAttributeValue(element, kAXTitleAttribute as CFString, &title)
        let titleStr = title as? String ?? ""
        elementInfo["title"] = titleStr
        
        // Get description
        var description: AnyObject?
        let descResult = AXUIElementCopyAttributeValue(element, kAXDescriptionAttribute as CFString, &description)
        if descResult == .success, let descStr = description as? String {
            elementInfo["description"] = descStr
        }
        
        // Get frame (position + size)
        if let frame = getElementFrame(element: element) {
            elementInfo["frame"] = [
                "x": frame.origin.x,
                "y": frame.origin.y,
                "width": frame.size.width,
                "height": frame.size.height
            ]
        }
        
        // Get value
        var value: AnyObject?
        let valueResult = AXUIElementCopyAttributeValue(element, kAXValueAttribute as CFString, &value)
        if valueResult == .success {
            if let strValue = value as? String {
                elementInfo["value"] = strValue
            } else if let numValue = value as? NSNumber {
                elementInfo["value"] = numValue
            }
        }
        
        // Get actions
        var actions: CFArray?
        let actionsResult = AXUIElementCopyActionNames(element, &actions)
        if actionsResult == .success, let actionNames = actions as? [String] {
            elementInfo["actions"] = actionNames
        } else {
            elementInfo["actions"] = []
        }
        
        // Store element with index
        elementInfo["element_index"] = index
        elementMap[index] = element
        elements.append(elementInfo)
        
        let currentIndex = index
        index += 1
        
        // Traverse children
        var children: AnyObject?
        let childrenResult = AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &children)
        
        if childrenResult == .success, let childArray = children as? [AXUIElement] {
            for child in childArray {
                _ = traverse(element: child, index: &index, elements: &elements, elementMap: &elementMap)
            }
        }
        
        return currentIndex
    }
    
    private func getElementFrame(element: AXUIElement) -> CGRect? {
        var positionValue: AnyObject?
        var sizeValue: AnyObject?
        
        let posResult = AXUIElementCopyAttributeValue(element, kAXPositionAttribute as CFString, &positionValue)
        let sizeResult = AXUIElementCopyAttributeValue(element, kAXSizeAttribute as CFString, &sizeValue)
        
        if posResult == .success && sizeResult == .success {
            if let posAXValue = positionValue as? AXValue,
               let sizeAXValue = sizeValue as? AXValue {
                var point = CGPoint.zero
                var size = CGSize.zero
                
                AXValueGetValue(posAXValue, .cgPoint, &point)
                AXValueGetValue(sizeAXValue, .cgSize, &size)
                
                return CGRect(origin: point, size: size)
            }
        }
        
        return nil
    }
    
    private func getElementCenter(element: AXUIElement) -> CGPoint? {
        guard let frame = getElementFrame(element: element) else {
            return nil
        }
        
        return CGPoint(x: frame.midX, y: frame.midY)
    }
    
    private func takeScreenshot(appName: String, pid: pid_t) -> String? {
        let timestamp = getCurrentTimestamp()
        let filename = "\(appName.lowercased().replacingOccurrences(of: " ", with: "-"))-\(timestamp).png"
        
        // Create directory if needed
        let outputDir = "/tmp/workbuddy-cua"
        if !FileManager.default.fileExists(atPath: outputDir) {
            do {
                try FileManager.default.createDirectory(atPath: outputDir, withIntermediateDirectories: true)
            } catch {
                return nil
            }
        }
        
        let outputPath = "\(outputDir)/\(filename)"
        
        // Get window list for this app
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let windowList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        
        // Find windows for this PID
        let appWindows = windowList.filter { window in
            if let windowPID = window[kCGWindowOwnerPID as String] as? Int32 {
                return windowPID == pid
            }
            return false
        }
        
        guard !appWindows.isEmpty else {
            return nil
        }
        
        // Get bounds of all windows
        var unionBounds = CGRect.null
        
        for window in appWindows {
            if let bounds = window[kCGWindowBounds as String] as? [String: CGFloat],
               let x = bounds["X"], let y = bounds["Y"],
               let width = bounds["Width"], let height = bounds["Height"] {
                let rect = CGRect(x: x, y: y, width: width, height: height)
                if unionBounds.isNull {
                    unionBounds = rect
                } else {
                    unionBounds = unionBounds.union(rect)
                }
            }
        }
        
        guard !unionBounds.isNull else {
            return nil
        }
        
        // Capture image
        let image = CGWindowListCreateImage(unionBounds, .optionOnScreenOnly, kCGNullWindowID, .bestResolution)
        
        if let image = image {
            let url = URL(fileURLWithPath: outputPath)
            if let destination = CGImageDestinationCreateWithURL(url as CFURL, kUTTypePNG, 1, nil) {
                CGImageDestinationAddImage(destination, image, nil)
                if CGImageDestinationFinalize(destination) {
                    return outputPath
                }
            }
        }
        
        return nil
    }
    
    private func getCurrentTimestamp() -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        return formatter.string(from: Date())
    }
    
    private func getNextSequence(for appName: String) -> Int {
        let key = appName.lowercased()
        let seq = (stateSequence[key] ?? 0) + 1
        stateSequence[key] = seq
        return seq
    }
    
    private func mapKeyToKeycode(key: String) -> UInt16 {
        switch key {
        case "a": return 0x00
        case "b": return 0x0B
        case "c": return 0x08
        case "d": return 0x02
        case "e": return 0x0E
        case "f": return 0x03
        case "g": return 0x05
        case "h": return 0x04
        case "i": return 0x22
        case "j": return 0x26
        case "k": return 0x28
        case "l": return 0x25
        case "m": return 0x2E
        case "n": return 0x2D
        case "o": return 0x1F
        case "p": return 0x23
        case "q": return 0x0C
        case "r": return 0x0F
        case "s": return 0x01
        case "t": return 0x11
        case "u": return 0x20
        case "v": return 0x09
        case "w": return 0x0D
        case "x": return 0x07
        case "y": return 0x10
        case "z": return 0x06
        case "0": return 0x1D
        case "1": return 0x12
        case "2": return 0x13
        case "3": return 0x14
        case "4": return 0x15
        case "5": return 0x17
        case "6": return 0x16
        case "7": return 0x1A
        case "8": return 0x1C
        case "9": return 0x19
        case "return", "enter": return 0x24
        case "tab": return 0x30
        case "space": return 0x31
        case "delete", "backspace": return 0x33
        case "escape": return 0x35
        case "right": return 0x7C
        case "left": return 0x7B
        case "down": return 0x7D
        case "up": return 0x7E
        default: return 0x31 // space as default
        }
    }
    
    private func checkAccessibilityPermission() -> Bool {
        return AXIsProcessTrusted()
    }
    
    private func checkScreenRecordingPermission() -> Bool {
        let options: CGWindowListOption = [.optionOnScreenOnly]
        if let _ = CGWindowListCopyWindowInfo(options, kCGNullWindowID) {
            return true
        }
        return false
    }
    
    // MARK: - Response Helpers
    
    private func createSuccessResponse(data: [String: Any], shouldRefreshState: Bool? = nil) -> [String: Any] {
        var response: [String: Any] = [
            "ok": true,
            "data": data
        ]
        
        if let shouldRefresh = shouldRefreshState {
            response["should_refresh_state"] = shouldRefresh
        }
        
        return response
    }
    
    private func createErrorResponse(errorCode: String, message: String, shouldRefreshState: Bool? = nil) -> [String: Any] {
        var response: [String: Any] = [
            "ok": false,
            "error_code": errorCode,
            "message": message
        ]
        
        if let shouldRefresh = shouldRefreshState {
            response["should_refresh_state"] = shouldRefresh
        }
        
        return response
    }
}

// MARK: - JSON Utilities

func parseJSON(from string: String) -> [String: Any]? {
    guard let data = string.data(using: .utf8) else {
        return nil
    }
    
    do {
        if let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] {
            return json
        }
    } catch {
        return nil
    }
    
    return nil
}

func serializeJSON(from object: [String: Any]) -> String? {
    do {
        let data = try JSONSerialization.data(withJSONObject: object, options: [])
        return String(data: data, encoding: .utf8)
    } catch {
        return nil
    }
}

// MARK: - Main Loop

let helper = ComputerUseHelper()

while let line = readLine() {
    if line.isEmpty {
        continue
    }
    
    if let request = parseJSON(from: line) {
        let response = helper.handleRequest(request)
        if let responseJSON = serializeJSON(from: response) {
            print(responseJSON)
            fflush(stdout)
        }
    } else {
        let errorResponse: [String: Any] = [
            "ok": false,
            "error_code": "INVALID_JSON",
            "message": "Failed to parse JSON request: \(line.prefix(100))"
        ]
        if let responseJSON = serializeJSON(from: errorResponse) {
            print(responseJSON)
            fflush(stdout)
        }
    }
}
