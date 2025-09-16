/*
 * GEGL SIMD Optimizations for WebAssembly
 * Copyright (c) 2003-2024 GEGL Contributors
 * Copyright (c) 2025 Superstruct Ltd, New Zealand
 * Licensed under GPL-3+
 *
 * SIMD-accelerated implementations of core GEGL operations using WASM SIMD128
 */

#include <wasm_simd128.h>
#include <emscripten/emscripten.h>
#include <stdbool.h>
#include <string.h>
#include <math.h>

// SIMD feature detection
EMSCRIPTEN_KEEPALIVE
bool gegl_simd_available() {
#ifdef __wasm_simd128__
    return true;
#else
    return false;
#endif
}

// SIMD-accelerated Gaussian blur (horizontal pass)
EMSCRIPTEN_KEEPALIVE
void gegl_simd_gaussian_blur_horizontal(
    const float* input,
    float* output,
    uint32_t width,
    uint32_t height,
    const float* kernel,
    uint32_t kernel_size
) {
    const uint32_t kernel_half = kernel_size / 2;

    for (uint32_t y = 0; y < height; y++) {
        const float* input_row = input + y * width * 4;
        float* output_row = output + y * width * 4;

        uint32_t x = 0;

        // SIMD processing - 4 pixels at a time
        for (; x + 3 < width; x += 4) {
            v128_t sum_r = wasm_f32x4_splat(0.0f);
            v128_t sum_g = wasm_f32x4_splat(0.0f);
            v128_t sum_b = wasm_f32x4_splat(0.0f);
            v128_t sum_a = wasm_f32x4_splat(0.0f);
            v128_t weight_sum = wasm_f32x4_splat(0.0f);

            // Convolution across kernel
            for (uint32_t k = 0; k < kernel_size; k++) {
                v128_t weight_vec = wasm_f32x4_splat(kernel[k]);
                weight_sum = wasm_f32x4_add(weight_sum, weight_vec);

                // Sample 4 pixels with boundary clamping
                v128_t pixel_r, pixel_g, pixel_b, pixel_a;

                for (int i = 0; i < 4; i++) {
                    int sample_x = (int)(x + i) + (int)k - (int)kernel_half;
                    sample_x = sample_x < 0 ? 0 : (sample_x >= (int)width ? (int)width - 1 : sample_x);

                    const float* pixel = input_row + sample_x * 4;
                    float pixel_values[4] = { pixel[0], pixel[1], pixel[2], pixel[3] };

                    // Insert into SIMD vectors
                    if (i == 0) {
                        pixel_r = wasm_f32x4_make(pixel_values[0], 0, 0, 0);
                        pixel_g = wasm_f32x4_make(pixel_values[1], 0, 0, 0);
                        pixel_b = wasm_f32x4_make(pixel_values[2], 0, 0, 0);
                        pixel_a = wasm_f32x4_make(pixel_values[3], 0, 0, 0);
                    } else {
                        pixel_r = wasm_f32x4_replace_lane(pixel_r, i, pixel_values[0]);
                        pixel_g = wasm_f32x4_replace_lane(pixel_g, i, pixel_values[1]);
                        pixel_b = wasm_f32x4_replace_lane(pixel_b, i, pixel_values[2]);
                        pixel_a = wasm_f32x4_replace_lane(pixel_a, i, pixel_values[3]);
                    }
                }

                // Accumulate weighted values
                sum_r = wasm_f32x4_add(sum_r, wasm_f32x4_mul(pixel_r, weight_vec));
                sum_g = wasm_f32x4_add(sum_g, wasm_f32x4_mul(pixel_g, weight_vec));
                sum_b = wasm_f32x4_add(sum_b, wasm_f32x4_mul(pixel_b, weight_vec));
                sum_a = wasm_f32x4_add(sum_a, wasm_f32x4_mul(pixel_a, weight_vec));
            }

            // Normalize by weight sum
            v128_t result_r = wasm_f32x4_div(sum_r, weight_sum);
            v128_t result_g = wasm_f32x4_div(sum_g, weight_sum);
            v128_t result_b = wasm_f32x4_div(sum_b, weight_sum);
            v128_t result_a = wasm_f32x4_div(sum_a, weight_sum);

            // Store results
            for (int i = 0; i < 4 && x + i < width; i++) {
                output_row[(x + i) * 4 + 0] = wasm_f32x4_extract_lane(result_r, i);
                output_row[(x + i) * 4 + 1] = wasm_f32x4_extract_lane(result_g, i);
                output_row[(x + i) * 4 + 2] = wasm_f32x4_extract_lane(result_b, i);
                output_row[(x + i) * 4 + 3] = wasm_f32x4_extract_lane(result_a, i);
            }
        }

        // Handle remaining pixels (scalar fallback)
        for (; x < width; x++) {
            float sum_r = 0.0f, sum_g = 0.0f, sum_b = 0.0f, sum_a = 0.0f;
            float weight_sum = 0.0f;

            for (uint32_t k = 0; k < kernel_size; k++) {
                int sample_x = (int)x + (int)k - (int)kernel_half;
                sample_x = sample_x < 0 ? 0 : (sample_x >= (int)width ? (int)width - 1 : sample_x);

                const float* pixel = input_row + sample_x * 4;
                float weight = kernel[k];

                sum_r += pixel[0] * weight;
                sum_g += pixel[1] * weight;
                sum_b += pixel[2] * weight;
                sum_a += pixel[3] * weight;
                weight_sum += weight;
            }

            output_row[x * 4 + 0] = sum_r / weight_sum;
            output_row[x * 4 + 1] = sum_g / weight_sum;
            output_row[x * 4 + 2] = sum_b / weight_sum;
            output_row[x * 4 + 3] = sum_a / weight_sum;
        }
    }
}

