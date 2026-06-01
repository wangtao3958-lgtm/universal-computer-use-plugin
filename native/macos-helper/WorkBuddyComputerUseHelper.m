//
//  WorkBuddyComputerUseHelper.m
//  Objective-C implementation to avoid Swift module conflicts
//

#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CoreGraphics/CoreGraphics.h>
#import <unistd.h>   // for write(), getline(), fileno()
#import <errno.h>    // for errno, strerror()

// MARK: - Helper Function Declarations
NSMutableArray* traverseAXElement(AXUIElementRef element, int* index);
void traverseAXElementRecursive(AXUIElementRef element, NSMutableArray* elements, int* index);
AXUIElementRef findElementByIndex(AXUIElementRef element, int targetIndex, int* currentIndex);
NSString* getCurrentTimestamp(void);
UInt16 mapKeyToKeycode(NSString* key);
NSString* captureScreenshot(pid_t pid);

// MARK: - Action Handler Declarations
NSDictionary* handleListApps(void);
NSDictionary* handleGetAppState(NSDictionary* request);
NSDictionary* handleScreenshot(NSDictionary* request);
NSDictionary* handleClick(NSDictionary* request);
NSDictionary* handleSetValue(NSDictionary* request);
NSDictionary* handleTypeText(NSDictionary* request);
NSDictionary* handlePressKey(NSDictionary* request);
NSDictionary* handleCheckPermissions(void);
NSDictionary* handlePasteText(NSDictionary* request);
NSDictionary* handleScroll(NSDictionary* request);

// MARK: - Main

int main(int argc, const char* argv[]) {
    setbuf(stderr, NULL);
    setbuf(stdout, NULL);
    
    @autoreleasepool {
        fprintf(stderr, "[Helper] Process started, pid=%d\n", (int)getpid());
        
        // Output ready event BEFORE accepting any requests
        NSDictionary* readyEvent = @{
            @"event": @"ready",
            @"version": @"0.1.0",
            @"capabilities": @[@"list_apps", @"get_app_state", @"click", @"set_value", @"type_text", @"press_key", @"scroll", @"screenshot", @"paste_text", @"check_permissions"]
        };
        NSData* readyData = [NSJSONSerialization dataWithJSONObject:readyEvent options:0 error:nil];
        write(STDOUT_FILENO, [readyData bytes], [readyData length]);
        write(STDOUT_FILENO, "\n", 1);
        fprintf(stderr, "[Helper] Ready event sent, entering main loop...\n");
        
        // Use getline() for blocking line reads from stdin (pipe from Node.js)
        FILE* fin = stdin;
        char* lineptr = NULL;
        size_t bufsize = 0;
        ssize_t linelen;
        
        while ((linelen = getline(&lineptr, &bufsize, fin)) != -1) {
            // Remove trailing newline / carriage return
            if (linelen > 0) {
                while (linelen > 0 && (lineptr[linelen-1] == '\n' || lineptr[linelen-1] == '\r')) {
                    lineptr[--linelen] = '\0';
                }
            }
            
            if (linelen == 0) {
                if (lineptr) free(lineptr);
                lineptr = NULL;
                bufsize = 0;
                continue;
            }
            
            NSString* line = [[NSString alloc] initWithBytes:lineptr length:linelen encoding:NSUTF8StringEncoding];
            
            if (!line) {
                fprintf(stderr, "[Helper] Failed to decode line as UTF-8 (%zd bytes)\n", linelen);
                if (lineptr) free(lineptr);
                lineptr = NULL;
                bufsize = 0;
                continue;
            }
            
            // Parse JSON
            NSData* jsonData = [line dataUsingEncoding:NSUTF8StringEncoding];
            NSError* error = nil;
            NSDictionary* request = [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:&error];
            
            if (!request) {
                fprintf(stderr, "[Helper] Failed to parse JSON: %s\n", [[error localizedDescription] UTF8String]);
                NSDictionary* response = @{
                    @"ok": @NO,
                    @"error_code": @"INVALID_JSON",
                    @"message": @"Failed to parse JSON request"
                };
                NSData* responseData = [NSJSONSerialization dataWithJSONObject:response options:0 error:nil];
                write(STDOUT_FILENO, [responseData bytes], [responseData length]);
                write(STDOUT_FILENO, "\n", 1);
                
                if (lineptr) free(lineptr);
                lineptr = NULL;
                bufsize = 0;
                continue;
            }
            
            NSString* action = request[@"action"];
            NSDictionary* response = nil;
            
            if ([action isEqualToString:@"list_apps"]) {
                response = handleListApps();
            } else if ([action isEqualToString:@"get_app_state"]) {
                response = handleGetAppState(request);
            } else if ([action isEqualToString:@"screenshot"]) {
                response = handleScreenshot(request);
            } else if ([action isEqualToString:@"click"]) {
                response = handleClick(request);
            } else if ([action isEqualToString:@"set_value"]) {
                response = handleSetValue(request);
            } else if ([action isEqualToString:@"type_text"]) {
                response = handleTypeText(request);
            } else if ([action isEqualToString:@"press_key"]) {
                response = handlePressKey(request);
            } else if ([action isEqualToString:@"paste_text"]) {
                response = handlePasteText(request);
            } else if ([action isEqualToString:@"scroll"]) {
                response = handleScroll(request);
            } else if ([action isEqualToString:@"check_permissions"]) {
                response = handleCheckPermissions();
            } else {
                response = @{
                    @"ok": @NO,
                    @"error_code": @"UNKNOWN_ACTION",
                    @"message": [NSString stringWithFormat:@"Unknown action: %@", action]
                };
            }
            
            if (response) {
                // Add requestId to response so Node can match it
                NSString* requestId = request[@"requestId"];
                if (requestId) {
                    NSMutableDictionary* mutableResponse = [NSMutableDictionary dictionaryWithDictionary:response];
                    mutableResponse[@"requestId"] = requestId;
                    response = mutableResponse;
                }
                
                // Capture NSJSONSerialization error - do NOT silently return {}
                NSError* jsonError = nil;
                NSData* responseData = [NSJSONSerialization dataWithJSONObject:response options:0 error:&jsonError];
                
                if (!responseData) {
                    fprintf(stderr, "[Helper] ERROR: NSJSONSerialization failed: %s\n", [[jsonError localizedDescription] UTF8String]);
                    // Return explicit error instead of silent {}
                    NSDictionary* errorResponse = @{
                        @"ok": @NO,
                        @"error": @{
                            @"code": @"JSON_SERIALIZATION_FAILED",
                            @"message": [jsonError localizedDescription] ?: @"Unknown serialization error"
                        }
                    };
                    NSData* errorData = [NSJSONSerialization dataWithJSONObject:errorResponse options:0 error:nil];
                    write(STDOUT_FILENO, [errorData bytes], [errorData length]);
                    write(STDOUT_FILENO, "\n", 1);
                } else {
                    // Check write() return value
                    ssize_t written = write(STDOUT_FILENO, [responseData bytes], [responseData length]);
                    if (written == -1) {
                        fprintf(stderr, "[Helper] ERROR: write() failed: %s\n", strerror(errno));
                    } else if (written < (ssize_t)[responseData length]) {
                        fprintf(stderr, "[Helper] WARNING: partial write: %zd/%lu bytes\n", written, (unsigned long)[responseData length]);
                        // Retry writing remaining bytes
                        size_t remaining = [responseData length] - written;
                        const uint8_t* buf = [responseData bytes] + written;
                        while (remaining > 0) {
                            ssize_t w = write(STDOUT_FILENO, buf, remaining);
                            if (w == -1) {
                                fprintf(stderr, "[Helper] ERROR: write() retry failed: %s\n", strerror(errno));
                                break;
                            }
                            remaining -= w;
                            buf += w;
                        }
                    }
                    // Only write newline if write succeeded (written >= 0)
                    if (written >= 0) {
                        write(STDOUT_FILENO, "\n", 1);
                    }
                }
            }
            
            if (lineptr) free(lineptr);
            lineptr = NULL;
            bufsize = 0;
        }
        
        // getline() returned -1 (EOF or error)
        if (lineptr) free(lineptr);
        fprintf(stderr, "[Helper] getline returned -1 (EOF), stdin closed, exiting main loop\n");
    }
    
    return 0;
}

