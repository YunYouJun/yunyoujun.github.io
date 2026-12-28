<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { useFrontmatter, useSiteConfig } from 'valaxy'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { hasPendingCommentDraft } from '../utils/yunle-auth'

const AsyncYunleCommentThread = defineAsyncComponent(() => import('./YunleCommentThread.vue'))

const isBeianMode = import.meta.env.VITE_BEIAN_MODE === 'true'
const { t } = useI18n()
const route = useRoute()
const frontmatter = useFrontmatter()
const siteConfig = useSiteConfig()

const shouldLazyMount = computed(() => {
  if (typeof frontmatter.value.lazyComment === 'boolean')
    return frontmatter.value.lazyComment
  return siteConfig.value.comment?.lazy === true
})

const commentHostRef = shallowRef<HTMLElement>()
const commentProviderRef = shallowRef<HTMLElement>()
const isActivated = shallowRef(!shouldLazyMount.value)
const isProviderMounted = shallowRef(!shouldLazyMount.value)

let observer: IntersectionObserver | undefined
let contentObserver: MutationObserver | undefined
let printMediaQuery: MediaQueryList | undefined
let activationTarget: HTMLElement | undefined

const CONCRETE_COMMENT_SELECTOR = 'textarea, input, button, [data-comment-ready="true"]'

function setCommentHostRef(el: Element | ComponentPublicInstance | null) {
  commentHostRef.value = el instanceof HTMLElement
    ? el
    : undefined
}

function hasRenderedCommentContent(el: HTMLElement | undefined): boolean {
  if (!el)
    return false
  return Boolean(el.querySelector(CONCRETE_COMMENT_SELECTOR))
}

function teardownContentObserver() {
  contentObserver?.disconnect()
  contentObserver = undefined
}

function recomputeCommentReadiness() {
  if (!shouldLazyMount.value) {
    isProviderMounted.value = true
    return
  }
  if (!isActivated.value) {
    isProviderMounted.value = false
    return
  }
  isProviderMounted.value = hasRenderedCommentContent(commentProviderRef.value)
}

function trackCommentContentMount() {
  teardownContentObserver()
  if (!shouldLazyMount.value) {
    isProviderMounted.value = true
    return
  }
  if (!isActivated.value) {
    isProviderMounted.value = false
    return
  }
  const el = commentProviderRef.value
  const syncReady = () => {
    isProviderMounted.value = hasRenderedCommentContent(commentProviderRef.value)
  }
  if (!el || typeof MutationObserver === 'undefined') {
    isProviderMounted.value = Boolean(el)
    return
  }
  syncReady()
  const activeObserver = new MutationObserver(() => {
    if (contentObserver !== activeObserver)
      return
    syncReady()
  })
  contentObserver = activeObserver
  activeObserver.observe(el, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'data-comment-ready',
      'hidden',
      'aria-hidden',
      'style',
      'class',
    ],
  })
}

function hasFocusInsideHost() {
  if (typeof document === 'undefined' || !commentHostRef.value)
    return false
  const active = document.activeElement
  if (!active)
    return false
  return active === commentHostRef.value
    || (typeof commentHostRef.value.contains === 'function' && commentHostRef.value.contains(active as Node))
}

function teardownLazyObserver() {
  activationTarget?.removeEventListener('yun:activate-comment', handleActivateEvent)
  activationTarget = undefined
  observer?.disconnect()
  observer = undefined
}

function activateComments(onHostFocus?: (host: HTMLElement, focusHost: () => void) => void) {
  if (isActivated.value)
    return
  if (hasFocusInsideHost() && commentHostRef.value) {
    const host = commentHostRef.value
    const focusHost = () => {
      host.focus({ preventScroll: true })
    }
    if (onHostFocus)
      onHostFocus(host, focusHost)
    else
      focusHost()
  }
  isActivated.value = true
  observer?.disconnect()
  observer = undefined
}

function handleActivateEvent(event: Event) {
  const detail = (event as CustomEvent<{ onHostFocus?: (host: HTMLElement, focusHost: () => void) => void } | undefined>).detail
  activateComments(detail?.onHostFocus)
}

function setupLazyObserver() {
  teardownLazyObserver()
  if (!shouldLazyMount.value || isActivated.value)
    return
  activationTarget = commentHostRef.value?.closest<HTMLElement>('.yun-comment') ?? commentHostRef.value
  activationTarget?.addEventListener('yun:activate-comment', handleActivateEvent)

  if (typeof IntersectionObserver === 'undefined') {
    activateComments()
    return
  }
  const currentObserver = new IntersectionObserver(
    (entries) => {
      if (observer !== currentObserver)
        return
      if (entries.some(entry => entry.isIntersecting))
        activateComments()
    },
    { rootMargin: '600px 0px' },
  )
  observer = currentObserver
  if (commentHostRef.value)
    observer.observe(commentHostRef.value)
}

