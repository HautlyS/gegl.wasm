/**
 * WebAssembly port of GEGL (Generic Graphics Library)
 * Copyright (c) 2003-2024 GEGL Contributors
 * Copyright (c) 2025 Superstruct Ltd, New Zealand
 * Licensed under GPL-3+
 *
 * GEGL provides a graph-based image processing framework with advanced
 * compositing operations, color management, and non-destructive editing.
 */

import type {
  GeglOptions,
  GeglImageBuffer,
  GeglRectangle,
  GeglNode,
  GeglGraph,
  GeglOperation,
  GeglProcessingResult,
  GeglFilterOptions,
  GeglStats,
  GeglExportOptions,
  GeglImageInfo,
  GeglWebGPUContext,
  GeglSIMDOperations,
  GeglIframeMessage,
  GeglPerformanceMetrics
} from './types.ts'

/**
 * GEGL WebAssembly Wrapper
 *
 * Due to GPL-3+ licensing, GEGL runs in iframe isolation.
 * This class provides the interface for communicating with the
 * GEGL iframe via postMessage APIs.
 */
export default class Gegl {
  private iframe: HTMLIFrameElement | null = null
  private initialized = false
  private pendingOperations = new Map<string, {
    resolve: (result: any) => void
    reject: (error: Error) => void
  }>()
  private operationCounter = 0
  private stats: GeglStats = {
    operationsCount: 0,
    totalProcessingTime: 0,
    gpuProcessingTime: 0,
    memoryUsage: 0,
    cacheHitRatio: 0
  }

  constructor(private options: GeglOptions = {}) {
    this.options = {
      simdOptimizations: true,
      webgpuAcceleration: true,
      maxMemoryMB: 512,
      debug: false,
      ...options
    }
  }

  /**
   * Initialize GEGL in iframe isolation
   */
  async initialize(): Promise<void> {
    if (this.initialized) return

    // WebGPU is mandatory - fail fast if unavailable
    if (this.options.webgpuAcceleration && !navigator.gpu) {
      throw new Error('WebGPU required but not available')
    }

    await this.setupIframe()
    await this.waitForReady()

    this.initialized = true
  }

  /**
   * Setup GPL-isolated iframe
   */
  private async setupIframe(): Promise<void> {
    this.iframe = document.createElement('iframe')
    this.iframe.style.display = 'none'
    this.iframe.src = this.getIframeSrc()
    this.iframe.sandbox = 'allow-scripts allow-same-origin'

    // Setup message handling
    window.addEventListener('message', this.handleIframeMessage.bind(this))

    document.body.appendChild(this.iframe)

    return new Promise((resolve, reject) => {
      this.iframe!.onload = () => resolve()
      this.iframe!.onerror = () => reject(new Error('Failed to load GEGL iframe'))
    })
  }

  private getIframeSrc(): string {
    // Production: Use dedicated GEGL domain for GPL isolation
    if (typeof globalThis.Deno === 'undefined') {
      return 'https://gegl.discere.cloud/gegl.html'
    }
    // Development: Local iframe
    return new URL('../../install/iframe/gegl.html', import.meta.url).href
  }