// MARK: - Action Implementations

NSDictionary* handleListApps(void) {
    NSWorkspace* workspace = [NSWorkspace sharedWorkspace];
    NSArray* runningApps = [workspace runningApplications];
    
    NSMutableArray* apps = [NSMutableArray array];
    
    for (NSRunningApplication* app in runningApps) {
        pid_t pid = [app processIdentifier];
        CFArrayRef windowList = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
        NSInteger windowCount = 0;
        
        if (windowList) {
            for (NSDictionary* window in (__bridge NSArray*)windowList) {
                NSNumber* windowPID = window[(__bridge NSString*)kCGWindowOwnerPID];
                if ([windowPID intValue] == pid) {
                    windowCount++;
                }
            }
            CFRelease(windowList);
        }
        
        NSString* appName = [app localizedName] ?: @"Unknown";
        NSString* bundleId = [app bundleIdentifier] ?: @"";
        
        NSDictionary* appInfo = @{
            @"name": appName,
            @"bundle_id": bundleId,
            @"pid": @(pid),
            @"running": @YES,
            @"frontmost": @([app isActive]),
            @"windows": @(windowCount)
        };
        [apps addObject:appInfo];
    }
    
    return @{
        @"ok": @YES,
        @"data": @{
            @"apps": apps
        }
    };
}

NSDictionary* handleGetAppState(NSDictionary* request) {
    NSString* appName = request[@"app"];
    
    if (!appName) {
        fprintf(stderr, "[GetAppState] ERROR: missing 'app' param\n");
        return @{
            @"ok": @NO,
            @"error_code": @"MISSING_PARAM",
            @"message": @"Missing 'app' parameter"
        };
    }
    
    // Find app PID
    pid_t targetPID = 0;
    NSWorkspace* workspace = [NSWorkspace sharedWorkspace];
    for (NSRunningApplication* app in [workspace runningApplications]) {
        if ([[app localizedName] localizedCaseInsensitiveContainsString:appName]) {
            targetPID = [app processIdentifier];
            break;
        }
    }
    
    if (targetPID == 0) {
        fprintf(stderr, "[GetAppState] ERROR: app not found: %s\n", [appName UTF8String]);
        return @{
            @"ok": @NO,
            @"error_code": @"APP_NOT_FOUND",
            @"message": [NSString stringWithFormat:@"App not found: %@", appName]
        };
    }
    
    // Generate state ID
    NSString* timestamp = getCurrentTimestamp();
    NSString* stateId = [NSString stringWithFormat:@"%@-%@-001",
                         [[appName lowercaseString] stringByReplacingOccurrencesOfString:@" " withString:@"-"],
                         timestamp];
    
    // Get AX tree
    AXUIElementRef appElement = AXUIElementCreateApplication(targetPID);
    
    int index = 1;
    NSMutableArray* elements = traverseAXElement(appElement, &index);
    
    if (appElement) CFRelease(appElement);
    
    // Build response data (P0.5 screenshot: write to temp file, return path only)
    NSMutableDictionary* data = [NSMutableDictionary dictionary];
    data[@"state_id"] = stateId;
    data[@"elements"] = elements ?: @[];
    
    // Take screenshot (best-effort, optional)
    // captureScreenshot() returns temp file path (NSString*), or nil on failure
    @try {
        NSString* screenshotPath = captureScreenshot(targetPID);
        if (screenshotPath) {
            data[@"screenshot_path"] = screenshotPath;
            fprintf(stderr, "[GetAppState] Screenshot: %s\n", [screenshotPath UTF8String]);
        }
    } @catch (NSException* e) {
        fprintf(stderr, "[GetAppState] Screenshot failed (non-critical): %s\n", [[e reason] UTF8String]);
    }
    
    fprintf(stderr, "[GetAppState] OK: %lu elements, stateId=%s\n", (unsigned long)[elements count], [stateId UTF8String]);
    
    return @{
        @"ok": @YES,
        @"data": data,
        @"should_refresh_state": @YES
    };
}

NSDictionary* handleScreenshot(NSDictionary* request) {
    NSString* appName = request[@"app"];
    
    if (!appName) {
        return @{
            @"ok": @NO,
            @"error_code": @"MISSING_PARAM",
            @"message": @"Missing 'app' parameter"
        };
    }
    
    pid_t targetPID = 0;
    NSWorkspace* workspace = [NSWorkspace sharedWorkspace];
    for (NSRunningApplication* app in [workspace runningApplications]) {
        if ([[app localizedName] localizedCaseInsensitiveContainsString:appName]) {
            targetPID = [app processIdentifier];
            break;
        }
    }
    
    if (targetPID == 0) {
        return @{
            @"ok": @NO,
            @"error_code": @"APP_NOT_FOUND",
            @"message": [NSString stringWithFormat:@"App not found: %@", appName]
        };
    }
    
    NSString* screenshotBase64 = captureScreenshot(targetPID);
    
    if (!screenshotBase64) {
        return @{
            @"ok": @NO,
            @"error_code": @"SCREENSHOT_FAILED",
            @"message": @"Failed to capture screenshot"
        };
    }
    
    return @{
        @"ok": @YES,
        @"data": @{
            @"screenshot": screenshotBase64
        }
    };
}

