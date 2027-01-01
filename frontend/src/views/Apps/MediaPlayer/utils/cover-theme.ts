/**
 * 从封面采样生成播放器的主题：
 * - 3×3 平均色 -> 背景 CSS 渐变（不再铺原图 / 模糊）；
 * - 主色聚类 -> 播放器局部的 --vgo-primary 主题色。
 *
 * 一次绘制、一次 getImageData 同时产出两者；同一封面地址只采样一次。
 */

const GRID_SIZE = 3
const SAMPLE_SIZE = 12
const BLOCK_SIZE = SAMPLE_SIZE / GRID_SIZE
const BLOB_RADIUS = 45
const CACHE_LIMIT = 64
const HUE_BINS = 12

export interface CoverPrimary {
  /** "r, g, b" 形式，供 --media-primary-rgb-* 使用 */
  lightRgb: string
  darkRgb: string
  /** 与主色搭配的前景色，保证按钮 / 徽标上的图标有足够对比度 */
  onPrimaryLightRgb: string
  onPrimaryDarkRgb: string
}

export interface CoverTheme {
  gradient: string
  /** 封面接近灰度、没有可用的彩色主色时为 null */
  primary: CoverPrimary | null
}

interface Hsl {
  h: number
  s: number
  l: number
}

const themeCache = new Map<string, CoverTheme | null>()

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function rgbToHsl(r: number, g: number, b: number): Hsl {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min)
    return { h: 0, s: 0, l }

  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === rn)
    h = ((gn - bn) / d + (gn < bn ? 6 : 0))
  else if (max === gn)
    h = ((bn - rn) / d + 2)
  else
    h = ((rn - gn) / d + 4)
  return { h: h * 60, s, l }
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const value = Math.round(l * 255)
    return [value, value, value]
  }
  const hue = ((((h % 360) + 360) % 360) / 360)
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const channel = (t: number) => {
    let tt = t
    if (tt < 0)
      tt += 1
    if (tt > 1)
      tt -= 1
    if (tt < 1 / 6)
      return p + (q - p) * 6 * tt
    if (tt < 1 / 2)
      return q
    if (tt < 2 / 3)
      return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  return [
    Math.round(channel(hue + 1 / 3) * 255),
    Math.round(channel(hue) * 255),
    Math.round(channel(hue - 1 / 3) * 255),
  ]
}

