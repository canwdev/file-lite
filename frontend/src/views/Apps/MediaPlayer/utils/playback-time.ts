import type { InjectionKey } from 'vue'

/**
 * Reads the active media element's playback position without reactive state updates.
 *
 * `timeupdate` only fires a few times per second, which makes frame-rate visuals
 * (such as word-by-word lyrics) lag and step. Reading the element directly in the
 * caller's rAF loop keeps them in sync without re-rendering Vue every frame.
 */
export const MEDIA_PLAYBACK_TIME: InjectionKey<() => number> = Symbol('mediaPlaybackTime')