NSDictionary* handleClick(NSDictionary* request) {
    NSString* stateId = request[@"state_id"];
    NSString* elementIndexStr = request[@"element_index"];
    NSString* appName = request[@"app"];
    
    if (!stateId || !elementIndexStr || !appName) {
        return @{
            @"ok": @NO,
            @"error_code": @"MISSING_PARAM",
            @"message": @"Missing 'state_id', 'element_index', or 'app' parameter"
        };
    }
    
    // Find app PID
    pid_t targetPID = 0;
    NSWorkspace* workspace = [NSWorkspace sharedWorkspace];
    for (NSRunningApplication* app in [workspace runningApplications]) {
        if ([[app localizedName] localizedCaseInsensitiveContainsString:appName]) {
            targetPID = [app processIdentifier];
            break;
        }
    }
    
    if (targetPID == 0) {
        return @{
            @"ok": @NO,
            @"error_code": @"APP_NOT_FOUND",
            @"message": [NSString stringWithFormat:@"App not found: %@", appName]
        };
    }
    
    // Re-traverse AX tree to find the element with matching index
    AXUIElementRef appElement = AXUIElementCreateApplication(targetPID);
    if (!appElement) {
        return @{
            @"ok": @NO,
            @"error_code": @"AX_ERROR",
            @"message": @"Failed to create AX element for app"
        };
    }
    
    int targetIndex = [elementIndexStr intValue];
    int currentIndex = 1;
    AXUIElementRef targetElement = findElementByIndex(appElement, targetIndex, &currentIndex);
    
    if (!targetElement) {
        if (appElement) CFRelease(appElement);
        return @{
            @"ok": @NO,
            @"error_code": @"ELEMENT_NOT_FOUND",
            @"message": [NSString stringWithFormat:@"Element with index %d not found", targetIndex]
        };
    }
    
    // Try AXPress first
    AXError axError = AXUIElementPerformAction(targetElement, kAXPressAction);
    
    if (axError == kAXErrorSuccess) {
        if (appElement) CFRelease(appElement);
        if (targetElement) CFRelease(targetElement);
        return @{
            @"ok": @YES,
            @"data": @{
                @"clicked": @YES,
                @"method": @"axpress"
            }
        };
    }
    
    // Fallback: Use CGEvent to click at element center
    CFTypeRef position = NULL;
    CFTypeRef size = NULL;
    AXUIElementCopyAttributeValue(targetElement, kAXPositionAttribute, &position);
    AXUIElementCopyAttributeValue(targetElement, kAXSizeAttribute, &size);
    
    NSDictionary* result = nil;
    
    if (position && size) {
        AXValueRef posValue = (AXValueRef)position;
        AXValueRef sizeValue = (AXValueRef)size;
        
        CGPoint point;
        CGSize sz;
        
        if (AXValueGetValue(posValue, kAXValueCGPointType, &point) &&
            AXValueGetValue(sizeValue, kAXValueCGSizeType, &sz)) {
            
            CGPoint center = CGPointMake(point.x + sz.width/2, point.y + sz.height/2);
            
            CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
            
            if (source) {
                // Mouse down
                CGEventRef down = CGEventCreateMouseEvent(source, kCGEventLeftMouseDown, center, kCGMouseButtonLeft);
                if (down) {
                    CGEventPost(kCGHIDEventTap, down);
                    CFRelease(down);
                }
                
                usleep(50000); // 50ms
                
                // Mouse up
                CGEventRef up = CGEventCreateMouseEvent(source, kCGEventLeftMouseUp, center, kCGMouseButtonLeft);
                if (up) {
                    CGEventPost(kCGHIDEventTap, up);
                    CFRelease(up);
                }
                
                CFRelease(source);
                
                result = @{
                    @"ok": @YES,
                    @"data": @{
                        @"clicked": @YES,
                        @"method": @"cgevent"
                    }
                };
            } else {
                result = @{
                    @"ok": @NO,
                    @"error_code": @"CGERROR",
                    @"message": @"Failed to create CGEventSource"
                };
            }
        } else {
            result = @{
                @"ok": @NO,
                @"error_code": @"AX_ERROR",
                @"message": @"Failed to get element position/size values"
            };
        }
    } else {
        result = @{
            @"ok": @NO,
            @"error_code": @"ELEMENT_NO_FRAME",
            @"message": @"Element doesn't have position or size attributes"
        };
    }
    
    // Cleanup
    if (position) CFRelease(position);
    if (size) CFRelease(size);
    if (appElement) CFRelease(appElement);
    if (targetElement) CFRelease(targetElement);
    
    if (!result) {
        result = @{
            @"ok": @NO,
            @"error_code": @"CLICK_FAILED",
            @"message": @"Both AXPress and CGEvent click failed"
        };
    }
    
    return result;
}

NSDictionary* handleSetValue(NSDictionary* request) {
    NSString* stateId = request[@"state_id"];
    NSString* elementIndexStr = request[@"element_index"];
    NSString* value = request[@"value"];
    NSString* appName = request[@"app"];
    
    if (!stateId || !elementIndexStr || !value || !appName) {
        return @{
            @"ok": @NO,
            @"error_code": @"MISSING_PARAM",
            @"message": @"Missing 'state_id', 'element_index', 'value', or 'app' parameter"
        };
    }
    
    // Find app PID
    pid_t targetPID = 0;
    NSWorkspace* workspace = [NSWorkspace sharedWorkspace];
    for (NSRunningApplication* app in [workspace runningApplications]) {
        if ([[app localizedName] localizedCaseInsensitiveContainsString:appName]) {
            targetPID = [app processIdentifier];
            break;
        }
    }
    
    if (targetPID == 0) {
        return @{
            @"ok": @NO,
            @"error_code": @"APP_NOT_FOUND",
            @"message": [NSString stringWithFormat:@"App not found: %@", appName]
        };
    }
    
    // Re-traverse AX tree to find the element with matching index
    AXUIElementRef appElement = AXUIElementCreateApplication(targetPID);
    if (!appElement) {
        return @{
            @"ok": @NO,
            @"error_code": @"AX_ERROR",
            @"message": @"Failed to create AX element for app"
        };
    }
    
    int targetIndex = [elementIndexStr intValue];
    int currentIndex = 1;
    AXUIElementRef targetElement = findElementByIndex(appElement, targetIndex, &currentIndex);
    
    if (!targetElement) {
        if (appElement) CFRelease(appElement);
        return @{
            @"ok": @NO,
            @"error_code": @"ELEMENT_NOT_FOUND",
            @"message": [NSString stringWithFormat:@"Element with index %d not found", targetIndex]
        };
    }
    
    // Try to set the value
    AXError axError = AXUIElementSetAttributeValue(targetElement, kAXValueAttribute, (__bridge CFTypeRef)value);
    
    NSDictionary* result = nil;
    
    if (axError == kAXErrorSuccess) {
        result = @{
            @"ok": @YES,
            @"data": @{
                @"set": @YES,
                @"value": value
            }
        };
    } else if (axError == -25204) {  // kAXErrorNotSettable
        result = @{
            @"ok": @NO,
            @"error_code": @"NOT_SETTABLE",
            @"message": @"Element is not settable"
        };
    } else {
        result = @{
            @"ok": @NO,
            @"error_code": @"SET_FAILED",
            @"message": [NSString stringWithFormat:@"AXError: %d", axError]
        };
    }
    
    // Cleanup
    if (appElement) CFRelease(appElement);
    if (targetElement) CFRelease(targetElement);
    
    return result;
}

