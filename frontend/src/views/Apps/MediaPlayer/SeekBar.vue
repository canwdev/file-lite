<script lang="ts">
import { defineComponent } from 'vue'

const THUMB_SIZE = 14

export default defineComponent({
  name: 'Seekbar',
  props: {
    min: {
      type: [Number, String],
      default: 0,
    },
    max: {
      type: [Number, String],
      default: 100,
    },
    value: {
      type: [Number, String],
      default: 100,
    },
    vertical: {
      type: Boolean,
      default: false,
    },
    wheel: {
      type: Boolean,
      default: false,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['input', 'focus', 'blur', 'change'],
  computed: {
    progress(): string {
      const value = Number(this.value)
      const max = Number(this.max)
      if (!Number.isFinite(max) || max <= 0) {
        return '0'
      }
      return ((value / max) * 100).toFixed(1)
    },
    thumbLeft(): string {
      const value = Number(this.value)
      const min = Number(this.min) || 0
      const max = Number(this.max)
      let fraction = 0
      if (Number.isFinite(max) && max > min) {
        fraction = Math.min(1, Math.max(0, (value - min) / (max - min)))
      }
      const offset = (0.5 - fraction) * THUMB_SIZE
      return `calc(${(fraction * 100).toFixed(2)}% + ${offset.toFixed(2)}px)`
    },
  },
  methods: {
    handleInput(event: Event) {
      const t = event.target as HTMLInputElement
      this.$emit('input', t.value)
    },
    handleFocus(event: FocusEvent) {
      this.$emit('focus', event)
    },
    handleBlur(event: FocusEvent) {
      this.$emit('blur', event)
    },
    handleChange(event: Event) {
      const t = event.target as HTMLInputElement
      this.$emit('change', t.value)
    },
    handleWheel(event: WheelEvent) {
      if (this.wheel) {
        event.preventDefault()
        const el = this.$refs.seekBar as HTMLInputElement
        const deltaY = event.deltaY || 0

        const num = Math.abs(deltaY) / 64
        const val = Number(this.value)

        if (deltaY > 0) {
          el.value = String(val - num)
        }
        else if (deltaY < 0) {
          el.value = String(val + num)
        }
        this.$emit('input', el.value)
      }
    },
  },
})
</script>

<template>
  <div class="v-seekbar" :class="{ vertical }">
    <div v-if="!vertical" class="seekbar-fill" :style="`width:${progress}%`" />
    <input
      ref="seekBar"
      type="range"
      :min="min"
      :max="max"
      :value="value"
      class="common-seekbar seekbar-input"
      :disabled="disabled"
      v-bind="$attrs"
      @input="handleInput"
      @focus="handleFocus"
      @blur="handleBlur"
      @change="handleChange"
      @wheel="handleWheel"
    >
    <div v-if="!vertical" class="seekbar-thumb" :style="{ left: thumbLeft }" />
  </div>
</template>

<style lang="scss" scoped>
.v-seekbar {
  height: 100%;
  flex: 1;
  position: relative;
  overflow: visible;

  $bar_height: 5px;
  $thumb_size: 14px;
  // 轨道只有 5px，靠加高透明的 input 把命中区域撑到可点
  $clickable_height: 24px;

  &::before {
    content: '';
    position: absolute;
    top: 50%;
    left: 0;
    right: 0;
    height: $bar_height;
    transform: translateY(-50%);
    background: var(--vgo-hover);
    border-radius: var(--vgo-radius-pill);
    pointer-events: none;
    z-index: 0;
  }

  &.vertical {
    input {
      writing-mode: bt-lr; /* IE */
      appearance: slider-vertical;
      -webkit-appearance: slider-vertical; /* WebKit */
      height: 100%;
      outline: none;
    }
  }

  .seekbar-fill {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    height: $bar_height;
    width: 0;
    background-color: var(--vgo-primary);
    user-select: none;
    pointer-events: none;
    z-index: 1;
    border-radius: var(--vgo-radius-pill);
  }

  .seekbar-thumb {
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%) scale(0.72);
    width: $thumb_size;
    height: $thumb_size;
    border: 2px solid var(--vgo-primary);
    border-radius: 50%;
    background-color: var(--vgo-surface-raised);
    pointer-events: none;
    opacity: 0;
    z-index: 3;
    transition:
      opacity var(--vgo-duration-fast) ease,
      transform var(--vgo-duration-fast) ease;
  }

  input:hover ~ .seekbar-thumb,
  input:active ~ .seekbar-thumb,
  input:focus-visible ~ .seekbar-thumb {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }

  input {
    position: absolute;
    top: 50%;
    left: 0;
    right: 0;
    width: 100%;
    height: $clickable_height;
    transform: translateY(-50%);
    appearance: none;
    background: transparent;
    outline: none;
    margin: 0;
    z-index: 2;
    cursor: pointer;

    &:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }

    &::-webkit-slider-runnable-track,
    &::-moz-range-track {
      height: $bar_height;
      background: transparent;
      border: none;
    }
  }

  &:not(.vertical) input {
    &::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: $thumb_size;
      height: $thumb_size;
      border: 0;
      background: transparent;
      margin-top: 0;
      opacity: 0;
      visibility: hidden;
    }

    &::-moz-range-thumb {
      appearance: none;
      width: $thumb_size;
      height: $thumb_size;
      border: 0;
      background: transparent;
      opacity: 0;
      visibility: hidden;
    }
  }
}
</style>
