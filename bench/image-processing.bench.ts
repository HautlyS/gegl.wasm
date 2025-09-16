import Gegl from "../src/lib/index.ts"
import type { GeglImageBuffer } from "../src/lib/types.ts"

// Setup mock environment (same as tests)
globalThis.document = {
  createElement: (tag: string) => {
    if (tag === 'iframe') {
      return {
        style: {},
        src: '',
        sandbox: '',
        onload: null,
        onerror: null,
        contentWindow: {
          postMessage: () => {
            setTimeout(() => {
              const readyEvent = new MessageEvent('message', {
                data: { type: 'gegl-ready' }
              })
              if (globalThis._messageListeners) {
                globalThis._messageListeners.forEach((listener: any) => listener(readyEvent))
              }
            }, 5)
          }
        }
      }
    }
    return {}
  },
  body: { appendChild: () => {}, removeChild: () => {} }
} as any

globalThis.window = {
  addEventListener: (type: string, listener: any) => {
    if (type === 'message') {
      globalThis._messageListeners = globalThis._messageListeners || []
      globalThis._messageListeners.push(listener)
    }
  },
  removeEventListener: () => {},
  dispatchEvent: () => true
} as any

globalThis.navigator = { gpu: {} } as any

let gegl: Gegl
let smallBuffer: GeglImageBuffer
let mediumBuffer: GeglImageBuffer
let largeBuffer: GeglImageBuffer

// Setup before benchmarks
await (async () => {
  gegl = new Gegl({ webgpuAcceleration: true, simdOptimizations: true })
  await gegl.initialize()

  // Mock successful filter responses
  const originalAddEventListener = globalThis.window.addEventListener
  globalThis.window.addEventListener = (type: string, listener: any) => {
    if (type === 'message') {
      globalThis._messageListeners = globalThis._messageListeners || []
      globalThis._messageListeners.push(listener)

      // Auto-respond to filter operations
      const originalListener = listener
      const mockListener = (event: any) => {
        if (event.data.type === 'gegl-operation' && event.data.operationType === 'apply_filter') {
          setTimeout(() => {
            const mockResult = {
              type: 'gegl-result',
              operation: event.data.operation,
              data: {
                status: 'success',
                buffer: event.data.data.buffer,
                processingTime: Math.random() * 50 + 10, // 10-60ms mock processing
                webgpuUsed: true,
                simdUsed: true
              }
            }
            originalListener({ data: mockResult })
          }, Math.random() * 30 + 5) // 5-35ms mock latency
        }
        return originalListener(event)
      }
      globalThis._messageListeners[globalThis._messageListeners.length - 1] = mockListener
    }
  }

  // Pre-create test buffers
  smallBuffer = await gegl.createBuffer(256, 256, "RGBA float")
  mediumBuffer = await gegl.createBuffer(512, 512, "RGBA float")
  largeBuffer = await gegl.createBuffer(1024, 1024, "RGBA float")

  console.log("🚀 GEGL benchmarks initialized")
})()

Deno.bench("GEGL gaussian blur - small image (256x256)", async () => {
  await gegl.applyFilter(smallBuffer, {
    operation: 'gaussian-blur',
    parameters: { std_dev_x: 2.0, std_dev_y: 2.0 }
  })
})

Deno.bench("GEGL gaussian blur - medium image (512x512)", async () => {
  await gegl.applyFilter(mediumBuffer, {
    operation: 'gaussian-blur',
    parameters: { std_dev_x: 2.0, std_dev_y: 2.0 }
  })
})

Deno.bench("GEGL gaussian blur - large image (1024x1024)", async () => {
  await gegl.applyFilter(largeBuffer, {
    operation: 'gaussian-blur',
    parameters: { std_dev_x: 2.0, std_dev_y: 2.0 }
  })
})

Deno.bench("GEGL brightness-contrast adjustment", async () => {
  await gegl.applyFilter(mediumBuffer, {
    operation: 'brightness-contrast',
    parameters: { brightness: 0.1, contrast: 0.1 }
  })
})

Deno.bench("GEGL color temperature adjustment", async () => {
  await gegl.applyFilter(mediumBuffer, {
    operation: 'color-temperature',
    parameters: { original_temperature: 6500, intended_temperature: 5500 }
  })
})