NSDictionary* handleTypeText(NSDictionary* request) {
    NSString* text = request[@"text"];
    if (!text) {
        return @{
            @"ok": @NO,
            @"error_code": @"MISSING_PARAM",
            @"message": @"Missing 'text' parameter"
        };
    }
    
    // Use CGEvent to type text
    CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
    if (!source) {
        return @{
            @"ok": @NO,
            @"error_code": @"CGERROR",
            @"message": @"Failed to create CGEventSource"
        };
    }
    
    for (NSUInteger i = 0; i < [text length]; i++) {
        unichar c = [text characterAtIndex:i];
        CGEventRef keyDown = CGEventCreateKeyboardEvent(source, 0, true);
        if (keyDown) {
            CGEventKeyboardSetUnicodeString(keyDown, 1, &c);
            CGEventPost(kCGHIDEventTap, keyDown);
            CFRelease(keyDown);
        }
        
        usleep(10000); // 10ms
        
        CGEventRef keyUp = CGEventCreateKeyboardEvent(source, 0, false);
        if (keyUp) {
            CGEventKeyboardSetUnicodeString(keyUp, 1, &c);
            CGEventPost(kCGHIDEventTap, keyUp);
            CFRelease(keyUp);
        }
        
        usleep(5000); // 5ms
    }
    
    CFRelease(source);
    
    return @{
        @"ok": @YES,
        @"data": @{
            @"typed": @YES,
            @"length": @([text length])
        }
    };
}

NSDictionary* handlePressKey(NSDictionary* request) {
    NSString* keyCombo = request[@"key"];
    if (!keyCombo) {
        return @{
            @"ok": @NO,
            @"error_code": @"MISSING_PARAM",
            @"message": @"Missing 'key' parameter"
        };
    }

    // App activation (optional, strongly recommended)
    NSString* appName = request[@"app"];
    if (appName) {
        NSWorkspace* workspace = [NSWorkspace sharedWorkspace];
        NSRunningApplication* targetApp = nil;
        for (NSRunningApplication* app in [workspace runningApplications]) {
            if ([[app localizedName] localizedCaseInsensitiveContainsString:appName]) {
                targetApp = app;
                break;
            }
        }

        if (!targetApp) {
            return @{
                @"ok": @NO,
                @"error_code": @"APP_NOT_FOUND",
                @"message": [NSString stringWithFormat:@"App not found: %@", appName]
            };
        }

        // Activate the app so that CGEvent reaches it
        [targetApp activateWithOptions:NSApplicationActivateIgnoringOtherApps];
        usleep(150000); // Wait 150ms for app to become foreground
    }

    // Parse key combination
    NSArray* parts = [keyCombo.lowercaseString componentsSeparatedByString:@"+"];
    NSString* keyPart = [parts lastObject];
    NSArray* modifierParts = [parts subarrayWithRange:NSMakeRange(0, [parts count] - 1)];

    UInt16 keycode = mapKeyToKeycode(keyPart);

    // Build flags
    CGEventFlags flags = 0;
    for (NSString* modifier in modifierParts) {
        if ([modifier isEqualToString:@"super"] || [modifier isEqualToString:@"cmd"] || [modifier isEqualToString:@"command"]) {
            flags |= kCGEventFlagMaskCommand;
        } else if ([modifier isEqualToString:@"shift"]) {
            flags |= kCGEventFlagMaskShift;
        } else if ([modifier isEqualToString:@"alt"] || [modifier isEqualToString:@"option"]) {
            flags |= kCGEventFlagMaskAlternate;
        } else if ([modifier isEqualToString:@"ctrl"] || [modifier isEqualToString:@"control"]) {
            flags |= kCGEventFlagMaskControl;
        }
    }

    CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
    if (!source) {
        return @{
            @"ok": @NO,
            @"error_code": @"CGERROR",
            @"message": @"Failed to create CGEventSource"
        };
    }

    // Key down
    CGEventRef downEvent = CGEventCreateKeyboardEvent(source, keycode, true);
    if (downEvent) {
        CGEventSetFlags(downEvent, flags);
        CGEventPost(kCGHIDEventTap, downEvent);
        CFRelease(downEvent);
    }

    usleep(50000); // 50ms

    // Key up
    CGEventRef upEvent = CGEventCreateKeyboardEvent(source, keycode, false);
    if (upEvent) {
        CGEventSetFlags(upEvent, flags);
        CGEventPost(kCGHIDEventTap, upEvent);
        CFRelease(upEvent);
    }

    CFRelease(source);

    // Build result data, include app if provided
    NSMutableDictionary* data = [NSMutableDictionary dictionaryWithDictionary:@{
        @"pressed": @YES,
        @"key": keyCombo
    }];
    if (appName) {
        data[@"app"] = appName;
    }

    return @{
        @"ok": @YES,
        @"data": data
    };
}

