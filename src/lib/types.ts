/**
 * Type definitions for GEGL WebAssembly
 * Copyright (c) 2003-2024 GEGL Contributors
 * Copyright (c) 2025 Superstruct Ltd, New Zealand
 * Licensed under GPL-3+
 */

export interface GeglOptions {
  /** Enable SIMD optimizations (default: true) */
  simdOptimizations?: boolean
  /** Enable WebGPU acceleration (default: true) */
  webgpuAcceleration?: boolean
  /** Maximum memory in MB (default: 512) */
  maxMemoryMB?: number
  /** Canvas element for rendering (iframe only) */
  canvas?: HTMLCanvasElement
  /** Debug mode (default: false) */
  debug?: boolean
}

export interface GeglImageBuffer {
  /** Buffer width in pixels */
  width: number
  /** Buffer height in pixels */
  height: number
  /** Buffer format (e.g., "RGBA float", "RGB u8") */
  format: string
  /** Raw buffer data */
  data: Uint8Array | Float32Array
  /** Babl format pointer (internal) */
  bablFormat?: number
}

export interface GeglRectangle {
  x: number
  y: number
  width: number
  height: number
}

export interface GeglNode {
  /** Node operation type */
  operation: string
  /** Node properties */
  properties: Record<string, any>
  /** Internal node pointer */
  nodePtr: number
}

export interface GeglGraph {
  /** Graph nodes */
  nodes: GeglNode[]
  /** Graph connections */
  connections: Array<{
    from: number
    to: number
    fromPad?: string
    toPad?: string
  }>
}

export interface GeglOperation {
  /** Operation name */
  name: string
  /** Operation description */
  description: string
  /** Operation categories */
  categories: string[]
  /** Operation properties */
  properties: Array<{
    name: string
    type: string
    description: string
    defaultValue?: any
    range?: [number, number]
  }>
}

export interface GeglProcessingResult {
  /** Processing status */
  status: 'success' | 'error' | 'processing'
  /** Result buffer (if successful) */
  buffer?: GeglImageBuffer
  /** Error message (if failed) */
  error?: string
  /** Processing time in milliseconds */
  processingTime?: number
  /** GPU acceleration used */
  webgpuUsed?: boolean
  /** SIMD optimization used */
  simdUsed?: boolean
}

export interface GeglFilterOptions {
  /** Filter operation name */
  operation: string
  /** Filter parameters */
  parameters: Record<string, any>
  /** Processing region (optional) */
  region?: GeglRectangle
  /** Use WebGPU acceleration */
  useWebGPU?: boolean
  /** Progress callback */
  onProgress?: (progress: number) => void
}

export interface GeglStats {
  /** Total operations performed */
  operationsCount: number
  /** Total processing time */
  totalProcessingTime: number
  /** GPU processing time */
  gpuProcessingTime: number
  /** Memory usage in bytes */
  memoryUsage: number
  /** Cache efficiency */
  cacheHitRatio: number
}

export interface GeglColorProfile {
  /** Profile name */
  name: string
  /** Profile description */
  description: string
  /** ICC profile data */
  iccData?: Uint8Array
}

export interface GeglExportOptions {
  /** Output format */
  format: 'png' | 'jpeg' | 'webp' | 'tiff' | 'raw'
  /** Output quality (for lossy formats) */
  quality?: number
  /** Color profile */
  colorProfile?: GeglColorProfile
  /** Export region */
  region?: GeglRectangle
  /** Metadata to include */
  metadata?: Record<string, string>
}

export interface GeglImageInfo {
  /** Image width */
  width: number
  /** Image height */
  height: number
  /** Image format */
  format: string
  /** Color space */
  colorSpace: string
  /** Bit depth */
  bitDepth: number
  /** Has alpha channel */
  hasAlpha: boolean
  /** File size in bytes */
  fileSize?: number
  /** Metadata */
  metadata?: Record<string, string>
}

// WebGPU-specific types for GEGL operations
export interface GeglWebGPUContext {
  /** WebGPU device */
  device: GPUDevice
  /** Compute pipeline for image operations */
  computePipelines: Map<string, GPUComputePipeline>
  /** Buffer for image data transfer */
  imageBuffers: Map<string, GPUBuffer>
  /** Memory allocator */
  memoryAllocator: {
    allocate: (size: number) => GPUBuffer
    deallocate: (buffer: GPUBuffer) => void
  }
}

// SIMD-accelerated operation types
export interface GeglSIMDOperations {
  /** SIMD-accelerated convolution */
  convolution: (buffer: GeglImageBuffer, kernel: Float32Array) => GeglImageBuffer
  /** SIMD-accelerated color transform */
  colorTransform: (buffer: GeglImageBuffer, matrix: Float32Array) => GeglImageBuffer
  /** SIMD-accelerated blur */
  blur: (buffer: GeglImageBuffer, radius: number) => GeglImageBuffer
  /** SIMD-accelerated threshold */
  threshold: (buffer: GeglImageBuffer, threshold: number) => GeglImageBuffer
}

// Event types for iframe communication
export interface GeglIframeMessage {
  type: 'gegl-operation' | 'gegl-ready' | 'gegl-error' | 'gegl-progress'
  operation?: string
  data?: any
  error?: string
  progress?: number
  transferList?: Transferable[]
}

// Performance monitoring
export interface GeglPerformanceMetrics {
  /** Operations per second */
  operationsPerSecond: number
  /** Average processing time per operation */
  averageProcessingTime: number
  /** Memory bandwidth utilization */
  memoryBandwidth: number
  /** GPU utilization percentage */
  gpuUtilization?: number
  /** Cache hit ratio */
  cacheHitRatio: number
}

// Type guards
export function isGeglImageBuffer(obj: any): obj is GeglImageBuffer {
  return obj &&
         typeof obj.width === 'number' &&
         typeof obj.height === 'number' &&
         typeof obj.format === 'string' &&
         (obj.data instanceof Uint8Array || obj.data instanceof Float32Array)
}

export function isGeglProcessingResult(obj: any): obj is GeglProcessingResult {
  return obj &&
         typeof obj.status === 'string' &&
         ['success', 'error', 'processing'].includes(obj.status)
}