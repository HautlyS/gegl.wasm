import { assert, assertEquals, assertExists, assertRejects } from "@std/assert"
import Gegl from "../../src/lib/index.ts"
import type { GeglImageBuffer, GeglProcessingResult } from "../../src/lib/types.ts"

// Mock iframe for testing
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
          postMessage: (data: any) => {
            // Simulate GEGL iframe responses for testing
            setTimeout(() => {
              const mockMessage = createMockResponse(data)
              if (mockMessage) {
                window.dispatchEvent(new MessageEvent('message', { data: mockMessage }))
              }
            }, 10)
          }
        }
      }
    }
    return {}
  },
  body: {
    appendChild: () => {},
    removeChild: () => {}
  }
} as any

globalThis.window = {
  addEventListener: (type: string, listener: any) => {
    if (type === 'message') {
      globalThis._messageListeners = globalThis._messageListeners || []
      globalThis._messageListeners.push(listener)
    }
  },
  removeEventListener: (type: string, listener: any) => {
    if (globalThis._messageListeners) {
      const index = globalThis._messageListeners.indexOf(listener)
      if (index > -1) globalThis._messageListeners.splice(index, 1)
    }
  },
  dispatchEvent: (event: any) => {
    if (event.type === 'message' && globalThis._messageListeners) {
      globalThis._messageListeners.forEach((listener: any) => listener(event))
    }
    return true
  }
} as any

globalThis.navigator = {
  gpu: {} // Mock WebGPU availability
} as any

// Mock response generator
function createMockResponse(request: any): any {
  if (request.type === 'gegl-operation') {
    if (request.operationType === 'get_operations') {
      return {
        type: 'gegl-result',
        operation: request.operation,
        data: [
          { name: 'gaussian-blur', description: 'Gaussian blur filter', categories: ['blur'] },
          { name: 'brightness-contrast', description: 'Brightness/contrast adjustment', categories: ['color'] },
          { name: 'crop', description: 'Crop image', categories: ['transform'] }
        ]
      }
    } else if (request.operationType === 'create_buffer') {
      const { width, height, format } = request.data
      return {
        type: 'gegl-result',
        operation: request.operation,
        data: {
          width,
          height,
          format,
          data: new Float32Array(width * height * 4) // RGBA float
        }
      }
    } else if (request.operationType === 'apply_filter') {
      return {
        type: 'gegl-result',
        operation: request.operation,
        data: {
          status: 'success',
          buffer: request.data.buffer,
          processingTime: 42.5,
          webgpuUsed: true,
          simdUsed: true
        }
      }
    }
  } else if (request.operation && request.operation.includes('ready_check')) {
    return { type: 'gegl-ready', functions: ['load_image', 'apply_filter', 'export_image'] }
  }

  return null
}

// Setup ready response
setTimeout(() => {
  if (globalThis._messageListeners) {
    const readyEvent = new MessageEvent('message', {
      data: { type: 'gegl-ready', functions: ['load_image', 'apply_filter', 'export_image'] }
    })
    globalThis._messageListeners.forEach((listener: any) => listener(readyEvent))
  }
}, 50)

Deno.test("GEGL initialization", async () => {
  const gegl = new Gegl({ debug: true })

  // Should not be initialized initially
  assert(!gegl.isInitialized())

  // Initialize should succeed
  await gegl.initialize()
  assert(gegl.isInitialized())

  await gegl.cleanup()
})

Deno.test("GEGL fails without WebGPU when required", async () => {
  // Temporarily remove WebGPU support
  const originalGpu = globalThis.navigator.gpu
  globalThis.navigator.gpu = undefined

  const gegl = new Gegl({ webgpuAcceleration: true })

  await assertRejects(
    () => gegl.initialize(),
    Error,
    "WebGPU required but not available"
  )

  // Restore WebGPU
  globalThis.navigator.gpu = originalGpu
})

Deno.test("GEGL operations list", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  const operations = await gegl.getOperations()

  assertExists(operations)
  assert(Array.isArray(operations))
  assert(operations.length > 0)

  // Check structure of operations
  const blur = operations.find(op => op.name === 'gaussian-blur')
  assertExists(blur)
  assertEquals(blur.name, 'gaussian-blur')
  assertEquals(blur.description, 'Gaussian blur filter')

  await gegl.cleanup()
})

Deno.test("GEGL buffer creation", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  const buffer = await gegl.createBuffer(800, 600, "RGBA float")

  assertExists(buffer)
  assertEquals(buffer.width, 800)
  assertEquals(buffer.height, 600)
  assertEquals(buffer.format, "RGBA float")
  assertExists(buffer.data)
  assert(buffer.data instanceof Float32Array)
  assertEquals(buffer.data.length, 800 * 600 * 4) // RGBA channels

  await gegl.cleanup()
})