function relativeLuminance(r: number, g: number, b: number) {
  const toLinear = (channel: number) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

function contrastRatio(lumA: number, lumB: number) {
  const lighter = Math.max(lumA, lumB)
  const darker = Math.min(lumA, lumB)
  return (lighter + 0.05) / (darker + 0.05)
}

function formatRgba(r: number, g: number, b: number, a = 1) {
  if (a >= 0.999)
    return `rgb(${r}, ${g}, ${b})`
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`
}

function rgbTriple(rgb: [number, number, number]) {
  return `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`
}

function loadCoverImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('cover image failed to load'))
    image.src = url
  })
}

function samplePixels(image: HTMLImageElement): Uint8ClampedArray | null {
  const width = image.naturalWidth || image.width
  const height = image.naturalHeight || image.height
  if (!width || !height)
    return null

  const canvas = document.createElement('canvas')
  canvas.width = SAMPLE_SIZE
  canvas.height = SAMPLE_SIZE
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context)
    return null

  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, width, height, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
  return context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data
}

function buildGradient(pixels: Uint8ClampedArray): string | null {
  const layers: string[] = []
  let totalWeight = 0
  let totalR = 0
  let totalG = 0
  let totalB = 0

  for (let row = 0; row < GRID_SIZE; row += 1) {
    for (let col = 0; col < GRID_SIZE; col += 1) {
      let weightSum = 0
      let rSum = 0
      let gSum = 0
      let bSum = 0

      for (let sy = row * BLOCK_SIZE; sy < (row + 1) * BLOCK_SIZE; sy += 1) {
        for (let sx = col * BLOCK_SIZE; sx < (col + 1) * BLOCK_SIZE; sx += 1) {
          const i = (sy * SAMPLE_SIZE + sx) * 4
          const a = pixels[i + 3] / 255
          weightSum += a
          rSum += pixels[i] * a
          gSum += pixels[i + 1] * a
          bSum += pixels[i + 2] * a
        }
      }

      const blockSamples = BLOCK_SIZE * BLOCK_SIZE
      const a = weightSum / blockSamples
      const r = weightSum > 0 ? Math.round(rSum / weightSum) : 0
      const g = weightSum > 0 ? Math.round(gSum / weightSum) : 0
      const b = weightSum > 0 ? Math.round(bSum / weightSum) : 0
      const x = ((col + 0.5) / GRID_SIZE) * 100
      const y = ((row + 0.5) / GRID_SIZE) * 100

      totalWeight += weightSum
      totalR += rSum
      totalG += gSum
      totalB += bSum

      layers.push(
        `radial-gradient(ellipse ${BLOB_RADIUS}% ${BLOB_RADIUS}% at ${x.toFixed(1)}% ${y.toFixed(1)}%, `
        + `${formatRgba(r, g, b, a)} 0%, ${formatRgba(r, g, b, 0)} 100%)`,
      )
    }
  }

  if (totalWeight === 0)
    return null

  const base = formatRgba(
    Math.round(totalR / totalWeight),
    Math.round(totalG / totalWeight),
    Math.round(totalB / totalWeight),
  )
  return `${layers.join(', ')}, ${base}`
}

function buildPrimary(pixels: Uint8ClampedArray): CoverPrimary | null {
  const bins = Array.from({ length: HUE_BINS }, () => ({
    weight: 0,
    r: 0,
    g: 0,
    b: 0,
  }))
  let coloredWeight = 0
  let totalWeight = 0

  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3] / 255
    if (a < 0.2)
      continue

    const r = pixels[i]
    const g = pixels[i + 1]
    const b = pixels[i + 2]
    const { h, s, l } = rgbToHsl(r, g, b)
    const lightnessWeight = 1 - Math.min(1, Math.abs(l - 0.5) * 1.6)
    const weight = a * (0.08 + s) * lightnessWeight

    totalWeight += weight

    // 近灰度像素不参与色相聚类，避免把无色封面染成随机色调
    if (s < 0.12)
      continue

    coloredWeight += weight
    const bin = bins[Math.min(HUE_BINS - 1, Math.floor((h / 360) * HUE_BINS))]
    bin.weight += weight
    bin.r += r * weight
    bin.g += g * weight
    bin.b += b * weight
  }

  if (totalWeight <= 0 || coloredWeight <= 0)
    return null

  let best = 0
  for (let i = 1; i < HUE_BINS; i += 1) {
    if (bins[i].weight > bins[best].weight)
      best = i
  }

  // 主色相落在 bin 边界时，把相邻 bin 一起算进平均色
  let weightSum = 0
  let rSum = 0
  let gSum = 0
  let bSum = 0
  for (const offset of [-1, 0, 1]) {
    const bin = bins[(best + offset + HUE_BINS) % HUE_BINS]
    weightSum += bin.weight
    rSum += bin.r
    gSum += bin.g
    bSum += bin.b
  }
  if (weightSum <= 0)
    return null

  const sampled = rgbToHsl(rSum / weightSum, gSum / weightSum, bSum / weightSum)
  const saturation = clamp(sampled.s * 1.05 + 0.1, 0.45, 0.86)
  const hue = sampled.h

  // 亮色主题：主色需在白底上可读，同时保证白色前景的对比度
  let lightL = 0.46
  let lightRgb = hslToRgb(hue, saturation, lightL)
  let lightLum = relativeLuminance(...lightRgb)
  for (let i = 0; i < 40 && contrastRatio(lightLum, 1) < 4.5 && lightL > 0.16; i += 1) {
    lightL = clamp(lightL - 0.02, 0.16, 1)
    lightRgb = hslToRgb(hue, saturation, lightL)
    lightLum = relativeLuminance(...lightRgb)
  }

  // 暗色主题：主色要在深色底上足够醒目，必要时换用深色前景
  let darkL = 0.62
  let darkRgb = hslToRgb(hue, saturation, darkL)
  let darkLum = relativeLuminance(...darkRgb)
  const darkSurfaceLum = relativeLuminance(20, 20, 22)
  for (let i = 0; i < 40 && contrastRatio(darkLum, darkSurfaceLum) < 4.5 && darkL < 0.82; i += 1) {
    darkL = clamp(darkL + 0.02, 0, 0.82)
    darkRgb = hslToRgb(hue, saturation, darkL)
    darkLum = relativeLuminance(...darkRgb)
  }

  const onPrimaryFor = (rgb: [number, number, number], lum: number) => {
    const whiteContrast = contrastRatio(lum, 1)
    const darkContrast = contrastRatio(lum, relativeLuminance(17, 17, 17))
    return whiteContrast >= darkContrast ? [255, 255, 255] as [number, number, number] : [17, 17, 17] as [number, number, number]
  }

  return {
    lightRgb: rgbTriple(lightRgb),
    darkRgb: rgbTriple(darkRgb),
    onPrimaryLightRgb: rgbTriple(onPrimaryFor(lightRgb, lightLum)),
    onPrimaryDarkRgb: rgbTriple(onPrimaryFor(darkRgb, darkLum)),
  }
}

/**
 * 采样封面，返回背景渐变与局部主题色。
 * 同一封面地址只采样一次；加载或采样失败返回 null。
 */
export async function sampleCoverTheme(url: string): Promise<CoverTheme | null> {
  if (themeCache.has(url))
    return themeCache.get(url) ?? null

  let theme: CoverTheme | null = null
  try {
    const image = await loadCoverImage(url)
    const pixels = samplePixels(image)
    if (pixels) {
      const gradient = buildGradient(pixels)
      if (gradient)
        theme = { gradient, primary: buildPrimary(pixels) }
    }
  }
  catch {
    theme = null
  }

  themeCache.set(url, theme)
  if (themeCache.size > CACHE_LIMIT) {
    const oldest = themeCache.keys().next().value
    if (oldest !== undefined)
      themeCache.delete(oldest)
  }
  return theme
}