NSDictionary* handlePasteText(NSDictionary* request) {
    NSString* appName = request[@"app"];
    NSString* stateId = request[@"state_id"];
    NSString* elementIndexStr = request[@"element_index"];
    NSString* text = request[@"text"];
    NSNumber* replaceExistingNum = request[@"replace_existing"];
    NSNumber* restoreClipboardNum = request[@"restore_clipboard"];
    
    BOOL replaceExisting = replaceExistingNum ? [replaceExistingNum boolValue] : NO;
    BOOL restoreClipboard = restoreClipboardNum ? [restoreClipboardNum boolValue] : YES;
    
    if (!appName || !stateId || !elementIndexStr || !text) {
        return @{
            @"ok": @NO,
            @"error_code": @"MISSING_PARAM",
            @"message": @"Missing 'app', 'state_id', 'element_index', or 'text' parameter"
        };
    }
    
    // Find app PID
    pid_t targetPID = 0;
    NSWorkspace* workspace = [NSWorkspace sharedWorkspace];
    for (NSRunningApplication* app in [workspace runningApplications]) {
        if ([[app localizedName] localizedCaseInsensitiveContainsString:appName]) {
            targetPID = [app processIdentifier];
            break;
        }
    }
    
    if (targetPID == 0) {
        return @{
            @"ok": @NO,
            @"error_code": @"APP_NOT_FOUND",
            @"message": [NSString stringWithFormat:@"App not found: %@", appName]
        };
    }
    
    // Find target element
    AXUIElementRef appElement = AXUIElementCreateApplication(targetPID);
    if (!appElement) {
        return @{
            @"ok": @NO,
            @"error_code": @"AX_ERROR",
            @"message": @"Failed to create AX element for app"
        };
    }
    
    int targetIndex = [elementIndexStr intValue];
    int currentIndex = 1;
    AXUIElementRef targetElement = findElementByIndex(appElement, targetIndex, &currentIndex);
    
    if (!targetElement) {
        if (appElement) CFRelease(appElement);
        return @{
            @"ok": @NO,
            @"error_code": @"ELEMENT_NOT_FOUND",
            @"message": [NSString stringWithFormat:@"Element with index %d not found", targetIndex]
        };
    }
    
    // Save old clipboard content
    NSPasteboard* pasteboard = [NSPasteboard generalPasteboard];
    NSArray* oldTypes = [pasteboard types];
    NSString* oldString = @"";
    NSData* oldData = nil;
    
    if (restoreClipboard) {
        if ([oldTypes containsObject:NSPasteboardTypeString]) {
            oldString = [pasteboard stringForType:NSPasteboardTypeString] ?: @"";
        }
        if ([oldTypes containsObject:NSPasteboardTypeRTF]) {
            oldData = [pasteboard dataForType:NSPasteboardTypeRTF];
        }
    }
    
    // Click the target element to focus it
    AXError axError = AXUIElementPerformAction(targetElement, kAXPressAction);
    
    if (axError != kAXErrorSuccess) {
        // Fallback: click at element center using CGEvent
        CFTypeRef position = NULL;
        CFTypeRef size = NULL;
        AXUIElementCopyAttributeValue(targetElement, kAXPositionAttribute, &position);
        AXUIElementCopyAttributeValue(targetElement, kAXSizeAttribute, &size);
        
        if (position && size) {
            CGPoint point;
            CGSize sz;
            if (AXValueGetValue((AXValueRef)position, kAXValueCGPointType, &point) &&
                AXValueGetValue((AXValueRef)size, kAXValueCGSizeType, &sz)) {
                CGPoint center = CGPointMake(point.x + sz.width/2, point.y + sz.height/2);
                CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
                if (source) {
                    CGEventRef down = CGEventCreateMouseEvent(source, kCGEventLeftMouseDown, center, kCGMouseButtonLeft);
                    CGEventRef up = CGEventCreateMouseEvent(source, kCGEventLeftMouseUp, center, kCGMouseButtonLeft);
                    if (down) { CGEventPost(kCGHIDEventTap, down); CFRelease(down); }
                    usleep(50000);
                    if (up) { CGEventPost(kCGHIDEventTap, up); CFRelease(up); }
                    CFRelease(source);
                }
            }
        }
        if (position) CFRelease(position);
        if (size) CFRelease(size);
    }
    
    usleep(100000); // 100ms delay for focus
    
    // If replace_existing, select all text first (Command+A)
    if (replaceExisting) {
        CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
        if (source) {
            CGEventRef down = CGEventCreateKeyboardEvent(source, 0x37, true); // Command down
            CGEventRef keyA = CGEventCreateKeyboardEvent(source, 0x00, true); // A down
            CGEventRef keyAUp = CGEventCreateKeyboardEvent(source, 0x00, false); // A up
            CGEventRef up = CGEventCreateKeyboardEvent(source, 0x37, false); // Command up
            
            if (down) { CGEventSetFlags(down, kCGEventFlagMaskCommand); CGEventPost(kCGHIDEventTap, down); CFRelease(down); }
            usleep(10000);
            if (keyA) { CGEventSetFlags(keyA, kCGEventFlagMaskCommand); CGEventPost(kCGHIDEventTap, keyA); CFRelease(keyA); }
            usleep(10000);
            if (keyAUp) { CGEventSetFlags(keyAUp, kCGEventFlagMaskCommand); CGEventPost(kCGHIDEventTap, keyAUp); CFRelease(keyAUp); }
            usleep(10000);
            if (up) { CGEventPost(kCGHIDEventTap, up); CFRelease(up); }
            
            CFRelease(source);
        }
        usleep(50000);
    }
    
    // Write text to clipboard
    [pasteboard clearContents];
    [pasteboard setString:text forType:NSPasteboardTypeString];
    
    usleep(50000); // 50ms for clipboard to update
    
    // Paste (Command+V)
    CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
    if (!source) {
        // Cleanup
        if (appElement) CFRelease(appElement);
        if (targetElement) CFRelease(targetElement);
        return @{
            @"ok": @NO,
            @"error_code": @"CGERROR",
            @"message": @"Failed to create CGEventSource for paste"
        };
    }
    
    CGEventRef cmdDown = CGEventCreateKeyboardEvent(source, 0x37, true); // Command down
    CGEventRef keyVDown = CGEventCreateKeyboardEvent(source, 0x09, true); // V down
    CGEventRef keyVUp = CGEventCreateKeyboardEvent(source, 0x09, false); // V up
    CGEventRef cmdUp = CGEventCreateKeyboardEvent(source, 0x37, false); // Command up
    
    if (cmdDown) { CGEventSetFlags(cmdDown, kCGEventFlagMaskCommand); CGEventPost(kCGHIDEventTap, cmdDown); CFRelease(cmdDown); }
    usleep(10000);
    if (keyVDown) { CGEventSetFlags(keyVDown, kCGEventFlagMaskCommand); CGEventPost(kCGHIDEventTap, keyVDown); CFRelease(keyVDown); }
    usleep(10000);
    if (keyVUp) { CGEventSetFlags(keyVUp, kCGEventFlagMaskCommand); CGEventPost(kCGHIDEventTap, keyVUp); CFRelease(keyVUp); }
    usleep(10000);
    if (cmdUp) { CGEventPost(kCGHIDEventTap, cmdUp); CFRelease(cmdUp); }
    
    CFRelease(source);
    
    usleep(100000); // 100ms for paste to complete
    
    // Restore old clipboard content
    if (restoreClipboard) {
        [pasteboard clearContents];
        if (oldString && [oldString length] > 0) {
            [pasteboard setString:oldString forType:NSPasteboardTypeString];
        }
        if (oldData) {
            [pasteboard setData:oldData forType:NSPasteboardTypeRTF];
        }
    }
    
    // Cleanup
    if (appElement) CFRelease(appElement);
    if (targetElement) CFRelease(targetElement);
    
    return @{
        @"ok": @YES,
        @"data": @{
            @"pasted": @YES,
            @"length": @([text length]),
            @"replace_existing": @(replaceExisting),
            @"restore_clipboard": @(restoreClipboard)
        }
    };
}