// SIMD-accelerated brightness/contrast adjustment
EMSCRIPTEN_KEEPALIVE
void gegl_simd_brightness_contrast(
    const float* input,
    float* output,
    uint32_t width,
    uint32_t height,
    float brightness,
    float contrast
) {
    const size_t pixel_count = width * height;
    const size_t total_floats = pixel_count * 4; // RGBA

    // Calculate contrast factor
    const float contrast_factor = tanf((contrast + 1.0f) * M_PI / 4.0f);

    v128_t brightness_vec = wasm_f32x4_splat(brightness);
    v128_t contrast_vec = wasm_f32x4_splat(contrast_factor);
    v128_t midpoint = wasm_f32x4_splat(0.5f);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one = wasm_f32x4_splat(1.0f);

    size_t i = 0;

    // Process 4 floats (1 RGBA pixel) at a time
    for (; i + 3 < total_floats; i += 4) {
        // Load RGBA pixel
        v128_t pixel = wasm_v128_load(&input[i]);

        // Apply contrast around midpoint
        v128_t centered = wasm_f32x4_sub(pixel, midpoint);
        v128_t contrasted = wasm_f32x4_mul(centered, contrast_vec);
        v128_t recentered = wasm_f32x4_add(contrasted, midpoint);

        // Apply brightness
        v128_t brightened = wasm_f32x4_add(recentered, brightness_vec);

        // Clamp to [0, 1] range
        v128_t clamped = wasm_f32x4_max(zero, wasm_f32x4_min(one, brightened));

        // Keep alpha channel unchanged
        clamped = wasm_f32x4_replace_lane(clamped, 3, wasm_f32x4_extract_lane(pixel, 3));

        wasm_v128_store(&output[i], clamped);
    }

    // Handle remaining floats (scalar fallback)
    for (; i < total_floats; i += 4) {
        // Process RGB, keep A unchanged
        for (int c = 0; c < 3; c++) {
            if (i + c < total_floats) {
                float value = input[i + c];
                // Apply contrast
                value = ((value - 0.5f) * contrast_factor) + 0.5f;
                // Apply brightness and clamp
                value = fmaxf(0.0f, fminf(1.0f, value + brightness));
                output[i + c] = value;
            }
        }
        // Copy alpha unchanged
        if (i + 3 < total_floats) {
            output[i + 3] = input[i + 3];
        }
    }
}

