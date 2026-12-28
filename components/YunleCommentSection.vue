<script setup lang="ts">
import YunleCommentThread from './YunleCommentThread.vue'

const isBeianMode = import.meta.env.VITE_BEIAN_MODE === 'true'
</script>

<template>
  <YunCard
    v-if="!isBeianMode"
    w="full"
    p="4"
    class="comment yun-comment sm:p-6 lg:px-12 xl:px-16"
  >
    <ClientOnly>
      <YunleCommentThread />
    </ClientOnly>
  </YunCard>
</template>
