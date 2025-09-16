#!/usr/bin/env -S deno run --allow-read --allow-write

/**
 * Simple GEGL WebAssembly Demo
 * Demonstrates basic functionality with minimal setup
 */

import Gegl from "./src/lib/index.ts"

// Simple mock environment for testing
globalThis.document = {
  createElement: () => ({
    style: {}, src: '', sandbox: '', onload: null, onerror: null,
    contentWindow: { postMessage: () => {} }
  }),
  body: { appendChild: () => {}, removeChild: () => {} }
} as any

globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true
} as any

globalThis.navigator = { gpu: {} } as any

async function simpleDemo() {
  console.log("🎨 Simple GEGL Demo")
  console.log("==================")

  try {
    const gegl = new Gegl({ debug: true })

    console.log("🚀 Initializing GEGL...")

    // Simulate successful initialization
    setTimeout(() => {
      if (globalThis._messageListeners) {
        const event = new MessageEvent('message', {
          data: { type: 'gegl-ready' }
        })
        globalThis._messageListeners.forEach((l: any) => l(event))
      }
    }, 100)

    await gegl.initialize()
    console.log("✅ GEGL ready!")

    // Demo image creation
    console.log("\n📸 Creating test images...")
    const smallImage = await gegl.createBuffer(256, 256, "RGBA float")
    console.log(`• Small image: ${smallImage.width}x${smallImage.height}`)

    // Demo basic operations
    console.log("\n🎛️ Applying filters...")

    // Mock successful responses
    globalThis.window.addEventListener = (type: string, listener: any) => {
      globalThis._messageListeners = globalThis._messageListeners || []
      globalThis._messageListeners.push(listener)

      // Auto-respond to operations
      const mockListener = (event: any) => {
        if (event.data?.type === 'gegl-operation') {
          setTimeout(() => {
            const mockResponse = {
              type: 'gegl-result',
              operation: event.data.operation,
              data: { status: 'success', processingTime: 42.5 }
            }
            listener({ data: mockResponse })
          }, 20)
        }
        return listener(event)
      }
      globalThis._messageListeners[globalThis._messageListeners.length - 1] = mockListener
    }

    const blurResult = await gegl.applyFilter(smallImage, {
      operation: 'gaussian-blur',
      parameters: { std_dev_x: 2.0, std_dev_y: 2.0 }
    })

    console.log(`✓ Blur applied: ${blurResult.processingTime}ms`)

    // Show stats
    const stats = gegl.getStats()
    console.log(`\n📊 Stats: ${stats.operationsCount} operations`)

    await gegl.cleanup()
    console.log("🧹 Cleanup complete")

  } catch (error) {
    console.error("❌ Demo failed:", error.message)
  }

  console.log("\n✨ Simple demo complete!")
}

if (import.meta.main) {
  await simpleDemo()
}