// SIMD-accelerated color channel operations
EMSCRIPTEN_KEEPALIVE
void gegl_simd_channel_mixer(
    const float* input,
    float* output,
    uint32_t width,
    uint32_t height,
    const float* red_matrix,    // [r, g, b] weights for red channel
    const float* green_matrix,  // [r, g, b] weights for green channel
    const float* blue_matrix    // [r, g, b] weights for blue channel
) {
    const size_t pixel_count = width * height;

    // Load matrix values into SIMD registers
    v128_t red_r = wasm_f32x4_splat(red_matrix[0]);
    v128_t red_g = wasm_f32x4_splat(red_matrix[1]);
    v128_t red_b = wasm_f32x4_splat(red_matrix[2]);

    v128_t green_r = wasm_f32x4_splat(green_matrix[0]);
    v128_t green_g = wasm_f32x4_splat(green_matrix[1]);
    v128_t green_b = wasm_f32x4_splat(green_matrix[2]);

    v128_t blue_r = wasm_f32x4_splat(blue_matrix[0]);
    v128_t blue_g = wasm_f32x4_splat(blue_matrix[1]);
    v128_t blue_b = wasm_f32x4_splat(blue_matrix[2]);

    for (size_t i = 0; i < pixel_count; i++) {
        const float* pixel_in = input + i * 4;
        float* pixel_out = output + i * 4;

        // Load RGB values (broadcast each to 4 lanes for SIMD)
        v128_t r_in = wasm_f32x4_splat(pixel_in[0]);
        v128_t g_in = wasm_f32x4_splat(pixel_in[1]);
        v128_t b_in = wasm_f32x4_splat(pixel_in[2]);

        // Calculate new RGB values using matrix multiplication
        v128_t new_r = wasm_f32x4_add(wasm_f32x4_add(
            wasm_f32x4_mul(r_in, red_r),
            wasm_f32x4_mul(g_in, red_g)),
            wasm_f32x4_mul(b_in, red_b));

        v128_t new_g = wasm_f32x4_add(wasm_f32x4_add(
            wasm_f32x4_mul(r_in, green_r),
            wasm_f32x4_mul(g_in, green_g)),
            wasm_f32x4_mul(b_in, green_b));

        v128_t new_b = wasm_f32x4_add(wasm_f32x4_add(
            wasm_f32x4_mul(r_in, blue_r),
            wasm_f32x4_mul(g_in, blue_g)),
            wasm_f32x4_mul(b_in, blue_b));

        // Extract results and clamp
        pixel_out[0] = fmaxf(0.0f, fminf(1.0f, wasm_f32x4_extract_lane(new_r, 0)));
        pixel_out[1] = fmaxf(0.0f, fminf(1.0f, wasm_f32x4_extract_lane(new_g, 0)));
        pixel_out[2] = fmaxf(0.0f, fminf(1.0f, wasm_f32x4_extract_lane(new_b, 0)));
        pixel_out[3] = pixel_in[3]; // Alpha unchanged
    }
}

// SIMD-accelerated convolution (general purpose)
EMSCRIPTEN_KEEPALIVE
void gegl_simd_convolution(
    const float* input,
    float* output,
    uint32_t width,
    uint32_t height,
    const float* kernel,
    uint32_t kernel_size,
    float divisor,
    float offset
) {
    const uint32_t kernel_half = kernel_size / 2;

    v128_t divisor_vec = wasm_f32x4_splat(divisor);
    v128_t offset_vec = wasm_f32x4_splat(offset);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one = wasm_f32x4_splat(1.0f);

    for (uint32_t y = 0; y < height; y++) {
        for (uint32_t x = 0; x < width; x++) {
            v128_t sum = wasm_f32x4_splat(0.0f);

            // Convolution kernel
            for (uint32_t ky = 0; ky < kernel_size; ky++) {
                for (uint32_t kx = 0; kx < kernel_size; kx++) {
                    int sample_x = (int)x + (int)kx - (int)kernel_half;
                    int sample_y = (int)y + (int)ky - (int)kernel_half;

                    // Clamp to image boundaries
                    sample_x = sample_x < 0 ? 0 : (sample_x >= (int)width ? (int)width - 1 : sample_x);
                    sample_y = sample_y < 0 ? 0 : (sample_y >= (int)height ? (int)height - 1 : sample_y);

                    const float* pixel = input + (sample_y * width + sample_x) * 4;
                    float weight = kernel[ky * kernel_size + kx];

                    v128_t pixel_vec = wasm_v128_load(pixel);
                    v128_t weight_vec = wasm_f32x4_splat(weight);

                    sum = wasm_f32x4_add(sum, wasm_f32x4_mul(pixel_vec, weight_vec));
                }
            }

            // Apply divisor and offset
            v128_t result = wasm_f32x4_add(wasm_f32x4_div(sum, divisor_vec), offset_vec);

            // Clamp to [0, 1] (except alpha channel)
            result = wasm_f32x4_max(zero, wasm_f32x4_min(one, result));

            float* output_pixel = output + (y * width + x) * 4;
            wasm_v128_store(output_pixel, result);
        }
    }
}

