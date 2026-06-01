#!/bin/bash

# Build script for WorkBuddyComputerUseHelper
# This script compiles the Objective-C helper tool for Computer Use functionality
# Note: The Swift version has compilation issues due to a system-level module conflict
#       Use the Objective-C version instead for now.

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OBJ_C_FILE="$SCRIPT_DIR/WorkBuddyComputerUseHelper.m"
OUTPUT_FILE="$SCRIPT_DIR/WorkBuddyComputerUseHelper"

echo "Building WorkBuddyComputerUseHelper (Objective-C version)..."
echo "Source: $OBJ_C_FILE"
echo "Output: $OUTPUT_FILE"
echo ""

# Compile the Objective-C file
clang "$OBJ_C_FILE" \
    -framework Cocoa \
    -framework ApplicationServices \
    -framework CoreGraphics \
    -ObjC \
    -o "$OUTPUT_FILE"

if [ $? -eq 0 ]; then
    echo ""
    echo "✅ Build successful!"
    echo "Binary: $OUTPUT_FILE"
    echo ""
    echo "Usage:"
    echo "  echo '{\"action\":\"list_apps\"}' | $OUTPUT_FILE"
    echo ""
    echo "Or run interactively:"
    echo "  $OUTPUT_FILE"
    echo "  {\"action\":\"list_apps\"}"
    echo "  Ctrl+D to exit"
    echo ""
    echo "Note: Swift version (WorkBuddyComputerUseHelper.swift) has system-level"
    echo "      module conflicts. Use the Obj-C version for production."
else
    echo ""
    echo "❌ Build failed!"
    exit 1
fi

# Optional: Try to compile Swift version (may fail due to system issues)
echo ""
echo "Attempting to compile Swift version (optional)..."
if swiftc "$SCRIPT_DIR/WorkBuddyComputerUseHelper.swift" \
    -o "$SCRIPT_DIR/WorkBuddyComputerUseHelper-swift" 2>/dev/null; then
    echo "✅ Swift version compiled successfully!"
    echo "Binary: $SCRIPT_DIR/WorkBuddyComputerUseHelper-swift"
else
    echo "⚠️  Swift version compilation failed (known system issue)"
    echo "   This is due to a module conflict in Xcode Command Line Tools."
    echo "   To fix: sudo rm -rf /Library/Developer/CommandLineTools && xcode-select --install"
fi
