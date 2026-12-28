<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { completeYunleBlogCallback } from '../utils/yunle-auth'

const { t } = useI18n()
const status = ref<'loading' | 'error'>('loading')
const errorDetail = ref('')

onMounted(async () => {
  try {
    const { returnTo } = await completeYunleBlogCallback()
    window.location.replace(returnTo)
  }
  catch (err) {
    status.value = 'error'
    errorDetail.value = err instanceof Error
      ? err.message
      : ''
  }
})
</script>

<template>
  <section class="yc-callback">
    <p v-if="status === 'loading'" role="status">
      {{ t('comments.auth_callback_loading') }}
    </p>
    <div v-else class="yc-callback-error" role="alert">
      <p>{{ t('comments.auth_callback_error') }}</p>
      <p v-if="errorDetail" class="yc-callback-detail">
        {{ errorDetail }}
      </p>
      <a href="/" class="yc-callback-link">{{ t('comments.auth_callback_home') }}</a>
    </div>
  </section>
</template>

<style scoped>
.yc-callback {
  max-width: 32rem;
  margin: 4rem auto;
  padding: 2rem;
  border: 1px solid var(--yun-surface-line, rgb(128 128 128 / 0.22));
  border-radius: 0.75rem;
  text-align: center;
}

.yc-callback-error {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.yc-callback-detail {
  color: var(--va-c-text-3);
  font-size: 0.875rem;
}

.yc-callback-link {
  color: var(--va-c-primary, #0078e7);
  font-weight: 500;
}
</style>