Deno.bench("GEGL unsharp mask", async () => {
  await gegl.applyFilter(mediumBuffer, {
    operation: 'unsharp-mask',
    parameters: { std_dev: 1.0, scale: 1.5, threshold: 0.05 }
  })
})

Deno.bench("GEGL crop operation", async () => {
  await gegl.applyFilter(largeBuffer, {
    operation: 'crop',
    parameters: { x: 100, y: 100, width: 500, height: 500 }
  })
})

Deno.bench("GEGL noise reduction", async () => {
  await gegl.applyFilter(mediumBuffer, {
    operation: 'noise-reduction',
    parameters: { iterations: 2, strength: 0.8 }
  })
})

Deno.bench("GEGL edge detection", async () => {
  await gegl.applyFilter(smallBuffer, {
    operation: 'edge-laplace',
    parameters: { amount: 1.0, border_behavior: 'clamp' }
  })
})

Deno.bench("GEGL emboss effect", async () => {
  await gegl.applyFilter(smallBuffer, {
    operation: 'emboss',
    parameters: { azimuth: 45, elevation: 30, depth: 20 }
  })
})

Deno.bench("GEGL buffer creation - small", async () => {
  const buffer = await gegl.createBuffer(256, 256, "RGBA float")
  // Ensure buffer is created
  if (buffer.width !== 256) throw new Error("Buffer creation failed")
})

Deno.bench("GEGL buffer creation - medium", async () => {
  const buffer = await gegl.createBuffer(512, 512, "RGBA float")
  if (buffer.width !== 512) throw new Error("Buffer creation failed")
})

Deno.bench("GEGL buffer creation - large", async () => {
  const buffer = await gegl.createBuffer(1024, 1024, "RGBA float")
  if (buffer.width !== 1024) throw new Error("Buffer creation failed")
})

Deno.bench("GEGL buffer duplicate", async () => {
  const duplicate = await gegl.duplicateBuffer(mediumBuffer)
  if (duplicate.width !== mediumBuffer.width) throw new Error("Duplication failed")
})

Deno.bench("GEGL operations list retrieval", async () => {
  const operations = await gegl.getOperations()
  if (operations.length === 0) throw new Error("No operations found")
})

Deno.bench("GEGL node creation and connection", async () => {
  // Mock node creation
  const inputNode = await gegl.createNode('load', { path: 'test.jpg' })
  const blurNode = await gegl.createNode('gaussian-blur', { std_dev_x: 2.0 })
  await gegl.connectNodes(inputNode, blurNode)
})

Deno.bench("GEGL pipeline processing (3 operations)", async () => {
  // Simulate a 3-stage processing pipeline
  let result = await gegl.applyFilter(mediumBuffer, {
    operation: 'brightness-contrast',
    parameters: { brightness: 0.1, contrast: 0.0 }
  })

  result = await gegl.applyFilter(result.buffer!, {
    operation: 'gaussian-blur',
    parameters: { std_dev_x: 1.0, std_dev_y: 1.0 }
  })

  result = await gegl.applyFilter(result.buffer!, {
    operation: 'unsharp-mask',
    parameters: { std_dev: 0.5, scale: 1.2, threshold: 0.03 }
  })

  if (result.status !== 'success') throw new Error("Pipeline failed")
})

Deno.bench("GEGL WebGPU-accelerated convolution", async () => {
  await gegl.applyFilter(largeBuffer, {
    operation: 'convolution-matrix',
    parameters: {
      matrix: [-1, -1, -1, -1, 8, -1, -1, -1, -1], // Edge detection kernel
      divisor: 1,
      offset: 0
    },
    useWebGPU: true
  })
})

Deno.bench("GEGL batch processing (5 small images)", async () => {
  const buffers = await Promise.all([
    gegl.createBuffer(128, 128, "RGBA float"),
    gegl.createBuffer(128, 128, "RGBA float"),
    gegl.createBuffer(128, 128, "RGBA float"),
    gegl.createBuffer(128, 128, "RGBA float"),
    gegl.createBuffer(128, 128, "RGBA float")
  ])

  await Promise.all(
    buffers.map(buffer =>
      gegl.applyFilter(buffer, {
        operation: 'gaussian-blur',
        parameters: { std_dev_x: 1.0, std_dev_y: 1.0 }
      })
    )
  )
})

// Cleanup after benchmarks
globalThis.addEventListener("unload", () => {
  gegl?.cleanup()
  console.log("🧹 GEGL benchmarks cleanup complete")
})