watch([
  shouldLazyMount,
  () => route.path,
], ([enabled]) => {
  teardownLazyObserver()
  teardownContentObserver()
  if (!enabled)
    commentHostRef.value = undefined
  isActivated.value = !enabled
  isProviderMounted.value = !enabled
}, { flush: 'pre' })

function shouldActivateImmediately(): boolean {
  if (route.hash === '#yunle-comments')
    return true
  if (typeof window !== 'undefined' && window.location.hash === '#yunle-comments')
    return true
  return hasPendingCommentDraft(route.path || '/')
}

watch([
  shouldLazyMount,
  () => route.path,
  () => route.hash,
], ([enabled]) => {
  if (enabled) {
    setupLazyObserver()
    if (shouldActivateImmediately())
      activateComments()
  }
}, { flush: 'post' })

watch([
  isActivated,
  shouldLazyMount,
  () => route.path,
  commentHostRef,
  commentProviderRef,
], () => {
  trackCommentContentMount()
}, { flush: 'post' })

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeprint', recomputeCommentReadiness)
    printMediaQuery = window.matchMedia?.('print')
    printMediaQuery?.addEventListener?.('change', recomputeCommentReadiness)
  }
  if (shouldLazyMount.value) {
    setupLazyObserver()
    trackCommentContentMount()
    if (shouldActivateImmediately())
      activateComments()
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined')
    window.removeEventListener('beforeprint', recomputeCommentReadiness)
  printMediaQuery?.removeEventListener?.('change', recomputeCommentReadiness)
  printMediaQuery = undefined
  teardownLazyObserver()
  teardownContentObserver()
})
</script>

<template>
  <YunCard
    v-if="!isBeianMode"
    w="full"
    p="4"
    class="comment yun-comment sm:p-6 lg:px-12 xl:px-16"
    :class="{ 'is-unloaded': shouldLazyMount && (!isActivated || !isProviderMounted) }"
  >
    <div
      id="yunle-comments"
      :ref="shouldLazyMount ? setCommentHostRef : undefined"
      :class="shouldLazyMount ? 'yun-comment-host' : 'w-full'"
      :tabindex="shouldLazyMount ? -1 : undefined"
      :data-comment-activated="shouldLazyMount ? isActivated : undefined"
      :data-comment-ready="shouldLazyMount ? isProviderMounted : undefined"
    >
      <ClientOnly>
        <div v-if="!shouldLazyMount || isActivated" class="yun-comment-content">
          <div ref="commentProviderRef" class="yun-comment-provider">
            <AsyncYunleCommentThread />
          </div>
        </div>

        <div v-else class="yun-comment-placeholder">
          <p class="yun-comment-placeholder-text">
            {{ t('theme.commentPlaceholder') }}
          </p>
          <button type="button" class="yun-comment-load-btn" @click="activateComments()">
            {{ t('theme.loadComments') }}
          </button>
        </div>

        <template v-if="shouldLazyMount" #fallback>
          <div class="yun-comment-placeholder">
            <p class="yun-comment-placeholder-text">
              {{ t('theme.commentPlaceholder') }}
            </p>
          </div>
        </template>
      </ClientOnly>
    </div>
  </YunCard>
</template>

<style lang="scss">
.yun-comment-host,
.yun-comment-content {
  width: 100%;
}

.yun-comment-host {
  min-height: 220px;
}

.yun-comment-host:focus {
  outline: none;
}

.yun-comment-host:focus-visible {
  outline: 2px solid var(--yun-focus-color, currentcolor);
  outline-offset: 4px;
  border-radius: 0.375rem;
}

.yun-comment-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  min-height: 220px;
  color: var(--va-c-text-3);
  font-size: 0.875rem;
  text-align: center;
}

.yun-comment-placeholder-text {
  margin: 0;
}

.yun-comment-load-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.25rem;
  padding: 0.35rem 0.9rem;
  border: 1px solid var(--yun-surface-line, rgb(128 128 128 / 0.25));
  border-radius: var(--yun-action-btn-radius, 0.625rem);
  background: transparent;
  color: var(--va-c-link);
  font-family: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
}

.yun-comment-load-btn:focus-visible {
  outline: 2px solid var(--yun-focus-color, currentcolor);
  outline-offset: 2px;
}

@media print {
  .yun-comment.is-unloaded {
    display: none;
  }

  .yun-comment-host {
    min-height: 0;
  }

  .yun-comment-placeholder {
    display: none;
  }
}
</style>
