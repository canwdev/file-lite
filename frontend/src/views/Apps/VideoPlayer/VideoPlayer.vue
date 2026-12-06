<script lang="ts" setup="">
import { useFileLiteSdk } from '@/sdk/use-app-sdk'
import NativeOrArtVideo from '../media/NativeOrArtVideo.vue'
import { useSiblingSubtitles } from '../media/use-sibling-subtitle'

const props = withDefaults(
  defineProps<{
    controls?: boolean
    autoplay?: boolean
  }>(),
  {
    controls: true,
    autoplay: true,
  },
)
const sdk = useFileLiteSdk()
const path = ref('')
/** 正在播放的文件名，供截图命名 */
const filename = ref('')

// 文件地址
const mediaSrc = computed(() => path.value ? sdk.url(path.value) : '')

sdk.onOpen((launch) => {
  if (!launch) {
    path.value = ''
    filename.value = ''
    return
  }
  path.value = launch.path
  filename.value = launch.filename
  sdk.setTitle(launch.filename)
})

/** 同名 SRT/ASS/VTT/SSA 自动交给播放器，`SRT/` 里的字幕也算；这一层只负责找到它们。 */
const subtitles = useSiblingSubtitles(() => path.value)
</script>

<template>
  <div class="media-player">
    <NativeOrArtVideo
      :src="mediaSrc"
      :controls="props.controls"
      :autoplay="props.autoplay"
      :filename="filename"
      :subtitles="subtitles"
    />
  </div>
</template>

<style lang="scss" scoped>
.media-player {
  width: 100%;
  height: 100%;
  // vgo-allow: 视频信箱底色与主题无关，必须是黑
  background-color: #000;
  overflow: hidden;
}
</style>