  /**
   * Wait for GEGL iframe to be ready
   */
  private async waitForReady(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('GEGL iframe initialization timeout'))
      }, 30000)

      const checkReady = (event: MessageEvent) => {
        if (event.data.type === 'gegl-ready') {
          clearTimeout(timeout)
          window.removeEventListener('message', checkReady)
          resolve()
        }
      }

      window.addEventListener('message', checkReady)
    })
  }

  /**
   * Handle messages from GEGL iframe
   */
  private handleIframeMessage(event: MessageEvent<GeglIframeMessage>): void {
    const { type, operation, data, error, progress } = event.data

    switch (type) {
      case 'gegl-ready':
        // Handled in waitForReady
        break

      case 'gegl-error':
        this.handleOperationError(operation || 'unknown', error || 'Unknown error')
        break

      case 'gegl-progress':
        this.handleOperationProgress(operation || 'unknown', progress || 0)
        break

      default:
        if (operation) {
          this.handleOperationResult(operation, data)
        }
    }
  }

  private handleOperationError(operation: string, error: string): void {
    const pending = this.pendingOperations.get(operation)
    if (pending) {
      pending.reject(new Error(error))
      this.pendingOperations.delete(operation)
    }
  }

  private handleOperationProgress(operation: string, progress: number): void {
    // Could emit progress events here
    if (this.options.debug) {
      console.log(`GEGL operation ${operation}: ${progress}% complete`)
    }
  }

  private handleOperationResult(operation: string, data: any): void {
    const pending = this.pendingOperations.get(operation)
    if (pending) {
      pending.resolve(data)
      this.pendingOperations.delete(operation)
    }
  }

  /**
   * Send operation to GEGL iframe
   */
  private async sendOperation(operation: string, data: any, transferList?: Transferable[]): Promise<any> {
    if (!this.iframe) {
      throw new Error('GEGL not initialized')
    }

    const operationId = `${operation}_${this.operationCounter++}`

    return new Promise((resolve, reject) => {
      this.pendingOperations.set(operationId, { resolve, reject })

      this.iframe!.contentWindow?.postMessage({
        type: 'gegl-operation',
        operation: operationId,
        operationType: operation,
        data
      }, '*', transferList)

      // Timeout after 60 seconds
      setTimeout(() => {
        if (this.pendingOperations.has(operationId)) {
          this.pendingOperations.delete(operationId)
          reject(new Error(`Operation ${operation} timeout`))
        }
      }, 60000)
    })
  }

  /**
   * Load image from file data
   */
  async loadImage(imageData: Uint8Array, filename?: string): Promise<GeglImageBuffer> {
    const startTime = performance.now()

    const result = await this.sendOperation('load_image', {
      imageData,
      filename
    }, [imageData.buffer])

    this.updateStats('load_image', performance.now() - startTime)
    return result
  }

  /**
   * Get image information without loading pixel data
   */
  async getImageInfo(imageData: Uint8Array): Promise<GeglImageInfo> {
    return await this.sendOperation('get_image_info', { imageData }, [imageData.buffer])
  }

  /**
   * Apply filter to image buffer
   */
  async applyFilter(
    buffer: GeglImageBuffer,
    options: GeglFilterOptions
  ): Promise<GeglProcessingResult> {
    const startTime = performance.now()

    const result = await this.sendOperation('apply_filter', {
      buffer,
      options
    }, [buffer.data.buffer])

    this.updateStats('apply_filter', performance.now() - startTime)
    return result
  }

  /**
   * Process graph of operations
   */
  async processGraph(
    graph: GeglGraph,
    inputBuffer: GeglImageBuffer
  ): Promise<GeglProcessingResult> {
    const startTime = performance.now()

    const result = await this.sendOperation('process_graph', {
      graph,
      inputBuffer
    }, [inputBuffer.data.buffer])

    this.updateStats('process_graph', performance.now() - startTime)
    return result
  }

  /**
   * Create new node with operation
   */
  async createNode(operation: string, properties: Record<string, any> = {}): Promise<GeglNode> {
    return await this.sendOperation('create_node', {
      operation,
      properties
    })
  }

  /**
   * Connect two nodes
   */
  async connectNodes(
    fromNode: GeglNode,
    toNode: GeglNode,
    fromPad?: string,
    toPad?: string
  ): Promise<void> {
    await this.sendOperation('connect_nodes', {
      fromNode: fromNode.nodePtr,
      toNode: toNode.nodePtr,
      fromPad,
      toPad
    })
  }

  /**
   * Process single node
   */
  async processNode(
    node: GeglNode,
    inputBuffer: GeglImageBuffer,
    region?: GeglRectangle
  ): Promise<GeglProcessingResult> {
    const startTime = performance.now()

    const result = await this.sendOperation('process_node', {
      nodePtr: node.nodePtr,
      inputBuffer,
      region
    }, [inputBuffer.data.buffer])

    this.updateStats('process_node', performance.now() - startTime)
    return result
  }

  /**
   * Export image buffer to file format
   */
  async exportImage(
    buffer: GeglImageBuffer,
    options: GeglExportOptions
  ): Promise<Uint8Array> {
    const startTime = performance.now()

    const result = await this.sendOperation('export_image', {
      buffer,
      options
    }, [buffer.data.buffer])

    this.updateStats('export_image', performance.now() - startTime)
    return new Uint8Array(result.imageData)
  }

  /**
   * Get list of available operations
   */
  async getOperations(): Promise<GeglOperation[]> {
    return await this.sendOperation('get_operations', {})
  }

  /**
   * Get operation details
   */
  async getOperationInfo(operationName: string): Promise<GeglOperation> {
    return await this.sendOperation('get_operation_info', { operationName })
  }

  /**
   * Create empty buffer with specified dimensions
   */
  async createBuffer(
    width: number,
    height: number,
    format: string = "RGBA float"
  ): Promise<GeglImageBuffer> {
    return await this.sendOperation('create_buffer', {
      width,
      height,
      format
    })
  }

  /**
   * Get region of buffer
   */
  async getBufferRegion(
    buffer: GeglImageBuffer,
    region: GeglRectangle,
    format?: string
  ): Promise<GeglImageBuffer> {
    return await this.sendOperation('get_buffer_region', {
      buffer,
      region,
      format
    })
  }

  /**
   * Set region of buffer
   */
  async setBufferRegion(
    buffer: GeglImageBuffer,
    region: GeglRectangle,
    data: Uint8Array | Float32Array
  ): Promise<void> {
    await this.sendOperation('set_buffer_region', {
      buffer,
      region,
      data
    }, [data.buffer])
  }

  /**
   * Duplicate buffer
   */
  async duplicateBuffer(buffer: GeglImageBuffer): Promise<GeglImageBuffer> {
    return await this.sendOperation('duplicate_buffer', { buffer })
  }

  /**
   * Clear buffer to color
   */
  async clearBuffer(
    buffer: GeglImageBuffer,
    color: [number, number, number, number] = [0, 0, 0, 0]
  ): Promise<void> {
    await this.sendOperation('clear_buffer', { buffer, color })
  }

  /**
   * Get processing statistics
   */
  getStats(): GeglStats {
    return { ...this.stats }
  }

  /**
   * Get performance metrics
   */
  async getPerformanceMetrics(): Promise<GeglPerformanceMetrics> {
    const result = await this.sendOperation('get_performance_metrics', {})
    return result
  }

  /**
   * Reset statistics
   */
  resetStats(): void {
    this.stats = {
      operationsCount: 0,
      totalProcessingTime: 0,
      gpuProcessingTime: 0,
      memoryUsage: 0,
      cacheHitRatio: 0
    }
  }

  /**
   * Check if initialized
   */
  isInitialized(): boolean {
    return this.initialized
  }

  /**
   * Cleanup resources
   */
  async cleanup(): Promise<void> {
    if (this.iframe) {
      await this.sendOperation('cleanup', {})
      document.body.removeChild(this.iframe)
      this.iframe = null
    }

    this.pendingOperations.clear()
    this.initialized = false
  }

  private updateStats(operation: string, processingTime: number): void {
    this.stats.operationsCount++
    this.stats.totalProcessingTime += processingTime
  }
}

// Export types
export * from './types.ts'