NSDictionary* handleScroll(NSDictionary* request) {
    NSString* appName = request[@"app"];
    NSString* stateId = request[@"state_id"];
    NSString* elementIndexStr = request[@"element_index"];
    NSString* direction = request[@"direction"];
    NSNumber* amountNum = request[@"amount"];
    
    // Validate direction
    if (!direction) {
        return @{
            @"ok": @NO,
            @"error_code": @"MISSING_PARAM",
            @"message": @"Missing 'direction' parameter (up/down/left/right)"
        };
    }
    
    if (![direction isEqualToString:@"up"] &&
        ![direction isEqualToString:@"down"] &&
        ![direction isEqualToString:@"left"] &&
        ![direction isEqualToString:@"right"]) {
        return @{
            @"ok": @NO,
            @"error_code": @"INVALID_PARAM",
            @"message": @"Invalid 'direction' parameter, must be: up/down/left/right"
        };
    }
    
    // Validate and clamp amount
    int amount = amountNum ? [amountNum intValue] : 3;
    if (amount < 1) amount = 1;
    if (amount > 20) amount = 20;
    
    // Find app PID (required for CGEvent posting)
    pid_t targetPID = 0;
    if (appName) {
        NSWorkspace* workspace = [NSWorkspace sharedWorkspace];
        for (NSRunningApplication* app in [workspace runningApplications]) {
            if ([[app localizedName] localizedCaseInsensitiveContainsString:appName]) {
                targetPID = [app processIdentifier];
                break;
            }
        }
    }
    
    // Determine scroll point
    CGPoint scrollPoint = CGPointMake(0, 0);
    BOOL hasElement = elementIndexStr != nil;
    
    if (hasElement && targetPID != 0) {
        // Find element and get its center point
        AXUIElementRef appElement = AXUIElementCreateApplication(targetPID);
        if (appElement) {
            int targetIndex = [elementIndexStr intValue];
            int currentIndex = 1;
            AXUIElementRef targetElement = findElementByIndex(appElement, targetIndex, &currentIndex);
            
            if (targetElement) {
                CFTypeRef position = NULL;
                CFTypeRef size = NULL;
                AXUIElementCopyAttributeValue(targetElement, kAXPositionAttribute, &position);
                AXUIElementCopyAttributeValue(targetElement, kAXSizeAttribute, &size);
                
                if (position && size) {
                    CGPoint point;
                    CGSize sz;
                    if (AXValueGetValue((AXValueRef)position, kAXValueCGPointType, &point) &&
                        AXValueGetValue((AXValueRef)size, kAXValueCGSizeType, &sz)) {
                        scrollPoint = CGPointMake(point.x + sz.width/2, point.y + sz.height/2);
                        hasElement = YES;
                    }
                }
                if (position) CFRelease(position);
                if (size) CFRelease(size);
                CFRelease(targetElement);
            } else {
                hasElement = NO;
            }
            CFRelease(appElement);
        } else {
            hasElement = NO;
        }
    }
    
    if (!hasElement) {
        // No element specified or not found: use window center
        if (targetPID != 0) {
            NSRunningApplication* app = [NSRunningApplication runningApplicationWithProcessIdentifier:targetPID];
            if (app) {
                CGRect windowFrame = CGRectZero;
                // Use main display center as fallback
                CGDirectDisplayID displayID = CGMainDisplayID();
                CGRect displayBounds = CGDisplayBounds(displayID);
                scrollPoint = CGPointMake(CGRectGetMidX(displayBounds), CGRectGetMidY(displayBounds));
            }
        }
    }
    
    // Move mouse to scroll point (required for CGEvent scroll)
    CGWarpMouseCursorPosition(scrollPoint);
    usleep(50000); // 50ms for mouse to settle
    
    // Calculate scroll deltas
    // Note: macOS scroll direction is "natural" by default
    // deltaY > 0 = scroll down, deltaY < 0 = scroll up
    // deltaX > 0 = scroll right, deltaX < 0 = scroll left
    int32_t deltaX = 0;
    int32_t deltaY = 0;
    
    int scrollAmount = amount * 10; // Scale: 1 tick = ~10 units
    
    if ([direction isEqualToString:@"down"]) {
        deltaY = scrollAmount; // Positive = down
    } else if ([direction isEqualToString:@"up"]) {
        deltaY = -scrollAmount; // Negative = up
    } else if ([direction isEqualToString:@"right"]) {
        deltaX = scrollAmount; // Positive = right
    } else if ([direction isEqualToString:@"left"]) {
        deltaX = -scrollAmount; // Negative = left
    }
    
    // Post CGEvent scroll wheel
    CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
    if (!source) {
        return @{
            @"ok": @NO,
            @"error_code": @"CGERROR",
            @"message": @"Failed to create CGEventSource for scroll"
        };
    }
    
    // Post scroll event (line-based scrolling)
    CGEventRef scrollEvent = CGEventCreateScrollWheelEvent(
        source,
        kCGScrollEventUnitLine,
        2, // axes: 1 = Y only, 2 = X+Y
        deltaY,
        deltaX
    );
    
    if (!scrollEvent) {
        CFRelease(source);
        return @{
            @"ok": @NO,
            @"error_code": @"CGERROR",
            @"message": @"Failed to create scroll event"
        };
    }
    
    CGEventPost(kCGHIDEventTap, scrollEvent);
    CFRelease(scrollEvent);
    CFRelease(source);
    
    usleep(100000); // 100ms for scroll to complete
    
    return @{
        @"ok": @YES,
        @"data": @{
            @"action": @"scroll",
            @"direction": direction,
            @"amount": @(amount),
            @"should_refresh_state": @YES
        }
    };
}

