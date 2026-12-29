<script setup lang="ts">
import { YunleCommentsClient } from '@yunlefun/comments'
import { useFrontmatter } from 'valaxy'
import ThemeMainHeaderAfter from 'valaxy-theme-yun/components/layout/YunMainHeaderAfter.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { commentsApiBase, commentsSpaceKey, isYunleCommentsEnabled } from '../config/comments'
import { getAiDisclosure } from '../utils/ai'
import AiDisclosure from './AiDisclosure.vue'

withDefaults(defineProps<{
  syncWaline?: boolean
}>(), {
  syncWaline: true,
})

const { t } = useI18n()
const route = useRoute()
const frontmatter = useFrontmatter()
const disclosure = computed(() => getAiDisclosure(frontmatter.value.ai))
const note = computed(() => frontmatter.value.ai?.note || '本文创作过程中使用了 AI。')

const yunleCount = ref<number | null>(null)
const commentsClient = isYunleCommentsEnabled
  ? new YunleCommentsClient({ baseUrl: commentsApiBase })
  : null

async function syncYunleCount() {
  if (!commentsClient || frontmatter.value.comment === false) {
    yunleCount.value = null
    return
  }
  try {
    const res = await commentsClient.getThreadSummaries(commentsSpaceKey, [route.path || '/'])
    yunleCount.value = res.items[0]?.approvedCount ?? 0
  }
  catch {
    yunleCount.value = null
  }
}

function jumpToComments(event: MouseEvent) {
  if (typeof document === 'undefined')
    return
  const target = document.getElementById('yunle-comments')
  if (!target)
    return
  event.preventDefault()
  const activationTarget = target.closest('.yun-comment') ?? target
  activationTarget.dispatchEvent(new CustomEvent('yun:activate-comment'))
  if (typeof window !== 'undefined' && typeof window.history?.replaceState === 'function')
    window.history.replaceState(window.history.state, '', '#yunle-comments')
  const prefersReducedMotion = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({
    behavior: prefersReducedMotion
      ? 'auto'
      : 'smooth',
    block: 'start',
  })
}

onMounted(() => {
  void syncYunleCount()
})

watch(() => route.path, () => {
  void syncYunleCount()
})
</script>

<template>
  <ThemeMainHeaderAfter :sync-waline="isYunleCommentsEnabled ? false : syncWaline" />
  <div v-if="isYunleCommentsEnabled && yunleCount !== null" class="yunle-comment-count-wrap flex justify-center mt-1 text-xs op-75">
    <a
      href="#yunle-comments"
      class="yunle-comment-count yun-link-plain hover:text-$va-c-link transition-colors"
      @click="jumpToComments"
    >{{ t('comments.count', { count: yunleCount }, yunleCount) }}</a>
  </div>
  <AiDisclosure v-if="disclosure" :label="disclosure" :note="note" />
</template>