Deno.test("GEGL filter application", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  // Create test buffer
  const buffer = await gegl.createBuffer(256, 256, "RGBA float")

  // Apply gaussian blur filter
  const result = await gegl.applyFilter(buffer, {
    operation: 'gaussian-blur',
    parameters: { std_dev_x: 2.0, std_dev_y: 2.0 }
  })

  assertExists(result)
  assertEquals(result.status, 'success')
  assertExists(result.buffer)
  assert(typeof result.processingTime === 'number')
  assertEquals(result.webgpuUsed, true)
  assertEquals(result.simdUsed, true)

  await gegl.cleanup()
})

Deno.test("GEGL statistics tracking", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  // Initial stats should be zero
  let stats = gegl.getStats()
  assertEquals(stats.operationsCount, 0)
  assertEquals(stats.totalProcessingTime, 0)

  // Perform some operations
  await gegl.getOperations()
  const buffer = await gegl.createBuffer(100, 100)
  await gegl.applyFilter(buffer, {
    operation: 'brightness-contrast',
    parameters: { brightness: 0.1, contrast: 0.0 }
  })

  // Stats should be updated
  stats = gegl.getStats()
  assert(stats.operationsCount > 0)
  assert(stats.totalProcessingTime > 0)

  // Reset stats
  gegl.resetStats()
  stats = gegl.getStats()
  assertEquals(stats.operationsCount, 0)
  assertEquals(stats.totalProcessingTime, 0)

  await gegl.cleanup()
})

Deno.test("GEGL error handling", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  // Try to use gegl before cleanup should work
  await gegl.getOperations()

  await gegl.cleanup()

  // Try to use gegl after cleanup should fail
  await assertRejects(
    () => gegl.getOperations(),
    Error,
    "GEGL not initialized"
  )
})

Deno.test("GEGL node operations", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  // Mock node creation responses
  const originalCreateMock = createMockResponse
  globalThis.createMockResponse = (request: any) => {
    if (request.operationType === 'create_node') {
      return {
        type: 'gegl-result',
        operation: request.operation,
        data: {
          operation: request.data.operation,
          properties: request.data.properties,
          nodePtr: Math.floor(Math.random() * 1000000)
        }
      }
    }
    return originalCreateMock(request)
  }

  try {
    // Create input and filter nodes
    const inputNode = await gegl.createNode('load', { path: 'test.jpg' })
    const blurNode = await gegl.createNode('gaussian-blur', { std_dev_x: 2.0 })

    assertExists(inputNode)
    assertEquals(inputNode.operation, 'load')
    assert(typeof inputNode.nodePtr === 'number')

    assertExists(blurNode)
    assertEquals(blurNode.operation, 'gaussian-blur')
    assertEquals(blurNode.properties.std_dev_x, 2.0)

    // Connect nodes (mock)
    await gegl.connectNodes(inputNode, blurNode)
  } finally {
    globalThis.createMockResponse = originalCreateMock
    await gegl.cleanup()
  }
})

Deno.test("GEGL memory management", async () => {
  const gegl = new Gegl({ maxMemoryMB: 256 })
  await gegl.initialize()

  // Create multiple buffers to test memory handling
  const buffers: GeglImageBuffer[] = []

  for (let i = 0; i < 5; i++) {
    const buffer = await gegl.createBuffer(256, 256, "RGBA float")
    buffers.push(buffer)
  }

  assertEquals(buffers.length, 5)

  // All buffers should be valid
  buffers.forEach(buffer => {
    assertEquals(buffer.width, 256)
    assertEquals(buffer.height, 256)
    assertExists(buffer.data)
  })

  await gegl.cleanup()
})

Deno.test("GEGL color format support", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  const formats = ["RGBA float", "RGB u8", "Y float", "RGBA u8"]

  for (const format of formats) {
    const buffer = await gegl.createBuffer(64, 64, format)

    assertExists(buffer)
    assertEquals(buffer.format, format)
    assertEquals(buffer.width, 64)
    assertEquals(buffer.height, 64)

    // Data size should match format expectations
    if (format.includes("RGBA")) {
      if (format.includes("float")) {
        assert(buffer.data instanceof Float32Array)
        assertEquals(buffer.data.length, 64 * 64 * 4)
      } else {
        assert(buffer.data instanceof Uint8Array || buffer.data instanceof Float32Array)
      }
    }
  }

  await gegl.cleanup()
})