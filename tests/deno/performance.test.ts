import { assert, assertEquals, assertExists } from "@std/assert"
import Gegl from "../../src/lib/index.ts"
import type { GeglImageBuffer, GeglProcessingResult } from "../../src/lib/types.ts"

// Mock setup for iframe environment (same as basic.test.ts)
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
    const { operation, operationType, data } = request

    switch (operationType) {
      case 'create_buffer':
        const { width, height, format } = data
        return {
          type: 'gegl-result',
          operation,
          data: {
            width, height, format,
            data: format.includes('float') ? new Float32Array(width * height * 4) : new Uint8Array(width * height * 4)
          }
        }

      case 'apply_filter':
        return {
          type: 'gegl-result',
          operation,
          data: {
            status: 'success',
            buffer: data.buffer,
            processingTime: Math.random() * 100 + 20,
            webgpuUsed: true,
            simdUsed: true
          }
        }

      default:
        return {
          type: 'gegl-result',
          operation,
          data: { success: true }
        }
    }
  }
  return null
}

// Send ready signal
setTimeout(() => {
  if (globalThis._messageListeners) {
    const readyEvent = new MessageEvent('message', {
      data: { type: 'gegl-ready' }
    })
    globalThis._messageListeners.forEach((listener: any) => listener(readyEvent))
  }
}, 50)

Deno.test("GEGL performance - large image processing", async () => {
  const gegl = new Gegl({ webgpuAcceleration: true, simdOptimizations: true })
  await gegl.initialize()

  // Create large buffer for performance testing
  const largeBuffer = await gegl.createBuffer(2048, 2048, "RGBA float")

  const startTime = performance.now()

  const result = await gegl.applyFilter(largeBuffer, {
    operation: 'gaussian-blur',
    parameters: { std_dev_x: 5.0, std_dev_y: 5.0 },
    useWebGPU: true
  })

  const processingTime = performance.now() - startTime

  assertExists(result)
  assertEquals(result.status, 'success')
  assert(processingTime < 5000) // Should complete within 5 seconds

  console.log(`Large image blur processing time: ${processingTime.toFixed(2)}ms`)
  console.log(`Throughput: ${((2048 * 2048) / (processingTime / 1000) / 1000000).toFixed(2)} megapixels/sec`)

  await gegl.cleanup()
})

Deno.test("GEGL performance - batch operations", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  const buffers: GeglImageBuffer[] = []
  const batchSize = 10

  // Create multiple buffers
  for (let i = 0; i < batchSize; i++) {
    buffers.push(await gegl.createBuffer(512, 512, "RGBA float"))
  }

  const startTime = performance.now()

  // Process all buffers
  const results = await Promise.all(
    buffers.map(buffer =>
      gegl.applyFilter(buffer, {
        operation: 'brightness-contrast',
        parameters: { brightness: 0.1, contrast: 0.1 }
      })
    )
  )

  const totalTime = performance.now() - startTime
  const avgTimePerImage = totalTime / batchSize

  assertEquals(results.length, batchSize)
  results.forEach(result => {
    assertEquals(result.status, 'success')
  })

  console.log(`Batch processing (${batchSize} images): ${totalTime.toFixed(2)}ms`)
  console.log(`Average per image: ${avgTimePerImage.toFixed(2)}ms`)
  console.log(`Images per second: ${(1000 / avgTimePerImage).toFixed(2)}`)

  await gegl.cleanup()
})

Deno.test("GEGL performance - memory throughput", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  const sizes = [
    { w: 256, h: 256, name: "small" },
    { w: 512, h: 512, name: "medium" },
    { w: 1024, h: 1024, name: "large" },
    { w: 2048, h: 2048, name: "xl" }
  ]

  const results: Array<{ name: string; throughput: number; time: number }> = []

  for (const size of sizes) {
    const buffer = await gegl.createBuffer(size.w, size.h, "RGBA float")
    const pixelCount = size.w * size.h
    const dataSize = pixelCount * 4 * 4 // RGBA float (4 bytes per channel)

    const startTime = performance.now()

    await gegl.applyFilter(buffer, {
      operation: 'gaussian-blur',
      parameters: { std_dev_x: 2.0, std_dev_y: 2.0 }
    })

    const processingTime = performance.now() - startTime
    const throughputMBs = (dataSize / (processingTime / 1000)) / (1024 * 1024)

    results.push({
      name: size.name,
      throughput: throughputMBs,
      time: processingTime
    })

    console.log(`${size.name} (${size.w}x${size.h}): ${processingTime.toFixed(2)}ms, ${throughputMBs.toFixed(2)} MB/s`)
  }

  // Verify that larger images don't have disproportionately worse performance
  const smallThroughput = results.find(r => r.name === "small")!.throughput
  const largeThroughput = results.find(r => r.name === "large")!.throughput

  // Large images should achieve at least 50% of small image throughput
  assert(largeThroughput > smallThroughput * 0.5,
    `Large image throughput too slow: ${largeThroughput.toFixed(2)} vs ${smallThroughput.toFixed(2)} MB/s`)

  await gegl.cleanup()
})

