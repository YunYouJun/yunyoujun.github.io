---
title: 云乐坊登录回调
comment: false
nav: false
toc: false
aside: false
end: false
hide: true
---

<script setup lang="ts">
import { useHead } from '@unhead/vue'

useHead({
  meta: [
    { name: 'robots', content: 'noindex, nofollow' },
  ],
})
</script>

<ClientOnly>
  <YunleAuthCallback />
</ClientOnly>