// SIMD-accelerated threshold operation
EMSCRIPTEN_KEEPALIVE
void gegl_simd_threshold(
    const float* input,
    float* output,
    uint32_t width,
    uint32_t height,
    float threshold,
    float low_value,
    float high_value
) {
    const size_t pixel_count = width * height;

    v128_t threshold_vec = wasm_f32x4_splat(threshold);
    v128_t low_vec = wasm_f32x4_splat(low_value);
    v128_t high_vec = wasm_f32x4_splat(high_value);

    for (size_t i = 0; i < pixel_count; i++) {
        const float* pixel_in = input + i * 4;
        float* pixel_out = output + i * 4;

        v128_t pixel = wasm_v128_load(pixel_in);

        // Compare with threshold (creates mask)
        v128_t mask = wasm_f32x4_ge(pixel, threshold_vec);

        // Select high_value where mask is true, low_value where false
        v128_t result = wasm_v128_bitselect(high_vec, low_vec, mask);

        // Keep alpha channel unchanged
        result = wasm_f32x4_replace_lane(result, 3, pixel_in[3]);

        wasm_v128_store(pixel_out, result);
    }
}

// Memory-optimized SIMD buffer operations
EMSCRIPTEN_KEEPALIVE
void gegl_simd_buffer_fill(
    float* buffer,
    uint32_t width,
    uint32_t height,
    float r, float g, float b, float a
) {
    const size_t pixel_count = width * height;
    v128_t fill_color = wasm_f32x4_make(r, g, b, a);

    for (size_t i = 0; i < pixel_count; i++) {
        wasm_v128_store(buffer + i * 4, fill_color);
    }
}

EMSCRIPTEN_KEEPALIVE
void gegl_simd_buffer_copy(
    const float* src,
    float* dst,
    uint32_t width,
    uint32_t height
) {
    const size_t total_floats = width * height * 4;
    size_t i = 0;

    // Copy 4 floats at a time using SIMD
    for (; i + 3 < total_floats; i += 4) {
        v128_t data = wasm_v128_load(&src[i]);
        wasm_v128_store(&dst[i], data);
    }

    // Copy remaining floats
    for (; i < total_floats; i++) {
        dst[i] = src[i];
    }
}

// Performance monitoring
EMSCRIPTEN_KEEPALIVE
double gegl_simd_benchmark_brightness_contrast(
    uint32_t width,
    uint32_t height,
    uint32_t iterations
) {
    const size_t buffer_size = width * height * 4 * sizeof(float);
    float* input = (float*)malloc(buffer_size);
    float* output = (float*)malloc(buffer_size);

    // Initialize with test data
    gegl_simd_buffer_fill(input, width, height, 0.5f, 0.5f, 0.5f, 1.0f);

    double start_time = emscripten_get_now();

    for (uint32_t i = 0; i < iterations; i++) {
        gegl_simd_brightness_contrast(input, output, width, height, 0.1f, 0.1f);
    }

    double end_time = emscripten_get_now();

    free(input);
    free(output);

    return (end_time - start_time) / iterations; // Average time per iteration
}