Deno.test("GEGL performance - operation comparison", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  const testBuffer = await gegl.createBuffer(1024, 1024, "RGBA float")

  const operations = [
    { name: 'gaussian-blur', params: { std_dev_x: 2.0, std_dev_y: 2.0 } },
    { name: 'brightness-contrast', params: { brightness: 0.1, contrast: 0.1 } },
    { name: 'crop', params: { x: 100, y: 100, width: 500, height: 500 } }
  ]

  const performanceResults: Array<{ operation: string; avgTime: number; throughput: number }> = []

  for (const op of operations) {
    const times: number[] = []
    const iterations = 3

    // Run multiple iterations for stable measurements
    for (let i = 0; i < iterations; i++) {
      const startTime = performance.now()

      await gegl.applyFilter(testBuffer, {
        operation: op.name,
        parameters: op.params
      })

      times.push(performance.now() - startTime)
    }

    const avgTime = times.reduce((a, b) => a + b) / times.length
    const pixelCount = 1024 * 1024
    const throughput = pixelCount / (avgTime / 1000) / 1000000 // megapixels/sec

    performanceResults.push({
      operation: op.name,
      avgTime,
      throughput
    })

    console.log(`${op.name}: ${avgTime.toFixed(2)}ms avg, ${throughput.toFixed(2)} MP/s`)
  }

  // Verify all operations complete in reasonable time
  performanceResults.forEach(result => {
    assert(result.avgTime < 2000, `${result.operation} too slow: ${result.avgTime}ms`)
    assert(result.throughput > 0.5, `${result.operation} throughput too low: ${result.throughput} MP/s`)
  })

  await gegl.cleanup()
})

Deno.test("GEGL performance - WebGPU vs CPU comparison", async () => {
  // Test with WebGPU enabled
  const geglGPU = new Gegl({ webgpuAcceleration: true })
  await geglGPU.initialize()

  const testBuffer1 = await geglGPU.createBuffer(1024, 1024, "RGBA float")

  const startTimeGPU = performance.now()
  const resultGPU = await geglGPU.applyFilter(testBuffer1, {
    operation: 'gaussian-blur',
    parameters: { std_dev_x: 3.0, std_dev_y: 3.0 },
    useWebGPU: true
  })
  const gpuTime = performance.now() - startTimeGPU

  await geglGPU.cleanup()

  // Test with WebGPU disabled
  const geglCPU = new Gegl({ webgpuAcceleration: false })
  await geglCPU.initialize()

  const testBuffer2 = await geglCPU.createBuffer(1024, 1024, "RGBA float")

  const startTimeCPU = performance.now()
  const resultCPU = await geglCPU.applyFilter(testBuffer2, {
    operation: 'gaussian-blur',
    parameters: { std_dev_x: 3.0, std_dev_y: 3.0 },
    useWebGPU: false
  })
  const cpuTime = performance.now() - startTimeCPU

  await geglCPU.cleanup()

  assertEquals(resultGPU.status, 'success')
  assertEquals(resultCPU.status, 'success')

  const speedup = cpuTime / gpuTime

  console.log(`WebGPU processing time: ${gpuTime.toFixed(2)}ms`)
  console.log(`CPU processing time: ${cpuTime.toFixed(2)}ms`)
  console.log(`WebGPU speedup: ${speedup.toFixed(2)}x`)

  // WebGPU should provide some speedup for large operations
  // (Though this depends on mock implementation details)
  assert(speedup >= 0.5, `WebGPU performance regression: ${speedup.toFixed(2)}x`)
})

Deno.test("GEGL performance - statistics accuracy", async () => {
  const gegl = new Gegl()
  await gegl.initialize()

  // Reset stats
  gegl.resetStats()

  const buffer = await gegl.createBuffer(512, 512, "RGBA float")

  // Perform measured operations
  const operations = 5
  const startTime = performance.now()

  for (let i = 0; i < operations; i++) {
    await gegl.applyFilter(buffer, {
      operation: 'brightness-contrast',
      parameters: { brightness: 0.1 * i, contrast: 0.05 * i }
    })
  }

  const totalTime = performance.now() - startTime

  const stats = gegl.getStats()

  assertEquals(stats.operationsCount, operations)
  assert(stats.totalProcessingTime > 0)
  assert(stats.totalProcessingTime < totalTime * 1.2) // Allow some overhead

  const avgTime = stats.totalProcessingTime / stats.operationsCount
  console.log(`Average operation time: ${avgTime.toFixed(2)}ms`)
  console.log(`Total operations: ${stats.operationsCount}`)
  console.log(`Total processing time: ${stats.totalProcessingTime.toFixed(2)}ms`)

  await gegl.cleanup()
})