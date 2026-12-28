<script setup lang="ts">
import { useFrontmatter } from 'valaxy'
import ThemeMainHeaderAfter from 'valaxy-theme-yun/components/layout/YunMainHeaderAfter.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { commentsApiBase, commentsSpaceKey, isYunleCommentsEnabled } from '../config/comments'
import { getAiDisclosure } from '../utils/ai'
import { createSiteCommentsClient } from '../utils/comments-client'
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
  ? createSiteCommentsClient(commentsApiBase, commentsSpaceKey)
  : null

async function syncYunleCount() {
  if (!commentsClient || frontmatter.value.comment === false) {
    yunleCount.value = null
    return
  }
  try {
    const item = await commentsClient.getSummary(route.path || '/')
    yunleCount.value = item?.approvedCount ?? 0
  }
  catch {
    yunleCount.value = null
  }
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
    <span class="yunle-comment-count">{{ t('comments.count', { count: yunleCount }, yunleCount) }}</span>
  </div>
  <AiDisclosure v-if="disclosure" :label="disclosure" :note="note" />
</template>