NSDictionary* handleCheckPermissions(void) {
    BOOL axPermission = AXIsProcessTrusted();
    
    // Check screen recording by trying to get window list
    BOOL screenPermission = NO;
    CFArrayRef windowList = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
    if (windowList) {
        screenPermission = YES;
        CFRelease(windowList);
    }
    
    return @{
        @"ok": @YES,
        @"data": @{
            @"accessibility": axPermission ? @"granted" : @"denied",
            @"screen_recording": screenPermission ? @"granted" : @"denied"
        }
    };
}

// MARK: - Helper Functions

// Helper: get window ID for a given PID using CGWindowListCopyWindowInfo
static CGWindowID getWindowIDForPID(pid_t pid) {
    CGWindowID windowID = 0;
    CFArrayRef windowList = CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
        kCGNullWindowID
    );
    if (!windowList) return 0;
    
    CFIndex count = CFArrayGetCount(windowList);
    for (CFIndex i = 0; i < count; i++) {
        CFDictionaryRef windowInfo = (CFDictionaryRef)CFArrayGetValueAtIndex(windowList, i);
        CFNumberRef ownerPIDRef = (CFNumberRef)CFDictionaryGetValue(windowInfo, kCGWindowOwnerPID);
        if (ownerPIDRef) {
            pid_t ownerPID;
            CFNumberGetValue(ownerPIDRef, kCFNumberIntType, &ownerPID);
            if (ownerPID == pid) {
                CFNumberRef windowIDRef = (CFNumberRef)CFDictionaryGetValue(windowInfo, kCGWindowNumber);
                if (windowIDRef) {
                    CFNumberGetValue(windowIDRef, kCFNumberIntType, &windowID);
                    break;
                }
            }
        }
    }
    
    CFRelease(windowList);
    return windowID;
}

/**
 * Capture screenshot of a specific app window using screencapture command
 * Returns temp file path (NSString*), or nil on failure
 * The file is left on disk for MCP server to read and base64-encode.
 * Later upgrade: ScreenCaptureKit/CGWindowListCreateImage
 */
NSString* captureScreenshot(pid_t pid) {
    // Create temp file path
    NSString* timestamp = getCurrentTimestamp();
    NSString* tmpPath = [NSString stringWithFormat:@"/tmp/cua_screenshot_%@.png", timestamp];
    
    // Use screencapture -x -l <windowID> to capture app window
    // -x: silent mode (no sound)
    // -l: capture window by window ID (NOT PID!)
    CGWindowID windowID = getWindowIDForPID(pid);
    NSString* cmd;
    int ret;
    
    if (windowID != 0) {
        // Window-level screenshot (correct -l usage)
        cmd = [NSString stringWithFormat:@"screencapture -x -l %u \"%@\"", windowID, tmpPath];
        ret = system([cmd UTF8String]);
    } else {
        // No window ID found, try full screen
        fprintf(stderr, "[captureScreenshot] No window ID found for PID %d, trying full screen\n", pid);
        ret = 1; // Force fallback
    }
    
    if (ret != 0) {
        fprintf(stderr, "[captureScreenshot] screencapture failed (ret=%d), trying without -l flag\n", ret);
        // Fallback: capture entire screen
        cmd = [NSString stringWithFormat:@"screencapture -x \"%@\"", tmpPath];
        ret = system([cmd UTF8String]);
        if (ret != 0) {
            fprintf(stderr, "[captureScreenshot] screencapture fallback also failed (ret=%d)\n", ret);
            return nil;
        }
    }
    
    // Verify file exists
    if ([[NSFileManager defaultManager] fileExistsAtPath:tmpPath]) {
        fprintf(stderr, "[captureScreenshot] Screenshot saved: %s\n", [tmpPath UTF8String]);
        return tmpPath;
    } else {
        fprintf(stderr, "[captureScreenshot] Screenshot file not found: %s\n", [tmpPath UTF8String]);
        return nil;
    }
}

NSMutableArray* traverseAXElement(AXUIElementRef element, int* index) {
    NSMutableArray* elements = [NSMutableArray array];
    traverseAXElementRecursive(element, elements, index);
    return elements;
}

void traverseAXElementRecursive(AXUIElementRef element, NSMutableArray* elements, int* index) {
    // P0: limit to 200 elements to avoid JSON serialization issues
    if ([elements count] >= 200) return;
    
    NSMutableDictionary* elementInfo = [NSMutableDictionary dictionary];
    
    // Get role
    CFTypeRef role = NULL;
    AXUIElementCopyAttributeValue(element, kAXRoleAttribute, &role);
    NSString* roleStr = (__bridge NSString*)role ?: @"Unknown";
    elementInfo[@"role"] = roleStr;
    if (role) CFRelease(role);
    
    // Get title
    CFTypeRef title = NULL;
    AXUIElementCopyAttributeValue(element, kAXTitleAttribute, &title);
    NSString* titleStr = (__bridge NSString*)title ?: @"";
    elementInfo[@"title"] = titleStr;
    if (title) CFRelease(title);
    
    // Get enabled/focused/settable - MUST be boolean NSNumber
    CFTypeRef enabledRef = NULL;
    AXUIElementCopyAttributeValue(element, kAXEnabledAttribute, &enabledRef);
    if (enabledRef) {
        if (CFGetTypeID(enabledRef) == CFBooleanGetTypeID()) {
            elementInfo[@"enabled"] = @(CFBooleanGetValue((CFBooleanRef)enabledRef));
        } else {
            elementInfo[@"enabled"] = @YES; // default
        }
        CFRelease(enabledRef);
    } else {
        elementInfo[@"enabled"] = @YES; // default
    }
    
    CFTypeRef focusedRef = NULL;
    AXUIElementCopyAttributeValue(element, kAXFocusedAttribute, &focusedRef);
    if (focusedRef) {
        if (CFGetTypeID(focusedRef) == CFBooleanGetTypeID()) {
            elementInfo[@"focused"] = @(CFBooleanGetValue((CFBooleanRef)focusedRef));
        } else {
            elementInfo[@"focused"] = @NO;
        }
        CFRelease(focusedRef);
    } else {
        elementInfo[@"focused"] = @NO;
    }
    
    // Get settable - use AXUIElementIsAttributeSettable() (kAXSettableAttribute does NOT exist)
    Boolean isSettable = false;
    AXError settableErr = AXUIElementIsAttributeSettable(element, kAXValueAttribute, &isSettable);
    elementInfo[@"settable"] = @(settableErr == kAXErrorSuccess && isSettable);
    
    // Get description (useful metadata)
    CFTypeRef description = NULL;
    AXUIElementCopyAttributeValue(element, kAXDescriptionAttribute, &description);
    if (description) {
        elementInfo[@"description"] = (__bridge NSString*)description ?: @"";
        CFRelease(description);
    }
    
    // Get frame
    CFTypeRef position = NULL;
    CFTypeRef size = NULL;
    AXUIElementCopyAttributeValue(element, kAXPositionAttribute, &position);
    AXUIElementCopyAttributeValue(element, kAXSizeAttribute, &size);
    
    if (position && size) {
        AXValueRef posValue = (AXValueRef)position;
        AXValueRef sizeValue = (AXValueRef)size;
        
        CGPoint point;
        CGSize sz;
        
        if (AXValueGetValue(posValue, kAXValueCGPointType, &point) &&
            AXValueGetValue(sizeValue, kAXValueCGSizeType, &sz)) {
            elementInfo[@"frame"] = @{
                @"x": @(point.x),
                @"y": @(point.y),
                @"width": @(sz.width),
                @"height": @(sz.height)
            };
        }
    }
    if (position) CFRelease(position);
    if (size) CFRelease(size);
    
    // Get actions - use __bridge_transfer to transfer ownership to ARC
    CFArrayRef actions = NULL;
    AXUIElementCopyActionNames(element, &actions);
    if (actions) {
        // __bridge_transfer: transfers CFArrayRef ownership to ARC, no CFRelease needed
        elementInfo[@"actions"] = (__bridge_transfer NSArray*)actions;
    } else {
        elementInfo[@"actions"] = @[];
    }
    
    // Store element index (no storing element reference - it's non-retained)
    elementInfo[@"element_index"] = @(*index);
    [elements addObject:elementInfo];
    
    int currentIndex = *index;
    (*index)++;
    
    // Traverse children
    CFTypeRef children = NULL;
    AXUIElementCopyAttributeValue(element, kAXChildrenAttribute, &children);
    
    if (children) {
        NSArray* childArray = (__bridge NSArray*)children;
        for (id child in childArray) {
            traverseAXElementRecursive((__bridge AXUIElementRef)child, elements, index);
        }
        CFRelease(children);
    }
}

AXUIElementRef findElementByIndex(AXUIElementRef element, int targetIndex, int* currentIndex) {
    // Check if current element is the target
    if (*currentIndex == targetIndex) {
        CFRetain(element);  // Retain so caller can release
        return element;
    }
    
    (*currentIndex)++;
    
    // Search in children
    CFTypeRef children = NULL;
    AXUIElementCopyAttributeValue(element, kAXChildrenAttribute, &children);
    
    AXUIElementRef found = NULL;
    
    if (children) {
        NSArray* childArray = (__bridge NSArray*)children;
        for (id child in childArray) {
            found = findElementByIndex((__bridge AXUIElementRef)child, targetIndex, currentIndex);
            if (found) {
                break;
            }
        }
        CFRelease(children);
    }
    
    return found;
}

NSString* getCurrentTimestamp(void) {
    NSDateFormatter* formatter = [[NSDateFormatter alloc] init];
    [formatter setDateFormat:@"yyyyMMdd-HHmmss"];
    return [formatter stringFromDate:[NSDate date]];
}

UInt16 mapKeyToKeycode(NSString* key) {
    // Simplified keycode mapping for macOS
    if ([key isEqualToString:@"a"]) return 0x00;
    if ([key isEqualToString:@"s"]) return 0x01;
    if ([key isEqualToString:@"d"]) return 0x02;
    if ([key isEqualToString:@"f"]) return 0x03;
    if ([key isEqualToString:@"h"]) return 0x04;
    if ([key isEqualToString:@"g"]) return 0x05;
    if ([key isEqualToString:@"z"]) return 0x06;
    if ([key isEqualToString:@"x"]) return 0x07;
    if ([key isEqualToString:@"c"]) return 0x08;
    if ([key isEqualToString:@"v"]) return 0x09;
    if ([key isEqualToString:@"b"]) return 0x0B;
    if ([key isEqualToString:@"q"]) return 0x0C;
    if ([key isEqualToString:@"w"]) return 0x0D;
    if ([key isEqualToString:@"e"]) return 0x0E;
    if ([key isEqualToString:@"r"]) return 0x0F;
    if ([key isEqualToString:@"y"]) return 0x10;
    if ([key isEqualToString:@"t"]) return 0x11;
    if ([key isEqualToString:@"1"]) return 0x12;
    if ([key isEqualToString:@"2"]) return 0x13;
    if ([key isEqualToString:@"3"]) return 0x14;
    if ([key isEqualToString:@"4"]) return 0x15;
    if ([key isEqualToString:@"6"]) return 0x16;
    if ([key isEqualToString:@"5"]) return 0x17;
    if ([key isEqualToString:@"="]) return 0x18;
    if ([key isEqualToString:@"9"]) return 0x19;
    if ([key isEqualToString:@"7"]) return 0x1A;
    if ([key isEqualToString:@"-"]) return 0x1B;
    if ([key isEqualToString:@"8"]) return 0x1C;
    if ([key isEqualToString:@"0"]) return 0x1D;
    if ([key isEqualToString:@"]"]) return 0x1E;
    if ([key isEqualToString:@"o"]) return 0x1F;
    if ([key isEqualToString:@"u"]) return 0x20;
    if ([key isEqualToString:@"["]) return 0x21;
    if ([key isEqualToString:@"i"]) return 0x22;
    if ([key isEqualToString:@"p"]) return 0x23;
    if ([key isEqualToString:@"return"] || [key isEqualToString:@"enter"]) return 0x24;
    if ([key isEqualToString:@"l"]) return 0x25;
    if ([key isEqualToString:@"j"]) return 0x26;
    if ([key isEqualToString:@"'"]) return 0x27;
    if ([key isEqualToString:@"k"]) return 0x28;
    if ([key isEqualToString:@";"]) return 0x29;
    if ([key isEqualToString:@"\\"]) return 0x2A;
    if ([key isEqualToString:@","]) return 0x2B;
    if ([key isEqualToString:@"/"]) return 0x2C;
    if ([key isEqualToString:@"n"]) return 0x2D;
    if ([key isEqualToString:@"m"]) return 0x2E;
    if ([key isEqualToString:@"."]) return 0x2F;
    if ([key isEqualToString:@"tab"]) return 0x30;
    if ([key isEqualToString:@"space"]) return 0x31;
    if ([key isEqualToString:@"`"]) return 0x32;
    if ([key isEqualToString:@"delete"] || [key isEqualToString:@"backspace"]) return 0x33;
    if ([key isEqualToString:@"escape"]) return 0x35;
    if ([key isEqualToString:@"right"]) return 0x7C;
    if ([key isEqualToString:@"left"]) return 0x7B;
    if ([key isEqualToString:@"down"]) return 0x7D;
    if ([key isEqualToString:@"up"]) return 0x7E;
    
    return 0x31; // Default to space
}
